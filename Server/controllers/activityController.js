import { syncUserActivity, calculateStreaks } from "../services/activityService.js";
import {
  validateGitHubUsername,
} from "../services/githubService.js";
import {
  validateLeetCodeUsername,
} from "../services/leetcodeService.js";
import { validateTryHackMeUsername } from "../services/tryhackmeService.js";
import { validateCodeforcesHandle, runIncrementalCodeforcesSync } from "../services/codeforcesService.js";
import User from "../models/User.js";
import Activity from "../models/Activity.js";
import { extractLeetCodeUsername } from "../utils/sanitize.js";

// ─── POST /activity/sync ─────────────────────────────────────────────────────

/**
 * Triggers a full sync for the logged-in user.
 * Fetches GitHub + LeetCode data, merges, saves to DB.
 *
 * Guards:
 *   - leetcodeUsername must be set (redirect to setup if not)
 *   - rate limit: don't allow sync if lastSynced < 1 hour ago
 */
export const syncActivity = async (req, res) => {
  try {
    const user = req.user;

    // need at least GitHub (always connected) — no LeetCode/THM required
    if (user.lastSynced) {
      const minutesSince = (Date.now() - new Date(user.lastSynced).getTime()) / 60000;
      if (minutesSince < 1){
        return res.status(429).json({
          success: false,
          message: `Synced ${Math.floor(minutesSince)} min ago. Wait ${Math.ceil(60 - minutesSince)} more minutes.`,
          lastSynced: user.lastSynced,
        });
      }
    }

    const syncPromises = [
      syncUserActivity(
        user._id,
        user.githubUsername,
        user.leetcodeUsername || null,
        user.tryhackmeUsername || null,
        user.tryhackmeUserId || null,
        user.lastSynced
      )
    ];

    if (user.codeforcesHandle) {
      syncPromises.push(
        runIncrementalCodeforcesSync(
          user._id,
          user.codeforcesHandle,
          user.codeforcesLastSubmissionId,
          { reconcileOnAccepted: true, reconcileSmallHistory: true }
        ).catch((cfErr) => {
          console.warn("[syncActivity] Codeforces incremental sync failed:", cfErr.message);
          return null;
        })
      );
    }

    const [stats] = await Promise.all(syncPromises);

    res.status(200).json({
      success: true,
      message: stats.sourceErrors
        ? `Sync partially completed — ${Object.entries(stats.sourceErrors)
          .map(([s, m]) => `${s}: ${m}`)
          .join(" | ")}`
        : "Sync complete",
      stats,
    });
  } catch (err) {
    console.error("[syncActivity] error:", err.message);
    res.status(500).json({ success: false, message: err.message });
  }
};

// ─── GET /activity/heatmap ───────────────────────────────────────────────────

/**
 * Returns activity data for the heatmap — last 1 year by default.
 * Query params:
 *   ?from=2024-01-01   (optional, defaults to 1 year ago)
 *   ?to=2024-12-31     (optional, defaults to today)
 */
export const getHeatmap = async (req, res) => {
  try {
    const userId = req.user._id;

    // Use the client's local date if provided, otherwise fall back to a
    // timezone-safe "today" that covers both UTC and UTC+14 (the farthest
    // ahead timezone).  This ensures today's commits/submissions always
    // appear even when the server runs in UTC but the user is in IST/etc.
    const now = new Date();
    const localToday = req.query.today;
    const utcToday = now.toISOString().split("T")[0];
    const today = localToday || utcToday;

    const [y, m, d] = today.split("-").map(Number);

    const oneYearAgo = new Date(Date.UTC(y - 1, m - 1, d)).toISOString().split("T")[0];

    const from = req.query.from || oneYearAgo;
    const to = req.query.to || today;

    const days = await Activity.find({ userId, date: { $gte: from, $lte: to } })
      .sort({ date: 1 })
      .select("-_id -userId -__v")
      .lean();


    res.status(200).json({
      success: true,
      from,
      to,
      days, // [{ date, githubCount, leetcodeCount, totalCount }]
    });
  } catch (err) {
    console.error("[getHeatmap] error:", err.message);
    res.status(500).json({ success: false, message: "Server error" });
  }
};

// ─── GET /activity/stats ─────────────────────────────────────────────────────

/**
 * Returns summary stats for the dashboard cards:
 *   - currentStreak
 *   - longestStreak
 *   - totalActiveDays
 *   - totalContributions
 *   - weeklyActivity (last 7 days total)
 *   - lastSynced
 */
