import mongoose, { Types } from "mongoose";
import User from "../models/User.js";
import Activity from "../models/Activity.js";
import CodeforcesProfile from "../models/CodeforcesProfile.js";
import UserGoal from "../models/UserGoal.js";
import GoalEvent from "../models/GoalEvent.js";
import { getGoalMetric } from "../config/goalMetrics.js";
import { toDateKeyInTimezone } from "../utils/goalTimezone.js";
import { runWithTransactionIfSupported } from "../utils/mongoTransactions.js";
import {
  rebuildGoalProgressFromEvents,
  recordVerifiedGoalEvents,
} from "./goalStorageService.js";
import { emitGoalNotification } from "./goalNotificationService.js";

const ACTIVITY_FIELD_BY_PLATFORM = Object.freeze({
  github: "githubCount",
  leetcode: "leetcodeCount",
  codeforces: "codeforcesCount",
  tryhackme: "tryhackmeCount",
});

// Serialize goal evaluations per user within the Node process to prevent races
const _userEvalChains = new Map();

const runSerializedForUser = async (userId, fn) => {
  const key = String(userId);
  const prev = _userEvalChains.get(key) || Promise.resolve();
  const next = prev.catch(() => {}).then(fn);
  _userEvalChains.set(key, next);
  try {
    return await next;
  } finally {
    if (_userEvalChains.get(key) === next) {
      _userEvalChains.delete(key);
    }
  }
};

const isGoalStoreAvailable = () =>
  mongoose.connection.readyState === 1 || UserGoal.find !== mongoose.Model.find;

const toObjectId = (id) => (id instanceof Types.ObjectId ? id : new Types.ObjectId(id));

const addUtcDay = (dateKey, days = 1) => {
  const [y, m, d] = dateKey.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + days));
  return dt.toISOString().split("T")[0];
};

const computeMaxStreakFromDates = (sortedDateKeys) => {
  if (!sortedDateKeys.length) return { maxStreak: 0, latestDate: null };
  let maxStreak = 0;
  let running = 0;
  let prev = null;

  for (const dateKey of sortedDateKeys) {
    if (!prev) {
      running = 1;
    } else {
      running = addUtcDay(prev, 1) === dateKey ? running + 1 : 1;
    }
    if (running > maxStreak) maxStreak = running;
    prev = dateKey;
  }
  return { maxStreak, latestDate: sortedDateKeys[sortedDateKeys.length - 1] };
};

const extractPlatformStatValue = (user, metricKey) => {
  const stats = user?.platformStats || {};
  switch (metricKey) {
    case "github_public_repos_delta":
      return stats.github?.publicRepos ?? 0;
    case "leetcode_unique_solved_delta":
      return stats.leetcode?.totalSolved ?? 0;
    case "leetcode_easy_solved_delta":
      return stats.leetcode?.easy ?? 0;
    case "leetcode_medium_solved_delta":
      return stats.leetcode?.medium ?? 0;
    case "leetcode_hard_solved_delta":
      return stats.leetcode?.hard ?? 0;
    case "leetcode_contest_rating_target":
      return stats.leetcode?.rating ?? null;
    case "codeforces_unique_solved_delta":
      return stats.codeforces?.uniqueSolved ?? 0;
    case "codeforces_rating_target":
      return stats.codeforces?.rating ?? null;
    default:
      return null;
  }
};

// ─── Platform-specific metric event extractors ───────────────────────────────

const extractActivityActiveDayEvents = (goal, context) => {
  const field = ACTIVITY_FIELD_BY_PLATFORM[goal.platform];
  if (!field) return [];

  const startKey = toDateKeyInTimezone(goal.startDate, goal.timezone);
  const endKey = toDateKeyInTimezone(goal.deadline, goal.timezone);

  return context.activityDocs
    .filter((doc) => doc.date >= startKey && doc.date <= endKey && Number(doc[field] || 0) > 0)
    .map((doc) => ({
      sourceEventId: `act_day:${goal.platform}:${doc.date}`,
      eventDate: doc.date,
      contribution: 1,
      metadata: {
        source: "activity_day",
        utcDate: doc.date,
      },
    }));
};

