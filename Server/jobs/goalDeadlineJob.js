import cron from "node-cron";
import User from "../models/User.js";
import UserGoal from "../models/UserGoal.js";
import { syncUserActivity } from "../services/activityService.js";
import { runIncrementalCodeforcesSync } from "../services/codeforcesService.js";
import { reconcileGoalsForUser } from "../services/goalEvaluationService.js";
import {
  evaluateGoalReminders,
  retryFailedNotifications,
} from "../services/goalNotificationService.js";

let _isDeadlineJobRunning = false;

/**
 * Evaluates all active, non-deleted goals whose deadline has passed.
 * Performs final platform synchronization where needed, reconciles verified
 * progress, completes achieved goals, and fails unachieved goals ONLY if
 * their platform synchronization succeeded after the deadline.
 */
export const runGoalDeadlineEvaluation = async ({ now = new Date(), provider = null } = {}) => {
  if (_isDeadlineJobRunning) {
    console.log("[GoalDeadlineJob] Previous run still active — skipping overlapping tick.");
    return { skipped: true, reason: "already_running", processedUsers: 0, evaluatedGoals: 0 };
  }

  _isDeadlineJobRunning = true;
  const runStart = Date.now();
  let processedUsers = 0;
  let evaluatedGoals = 0;
  let erroredUsers = 0;

  try {
    const overdueGoals = await UserGoal.find({
      status: "active",
      deletedAt: null,
      deadline: { $lt: now },
    }).lean();

    if (overdueGoals.length > 0) {
      const goalsByUser = new Map();
      for (const goal of overdueGoals) {
        const uid = String(goal.userId);
        if (!goalsByUser.has(uid)) goalsByUser.set(uid, []);
        goalsByUser.get(uid).push(goal);
      }

      for (const [uid, userGoals] of goalsByUser.entries()) {
        try {
          const user = await User.findById(uid)
            .select(
              "_id email notifications githubUsername leetcodeUsername tryhackmeUsername tryhackmeUserId " +
                "codeforcesHandle codeforcesLastSubmissionId lastSynced syncStatus " +
                "codeforcesLastSyncedAt codeforcesSyncStatus"
            )
            .lean();

          if (!user) continue;

          const finalSyncSucceededByPlatform = {
            github: false,
            leetcode: false,
            tryhackme: false,
            codeforces: false,
          };

          const mainGoals = userGoals.filter((g) => g.platform !== "codeforces");
          const cfGoals = userGoals.filter((g) => g.platform === "codeforces");

          // ── 1. Finalize GitHub / LeetCode / TryHackMe sync if needed ──
          if (mainGoals.length > 0) {
            const maxMainDeadlineMs = Math.max(
              ...mainGoals.map((g) => new Date(g.deadline).getTime())
            );
            const alreadySyncedPostDeadline =
              user.lastSynced &&
              new Date(user.lastSynced).getTime() >= maxMainDeadlineMs &&
              user.syncStatus !== "failed";

            if (alreadySyncedPostDeadline) {
              finalSyncSucceededByPlatform.github = true;
              finalSyncSucceededByPlatform.leetcode = true;
              finalSyncSucceededByPlatform.tryhackme = true;
            } else {
              try {
                const syncResult = await syncUserActivity(
                  user._id,
                  user.githubUsername,
                  user.leetcodeUsername || null,
                  user.tryhackmeUsername || null,
                  user.tryhackmeUserId || null,
                  user.lastSynced
                );
                const errs = syncResult?.sourceErrors || {};
                finalSyncSucceededByPlatform.github = !errs.github;
                finalSyncSucceededByPlatform.leetcode = !errs.leetcode;
                finalSyncSucceededByPlatform.tryhackme = !errs.tryhackme;
              } catch (syncErr) {
                console.warn(
                  `[GoalDeadlineJob] main platform sync unavailable for user ${uid}: ${syncErr.message}`
                );
              }
            }
          }

          // ── 2. Finalize Codeforces sync if needed ──
          if (cfGoals.length > 0 && user.codeforcesHandle) {
            const maxCfDeadlineMs = Math.max(
              ...cfGoals.map((g) => new Date(g.deadline).getTime())
            );
            const cfAlreadySyncedPostDeadline =
              user.codeforcesLastSyncedAt &&
              new Date(user.codeforcesLastSyncedAt).getTime() >= maxCfDeadlineMs &&
              user.codeforcesSyncStatus === "done";

            if (cfAlreadySyncedPostDeadline) {
              finalSyncSucceededByPlatform.codeforces = true;
            } else {
              try {
                await runIncrementalCodeforcesSync(
                  uid,
                  user.codeforcesHandle,
                  user.codeforcesLastSubmissionId || null,
                  { reconcileOnAccepted: true, reconcileSmallHistory: true }
                );
                const refreshed = await User.findById(uid)
                  .select("codeforcesLastSyncedAt codeforcesSyncStatus")
                  .lean();
                finalSyncSucceededByPlatform.codeforces = Boolean(
                  refreshed &&
                    refreshed.codeforcesSyncStatus === "done" &&
                    refreshed.codeforcesLastSyncedAt &&
                    new Date(refreshed.codeforcesLastSyncedAt).getTime() >= maxCfDeadlineMs
                );
              } catch (cfErr) {
                console.warn(
                  `[GoalDeadlineJob] Codeforces sync unavailable for user ${uid}: ${cfErr.message}`
                );
              }
            }
          }

          // ── 3. Final reconciliation & status resolution ──
          await reconcileGoalsForUser(uid, {
            allowPostDeadlineFinalSync: true,
            finalSyncSucceededByPlatform,
            syncTimestamp: now,
          });

          processedUsers++;
          evaluatedGoals += userGoals.length;
        } catch (userErr) {
          erroredUsers++;
          console.error(`[GoalDeadlineJob] error evaluating user ${uid}:`, userErr.message);
        }
      }
    }

    // ── 4. Evaluate approaching-deadline / pace reminders & retry failed deliveries ──
    const [reminderSummary, retrySummary] = await Promise.all([
      evaluateGoalReminders({ now, provider }).catch((err) => {
        console.warn("[GoalDeadlineJob] reminder evaluation warning:", err.message);
        return null;
      }),
      retryFailedNotifications({ now, provider }).catch((err) => {
        console.warn("[GoalDeadlineJob] notification retry warning:", err.message);
        return null;
      }),
    ]);

    const elapsedMs = Date.now() - runStart;
    console.log(
      `[GoalDeadlineJob] completed in ${elapsedMs}ms — users: ${processedUsers}, goals: ${evaluatedGoals}, errors: ${erroredUsers}`
    );

    return {
      skipped: false,
      processedUsers,
      evaluatedGoals,
      erroredUsers,
      reminders: reminderSummary,
      retries: retrySummary,
    };
  } finally {
    _isDeadlineJobRunning = false;
  }
};

/**
 * Starts the recurring deadline evaluation cron job (every 15 minutes UTC).
 * 15-minute cadence covers half-hour/quarter-hour timezones such as Asia/Kolkata (UTC+5:30).
 */
export const startGoalDeadlineJob = () => {
  console.log("[GoalDeadlineJob] scheduled — runs every 15 minutes (UTC)");
  cron.schedule("*/15 * * * *", () => {
    runGoalDeadlineEvaluation().catch((err) => {
      console.error("[GoalDeadlineJob] unhandled run error:", err.message);
    });
  }, { timezone: "UTC" });
};