export const getStats = async (req, res) => {
  try {
    const userId = req.user._id;

    const allDays = await Activity.find({ userId, totalCount: { $gt: 0 } })
      .sort({ date: 1 })
      .select("-_id date totalCount githubCount leetcodeCount tryhackmeCount codeforcesCount")
      .lean();

    if (!allDays.length) {
      return res.status(200).json({
        success: true,
        stats: {
          currentStreak: 0, longestStreak: 0,
          totalActiveDays: 0, totalContributions: 0,
          weeklyActivity: 0, lastSynced: req.user.lastSynced,
          connectedPlatforms: {
            github: true,
            leetcode: !!req.user.leetcodeUsername,
            tryhackme: !!req.user.tryhackmeUsername,
            codeforces: !!req.user.codeforcesHandle,
          },
        },
      });
    }

    const { currentStreak, longestStreak } = calculateStreaks(allDays);
    const totalActiveDays = allDays.length;
    const totalContributions = allDays.reduce((s, d) => s + d.totalCount, 0);

    const sevenDaysAgo = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000).toISOString().split("T")[0];
    const weeklyActivity = allDays
      .filter((d) => d.date >= sevenDaysAgo)
      .reduce((s, d) => s + d.totalCount, 0);

    res.status(200).json({
      success: true,
      stats: {
        currentStreak,
        longestStreak,
        totalActiveDays,
        totalContributions,
        weeklyActivity,
        lastSynced: req.user.lastSynced,
        connectedPlatforms: {
          github: true,
          leetcode: !!req.user.leetcodeUsername,
          tryhackme: !!req.user.tryhackmeUsername,
          codeforces: !!req.user.codeforcesHandle,
        },
      },
    });
  } catch (err) {
    console.error("[getStats] error:", err.message);
    res.status(500).json({ success: false, message: "Server error" });
  }
};


// ─── GET /activity/platform-stats ────────────────────────────────────────────

/**
 * Returns cached profile stats from each connected platform.
 * Stats are populated during sync (stored in User.platformStats)
 * and supplemented with weekly activity counts from the Activity collection.
 *
 * This NEVER calls external APIs — all data comes from MongoDB.
 */
export const getPlatformStats = async (req, res) => {
  try {
    const user = await User.findById(req.user._id)
      .select("githubUsername leetcodeUsername tryhackmeUsername codeforcesHandle platformStats")
      .lean();

    const cached = user.platformStats || {};

    // Compute weekly stats from Activity collection (last 7 days)
    const sevenDaysAgo = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000)
      .toISOString()
      .split("T")[0];

    const recentDays = await Activity.find({
      userId: req.user._id,
      date: { $gte: sevenDaysAgo },
      totalCount: { $gt: 0 },
    })
      .sort({ date: -1 })
      .select("-_id date githubCount leetcodeCount tryhackmeCount codeforcesCount")
      .lean();

    const weeklyGithub = recentDays.reduce((s, d) => s + d.githubCount, 0);
    const weeklyLeetcode = recentDays.reduce((s, d) => s + d.leetcodeCount, 0);
    const weeklyTryhackme = recentDays.reduce((s, d) => s + (d.tryhackmeCount || 0), 0);
    const weeklyCodeforces = recentDays.reduce((s, d) => s + (d.codeforcesCount || 0), 0);

    // Derive last active date per platform from Activity data (last 365 days)
    const oneYearAgo = new Date(Date.now() - 365 * 24 * 60 * 60 * 1000)
      .toISOString()
      .split("T")[0];

    const [lastGhDay, lastLcDay, lastThmDay, lastCfDay] = await Promise.all([
      Activity.findOne({ userId: req.user._id, githubCount: { $gt: 0 }, date: { $gte: oneYearAgo } })
        .sort({ date: -1 }).select("-_id date").lean(),
      Activity.findOne({ userId: req.user._id, leetcodeCount: { $gt: 0 }, date: { $gte: oneYearAgo } })
        .sort({ date: -1 }).select("-_id date").lean(),
      Activity.findOne({ userId: req.user._id, tryhackmeCount: { $gt: 0 }, date: { $gte: oneYearAgo } })
        .sort({ date: -1 }).select("-_id date").lean(),
      Activity.findOne({ userId: req.user._id, codeforcesCount: { $gt: 0 }, date: { $gte: oneYearAgo } })
        .sort({ date: -1 }).select("-_id date").lean(),
    ]);

    // Build response — GitHub is always connected
    const github = {
      publicRepos: cached.github?.publicRepos ?? 0,
      contributionsThisWeek: weeklyGithub,
      username: user.githubUsername,
      lastActive: lastGhDay?.date || null,
    };

    const leetcode = user.leetcodeUsername
      ? {
          totalSolved: cached.leetcode?.totalSolved ?? 0,
          easy: cached.leetcode?.easy ?? 0,
          medium: cached.leetcode?.medium ?? 0,
          hard: cached.leetcode?.hard ?? 0,
          rating: cached.leetcode?.rating ?? null,
          maxRating: cached.leetcode?.maxRating ?? null,
          globalRanking: cached.leetcode?.globalRanking ?? null,
          topPercentage: cached.leetcode?.topPercentage ?? null,
          attendedContests: cached.leetcode?.attendedContests ?? 0,
          attemptsThisWeek: weeklyLeetcode,
          username: user.leetcodeUsername,
          lastActive: lastLcDay?.date || null,
        }
      : null;

    const tryhackme = user.tryhackmeUsername
      ? {
          roomsCompleted: cached.tryhackme?.roomsCompleted ?? null,
          level: cached.tryhackme?.level ?? 0,
          totalPoints: cached.tryhackme?.totalPoints ?? 0,
          rank: cached.tryhackme?.rank ?? null,
          eventsThisWeek: weeklyTryhackme,
          username: user.tryhackmeUsername,
          lastActive: lastThmDay?.date || null,
        }
      : null;

    const codeforces = user.codeforcesHandle
      ? {
          rating: cached.codeforces?.rating ?? null,
          maxRating: cached.codeforces?.maxRating ?? null,
          rank: cached.codeforces?.rank ?? null,
          maxRank: cached.codeforces?.maxRank ?? null,
          totalSubmissions: cached.codeforces?.totalSubmissions ?? 0,
          acceptedSubmissions: cached.codeforces?.acceptedSubmissions ?? 0,
          uniqueSolved: cached.codeforces?.uniqueSolved ?? 0,
          submissionsThisWeek: weeklyCodeforces,
          handle: user.codeforcesHandle,
          lastActive: lastCfDay?.date || null,
        }
      : null;

    res.status(200).json({
      success: true,
      platformStats: { github, leetcode, tryhackme, codeforces },
    });
  } catch (err) {
    console.error("[getPlatformStats] error:", err.message);
    res.status(500).json({ success: false, message: "Server error" });
  }
};