const extractActivitySumEvents = (goal, existingEvents, context) => {
  const field = ACTIVITY_FIELD_BY_PLATFORM[goal.platform];
  if (!field) return { newEvents: [], staleSourceIds: [] };

  const startKey = toDateKeyInTimezone(goal.startDate, goal.timezone);
  const endKey = toDateKeyInTimezone(goal.deadline, goal.timezone);

  // Sum existing contributions recorded per UTC day
  const recordedByDate = new Map();
  const eventIdsByDate = new Map();
  for (const ev of existingEvents) {
    recordedByDate.set(ev.eventDate, (recordedByDate.get(ev.eventDate) || 0) + Number(ev.contribution || 0));
    if (!eventIdsByDate.has(ev.eventDate)) eventIdsByDate.set(ev.eventDate, []);
    eventIdsByDate.get(ev.eventDate).push(ev.sourceEventId);
  }

  const authoritativeByDate = new Map();
  for (const doc of context.activityDocs) {
    if (doc.date >= startKey && doc.date <= endKey && Number(doc[field] || 0) > 0) {
      authoritativeByDate.set(doc.date, Number(doc[field]));
    }
  }

  const newEvents = [];
  const staleSourceIds = [];

  // Detect any day whose authoritative count dropped below recorded GoalEvent sum
  for (const [dateKey, recorded] of recordedByDate.entries()) {
    const authCount = authoritativeByDate.get(dateKey) || 0;
    if (recorded > authCount && context.reconcile) {
      staleSourceIds.push(...(eventIdsByDate.get(dateKey) || []));
      if (authCount > 0) {
        newEvents.push({
          sourceEventId: `act_sum:${goal.platform}:${dateKey}:to:${authCount}`,
          eventDate: dateKey,
          contribution: authCount,
          metadata: { source: "activity_sum", utcDate: dateKey, dayTotal: authCount },
        });
      }
    }
  }

  for (const [dateKey, count] of authoritativeByDate.entries()) {
    const recorded = recordedByDate.get(dateKey) || 0;
    if (count > recorded) {
      newEvents.push({
        sourceEventId: `act_sum:${goal.platform}:${dateKey}:to:${count}`,
        eventDate: dateKey,
        contribution: count - recorded,
        metadata: { source: "activity_sum", utcDate: dateKey, dayTotal: count },
      });
    }
  }

  return { newEvents, staleSourceIds };
};

const extractActivityStreakEvents = (goal, existingEvents, context) => {
  const field = ACTIVITY_FIELD_BY_PLATFORM[goal.platform];
  if (!field) return { newEvents: [], staleSourceIds: [] };

  const startKey = toDateKeyInTimezone(goal.startDate, goal.timezone);
  const endKey = toDateKeyInTimezone(goal.deadline, goal.timezone);

  const activeDateKeys = context.activityDocs
    .filter((doc) => doc.date >= startKey && doc.date <= endKey && Number(doc[field] || 0) > 0)
    .map((doc) => doc.date)
    .sort();

  const { maxStreak, latestDate } = computeMaxStreakFromDates(activeDateKeys);
  const recordedSum = existingEvents.reduce((s, e) => s + Number(e.contribution || 0), 0);

  if (context.reconcile && recordedSum > maxStreak) {
    return {
      staleSourceIds: existingEvents.map((e) => e.sourceEventId),
      newEvents:
        maxStreak > 0 && latestDate
          ? [
              {
                sourceEventId: `streak:${goal.platform}:len:${maxStreak}`,
                eventDate: latestDate,
                contribution: maxStreak,
                metadata: { source: "activity_streak", streakLength: maxStreak },
              },
            ]
          : [],
    };
  }

  if (maxStreak > recordedSum && latestDate) {
    return {
      staleSourceIds: [],
      newEvents: [
        {
          sourceEventId: `streak:${goal.platform}:len:${maxStreak}`,
          eventDate: latestDate,
          contribution: maxStreak - recordedSum,
          metadata: { source: "activity_streak", streakLength: maxStreak },
        },
      ],
    };
  }

  return { newEvents: [], staleSourceIds: [] };
};