// ─── POST /activity/validate ─────────────────────────────────────────────────

/**
 * Validates both usernames before saving them.
 * Called from the setup page after GitHub login.
 *
 * Body: { leetcodeUsername: string }
 * (githubUsername comes from req.user — already verified via OAuth)
 */
export const validateUsernames = async (req, res) => {
  try {
    const { leetcodeUsername, tryhackmeUsername, codeforcesHandle } = req.body;
    const { githubUsername } = req.user;

    const checks = [validateGitHubUsername(githubUsername)];
    const haslc = !!leetcodeUsername;
    const hasthm = !!tryhackmeUsername;
    const hascf = !!codeforcesHandle;

    if (haslc) checks.push(validateLeetCodeUsername(extractLeetCodeUsername(leetcodeUsername)));
    if (hasthm) checks.push(validateTryHackMeUsername(tryhackmeUsername));
    if (hascf) checks.push(validateCodeforcesHandle(codeforcesHandle.trim()));

    const results = await Promise.allSettled(checks);

    let idx = 1;
    let lcRes = null;
    let thmRes = null;
    let cfRes = null;
    if (haslc) { lcRes = results[idx++]; }
    if (hasthm) { thmRes = results[idx++]; }
    if (hascf) { cfRes = results[idx++]; }

    res.status(200).json({
      success: true,
      validation: {
        github: { username: githubUsername, valid: results[0].status === "fulfilled" ? results[0].value : false },
        ...(haslc && { leetcode: { username: leetcodeUsername, valid: lcRes?.value ?? false } }),
        ...(hasthm && { tryhackme: { username: tryhackmeUsername, valid: thmRes?.value?.valid ?? false } }),
        ...(hascf && { codeforces: { handle: codeforcesHandle, valid: cfRes?.value ?? false } }),
      },
    });
  } catch (err) {
    console.error("[validateUsernames] error:", err.message);
    res.status(500).json({ success: false, message: "Server error" });
  }
};

// ─── DELETE /activity/cleanup ─────────────────────────────────────────────────

/**
 * One-time cleanup: removes all Activity docs where totalCount === 0.
 * Safe to call multiple times (idempotent).
 * These are legacy docs from before the "only save non-zero" change.
 */

export const cleanupZeroDays = async (req, res) => {
  try {
    const result = await Activity.deleteMany({ userId: req.user._id, totalCount: 0 });
    res.status(200).json({ success: true, message: `Removed ${result.deletedCount} zero-count documents`, deletedCount: result.deletedCount });
  } catch (err) {
    console.error("[cleanupZeroDays] error:", err.message);
    res.status(500).json({ success: false, message: "Server error" });
  }
};

// ─── GET /activity/leetcode-rating-history ──────────────────────────────────

/**
 * Returns the cached LeetCode contest rating history for the authenticated user.
 */
export const getLeetCodeRatingHistory = async (req, res) => {
  try {
    const user = await User.findById(req.user._id)
      .select("leetcodeUsername +leetcodeRatingHistory")
      .lean();

    if (!user?.leetcodeUsername) {
      return res.status(200).json({ success: true, username: null, ratingHistory: [] });
    }

    res.status(200).json({
      success: true,
      username: user.leetcodeUsername,
      ratingHistory: user.leetcodeRatingHistory ?? [],
    });
  } catch (err) {
    console.error("[getLeetCodeRatingHistory] error:", err.message);
    res.status(500).json({ success: false, message: "Server error" });
  }
};