const extractCodeforcesProblemEvents = (goal, existingEvents, context) => {
  const solvedList = context.codeforcesSolvedProblems;
  if (!Array.isArray(solvedList)) return null;

  const startMs = new Date(goal.startDate).getTime();
  const deadlineMs = new Date(goal.deadline).getTime();

  const qualifying = solvedList.filter((item) => {
    const t = new Date(item.occurredAt).getTime();
    return Number.isFinite(t) && t >= startMs && t <= deadlineMs;
  });

  const qualifyingIds = new Set(qualifying.map((item) => `cf:prob:${item.problemKey}`));
  const existingStatEvents = existingEvents.filter((e) => e.sourceEventId.startsWith("stat:"));
  const staleSourceIds = [];

  if (context.reconcile && context.codeforcesFullScan) {
    for (const ev of existingEvents) {
      if (
        (ev.sourceEventId.startsWith("cf:prob:") && !qualifyingIds.has(ev.sourceEventId)) ||
        existingStatEvents.includes(ev)
      ) {
        staleSourceIds.push(ev.sourceEventId);
      }
    }
  } else {
    staleSourceIds.push(...existingStatEvents.map((e) => e.sourceEventId));
  }

  const newEvents = qualifying.map((item) => ({
    sourceEventId: `cf:prob:${item.problemKey}`,
    occurredAt: item.occurredAt,
    contribution: 1,
    metadata: {
      problemKey: item.problemKey,
      submissionId: item.submissionId,
    },
  }));

  return { newEvents, staleSourceIds };
};

const extractStatsDeltaEvents = (goal, metricDef, existingEvents, context) => {
  // Codeforces exact unique problem tracking when submission problem scan is available
  if (
    goal.metric === "codeforces_unique_solved_delta" &&
    Array.isArray(context.codeforcesSolvedProblems)
  ) {
    return extractCodeforcesProblemEvents(goal, existingEvents, context);
  }

  // If cf:prob:* events already exist from prior CF scans, preserve them as source of truth
  if (
    goal.metric === "codeforces_unique_solved_delta" &&
    existingEvents.some((e) => e.sourceEventId.startsWith("cf:prob:"))
  ) {
    return { newEvents: [], staleSourceIds: [] };
  }

  const syncTime = context.syncTimestamp || new Date();
  if (!context.allowPostDeadlineFinalSync && syncTime.getTime() > new Date(goal.deadline).getTime()) {
    return { newEvents: [], staleSourceIds: [] };
  }
  const effectiveTime =
    syncTime.getTime() > new Date(goal.deadline).getTime()
      ? new Date(goal.deadline)
      : syncTime;

  const currentStat = extractPlatformStatValue(context.user, metricDef.key);
  if (typeof currentStat !== "number") {
    return { newEvents: [], staleSourceIds: [] };
  }

  const baseline = Number(goal.baselineValue ?? 0);
  const netIncrease = Math.max(0, currentStat - baseline);
  const recordedSum = existingEvents.reduce((s, e) => s + Number(e.contribution || 0), 0);

  if (netIncrease > recordedSum) {
    return {
      staleSourceIds: [],
      newEvents: [
        {
          sourceEventId: `stat:${goal.metric}:to:${netIncrease}`,
          occurredAt: effectiveTime,
          contribution: netIncrease - recordedSum,
          metadata: {
            source: "platformStats",
            total: currentStat,
            baseline,
          },
        },
      ],
    };
  }

  return { newEvents: [], staleSourceIds: [] };
};

const extractStatsThresholdEvents = (goal, metricDef, existingEvents, context) => {
  const syncTime = context.syncTimestamp || new Date();
  if (!context.allowPostDeadlineFinalSync && syncTime.getTime() > new Date(goal.deadline).getTime()) {
    return { newEvents: [], staleSourceIds: [] };
  }
  const effectiveTime =
    syncTime.getTime() > new Date(goal.deadline).getTime()
      ? new Date(goal.deadline)
      : syncTime;

  const currentVal = extractPlatformStatValue(context.user, metricDef.key);
  if (typeof currentVal !== "number" || currentVal <= 0) {
    return { newEvents: [], staleSourceIds: [] };
  }

  const recordedSum = existingEvents.reduce((s, e) => s + Number(e.contribution || 0), 0);
  if (currentVal > recordedSum) {
    return {
      staleSourceIds: [],
      newEvents: [
        {
          sourceEventId: `threshold:${goal.metric}:to:${currentVal}`,
          occurredAt: effectiveTime,
          contribution: currentVal - recordedSum,
          metadata: { source: "rating", value: currentVal },
        },
      ],
    };
  }

  return { newEvents: [], staleSourceIds: [] };
};

const extractContestHistoryEvents = (goal, existingEvents, context) => {
  const startSec = Math.floor(new Date(goal.startDate).getTime() / 1000);
  const endSec = Math.floor(new Date(goal.deadline).getTime() / 1000);

  let qualifying = [];
  if (goal.platform === "codeforces") {
    qualifying = (context.cfProfile?.ratingHistory || [])
      .filter(
        (c) =>
          typeof c?.ratingUpdateTimeSeconds === "number" &&
          c.ratingUpdateTimeSeconds >= startSec &&
          c.ratingUpdateTimeSeconds <= endSec
      )
      .map((c) => ({
        sourceEventId: `cf:contest:${c.contestId}`,
        occurredAt: new Date(c.ratingUpdateTimeSeconds * 1000),
        contribution: 1,
        metadata: { contestId: c.contestId, newRating: c.newRating },
      }));
  } else if (goal.platform === "leetcode") {
    qualifying = (context.user?.leetcodeRatingHistory || [])
      .filter(
        (c) =>
          typeof c?.startTimeSeconds === "number" &&
          c.startTimeSeconds >= startSec &&
          c.startTimeSeconds <= endSec
      )
      .map((c) => ({
        sourceEventId: `lc:contest:${c.startTimeSeconds}`,
        occurredAt: new Date(c.startTimeSeconds * 1000),
        contribution: 1,
        metadata: { contestTitle: c.contestTitle, rating: c.rating },
      }));
  }

  const validIds = new Set(qualifying.map((e) => e.sourceEventId));
  const staleSourceIds = context.reconcile
    ? existingEvents.filter((e) => !validIds.has(e.sourceEventId)).map((e) => e.sourceEventId)
    : [];

  return { newEvents: qualifying, staleSourceIds };
};

const evaluateGoalAgainstContext = (goal, existingEvents, context) => {
  const metricDef = getGoalMetric(goal.metric);
  if (!metricDef || !metricDef.supported) {
    return { newEvents: [], staleSourceIds: [] };
  }

  switch (metricDef.calculationMode) {
    case "activity_active_days": {
      const candidateEvents = extractActivityActiveDayEvents(goal, context);
      const validIds = new Set(candidateEvents.map((e) => e.sourceEventId));
      const staleSourceIds = context.reconcile
        ? existingEvents
            .filter((e) => !validIds.has(e.sourceEventId))
            .map((e) => e.sourceEventId)
        : [];
      return { newEvents: candidateEvents, staleSourceIds };
    }
    case "activity_sum":
      return extractActivitySumEvents(goal, existingEvents, context);
    case "activity_streak":
      return extractActivityStreakEvents(goal, existingEvents, context);
    case "stats_delta":
      return extractStatsDeltaEvents(goal, metricDef, existingEvents, context);
    case "stats_threshold":
      return extractStatsThresholdEvents(goal, metricDef, existingEvents, context);
    case "contest_history_count":
      return extractContestHistoryEvents(goal, existingEvents, context);
    default:
      return { newEvents: [], staleSourceIds: [] };
  }
};

// ─── Core Evaluation & Reconciliation Orchestrator ────────────────────────────

const evaluateUserGoalsInternal = async (
  userId,
  {
    platforms = null,
    goalId = null,
    reconcile = false,
    allowPostDeadlineFinalSync = false,
    finalSyncSucceededByPlatform = null,
    codeforcesSolvedProblems = null,
    codeforcesFullScan = false,
    syncTimestamp = new Date(),
  } = {}
) => {
  if (!isGoalStoreAvailable()) {
    return { evaluatedGoals: 0, updatedGoals: 0, skipped: true };
  }

  const userObjId = toObjectId(userId);
  const goalQuery = {
    userId: userObjId,
    deletedAt: null,
    status: "active",
  };
  if (goalId) goalQuery._id = toObjectId(goalId);
  if (Array.isArray(platforms) && platforms.length > 0) {
    goalQuery.platform = { $in: platforms };
  }

  const activeGoals = await UserGoal.find(goalQuery).lean();
  if (!activeGoals.length) {
    return { evaluatedGoals: 0, updatedGoals: 0 };
  }

  const needsActivity = activeGoals.some((g) => {
    const mode = getGoalMetric(g.metric)?.calculationMode;
    return (
      mode === "activity_active_days" ||
      mode === "activity_sum" ||
      mode === "activity_streak"
    );
  });
  const needsLcRatingHistory = activeGoals.some(
    (g) => g.metric === "leetcode_contests_attended"
  );
  const needsCfProfile = activeGoals.some(
    (g) => g.metric === "codeforces_contests_attended"
  );

  // Batch fetch user (+ optional history) once across all active goals
  const userSelect = needsLcRatingHistory
    ? "email notifications platformStats +leetcodeRatingHistory"
    : "email notifications platformStats";

  const [userDoc, cfProfile] = await Promise.all([
    User.findById(userObjId).select(userSelect).lean(),
    needsCfProfile
      ? CodeforcesProfile.findOne({ userId: userObjId }).select("ratingHistory").lean()
      : Promise.resolve(null),
  ]);

  let activityDocs = [];
  if (needsActivity) {
    let minKey = null;
    let maxKey = null;
    for (const goal of activeGoals) {
      const sKey = toDateKeyInTimezone(goal.startDate, goal.timezone);
      const eKey = toDateKeyInTimezone(goal.deadline, goal.timezone);
      if (!minKey || sKey < minKey) minKey = sKey;
      if (!maxKey || eKey > maxKey) maxKey = eKey;
    }
    activityDocs = await Activity.find({
      userId: userObjId,
      date: { $gte: minKey, $lte: maxKey },
    })
      .select("date githubCount leetcodeCount tryhackmeCount codeforcesCount")
      .lean();
  }

  const goalIds = activeGoals.map((g) => g._id);
  const allExistingEvents = await GoalEvent.find({
    userId: userObjId,
    goalId: { $in: goalIds },
  })
    .select("goalId sourceEventId eventDate contribution")
    .lean();

  const eventsByGoalId = new Map();
  for (const ev of allExistingEvents) {
    const gid = String(ev.goalId);
    if (!eventsByGoalId.has(gid)) eventsByGoalId.set(gid, []);
    eventsByGoalId.get(gid).push(ev);
  }

  const context = {
    user: userDoc,
    cfProfile,
    activityDocs,
    codeforcesSolvedProblems,
    codeforcesFullScan,
    reconcile,
    allowPostDeadlineFinalSync,
    syncTimestamp,
  };

  let updatedGoals = 0;

  for (const goal of activeGoals) {
    const existingForGoal = eventsByGoalId.get(String(goal._id)) || [];
    const { newEvents, staleSourceIds } = evaluateGoalAgainstContext(
      goal,
      existingForGoal,
      context
    );

    const existingIds = new Set(existingForGoal.map((e) => e.sourceEventId));
    const trulyNewEvents = newEvents.filter((e) => !existingIds.has(e.sourceEventId));
    const existingSum = existingForGoal.reduce(
      (sum, ev) => sum + Number(ev.contribution || 0),
      0
    );
    const cacheMismatch = Number(goal.currentProgress || 0) !== existingSum;
    const isPastDeadline = new Date(goal.deadline).getTime() < syncTimestamp.getTime();
    const canFailOnPlatform =
      finalSyncSucceededByPlatform === null
        ? false
        : Boolean(finalSyncSucceededByPlatform[goal.platform]);
    const needsFailTransition =
      isPastDeadline &&
      canFailOnPlatform &&
      existingSum < Number(goal.targetValue || 0) &&
      staleSourceIds.length === 0 &&
      trulyNewEvents.length === 0;

    // Avoid unnecessary DB writes when nothing changed and cache matches verified events
    if (
      trulyNewEvents.length === 0 &&
      staleSourceIds.length === 0 &&
      !cacheMismatch &&
      !needsFailTransition
    ) {
      continue;
    }

    if (staleSourceIds.length > 0) {
      await runWithTransactionIfSupported(async (session) => {
        await GoalEvent.deleteMany(
          {
            userId: userObjId,
            goalId: goal._id,
            sourceEventId: { $in: staleSourceIds },
          },
          session ? { session } : {}
        );
      });
    }

    if (trulyNewEvents.length > 0) {
      const updated = await recordVerifiedGoalEvents(userObjId, goal._id, trulyNewEvents);
      if (updated.status === "completed") {
        await emitGoalNotification({
          user: userDoc,
          userId: userObjId,
          goal: { ...goal, currentProgress: updated.currentProgress, status: "completed" },
          eventType: "goal_completed",
          idempotencyKey: `goal_completed:${goal._id}`,
          now: syncTimestamp,
        }).catch(() => {});
      } else if (
        isPastDeadline &&
        canFailOnPlatform &&
        updated.status === "active" &&
        updated.currentProgress < goal.targetValue
      ) {
        await UserGoal.updateMany(
          { _id: goal._id, userId: userObjId, status: "active", deletedAt: null },
          { $set: { status: "failed" } }
        );
        await emitGoalNotification({
          user: userDoc,
          userId: userObjId,
          goal: { ...goal, currentProgress: updated.currentProgress, status: "failed" },
          eventType: "goal_failed",
          idempotencyKey: `goal_failed:${goal._id}`,
          now: syncTimestamp,
        }).catch(() => {});
      }
      updatedGoals++;
    } else if (cacheMismatch || staleSourceIds.length > 0) {
      const rebuilt = await rebuildGoalProgressFromEvents(userObjId, goal._id);
      if (rebuilt.status === "completed") {
        await emitGoalNotification({
          user: userDoc,
          userId: userObjId,
          goal: { ...goal, currentProgress: rebuilt.currentProgress, status: "completed" },
          eventType: "goal_completed",
          idempotencyKey: `goal_completed:${goal._id}`,
          now: syncTimestamp,
        }).catch(() => {});
      } else if (isPastDeadline && canFailOnPlatform && rebuilt.currentProgress < goal.targetValue) {
        await UserGoal.updateMany(
          { _id: goal._id, userId: userObjId, status: "active", deletedAt: null },
          { $set: { status: "failed" } }
        );
        await emitGoalNotification({
          user: userDoc,
          userId: userObjId,
          goal: { ...goal, currentProgress: rebuilt.currentProgress, status: "failed" },
          eventType: "goal_failed",
          idempotencyKey: `goal_failed:${goal._id}`,
          now: syncTimestamp,
        }).catch(() => {});
      }
      updatedGoals++;
    } else if (needsFailTransition) {
      await UserGoal.updateMany(
        { _id: goal._id, userId: userObjId, status: "active", deletedAt: null },
        { $set: { status: "failed" } }
      );
      await emitGoalNotification({
        user: userDoc,
        userId: userObjId,
        goal: { ...goal, currentProgress: existingSum, status: "failed" },
        eventType: "goal_failed",
        idempotencyKey: `goal_failed:${goal._id}`,
        now: syncTimestamp,
      }).catch(() => {});
      updatedGoals++;
    }
  }

  return {
    evaluatedGoals: activeGoals.length,
    updatedGoals,
  };
};

/**
 * Called automatically when platform synchronization finishes (GitHub, LeetCode,
 * Codeforces, TryHackMe) or when new goals are created against existing Activity data.
 */
export const evaluateGoalsAfterSync = async (userId, options = {}) => {
  return runSerializedForUser(userId, () =>
    evaluateUserGoalsInternal(userId, { ...options, reconcile: false })
  );
};

/**
 * Full reconciliation against trusted DB Activity, platformStats, rating history,
 * and GoalEvent logs. Repairs drifted/corrupted `currentProgress` caches and
 * applies historical backfills or corrections.
 */
export const reconcileGoalsForUser = async (userId, options = {}) => {
  return runSerializedForUser(userId, () =>
    evaluateUserGoalsInternal(userId, { ...options, reconcile: true })
  );
};
