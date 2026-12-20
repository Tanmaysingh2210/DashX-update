import jwt from "jsonwebtoken";
import User from "../models/User.js";
import { syncUserActivity } from "../services/activityService.js";
import { extractLeetCodeUsername } from "../utils/sanitize.js";

// ─── helpers ────────────────────────────────────────────────────────────────

const signToken = (userId) =>
  jwt.sign({ id: userId }, process.env.JWT_SECRET, {
    expiresIn: process.env.JWT_EXPIRES_IN || "7d",
  });

const attachCookie = (res, token) => {
  res.cookie("dashx_token", token, {
    httpOnly: true,
    secure: true,
    sameSite: "none",       // required for cross-origin cookie (backend ≠ frontend domain)
    maxAge: 7 * 24 * 60 * 60 * 1000,
  });
};

// ─── formatUser — consistent user object shape ───────────────────────────────

export const formatUser = (user) => ({
  id: user._id,
  githubUsername: user.githubUsername,
  leetcodeUsername: user.leetcodeUsername || null,
  tryhackmeUsername: user.tryhackmeUsername || null,
  codeforcesHandle: user.codeforcesHandle || null,
  avatar: user.avatar,
  email: user.email,
  lastSynced: user.lastSynced,
  longestStreak: user.longestStreak || 0,
  joinedAt: user.createdAt,
  isSetupComplete: !!(user.leetcodeUsername || user.tryhackmeUsername || user.codeforcesHandle),
  hasLeetCode: !!user.leetcodeUsername,
  hasTryHackMe: !!user.tryhackmeUsername,
  hasCodeforces: !!user.codeforcesHandle,
  isPublic: user.isPublic ?? true,
  includePrivate: user.includePrivate ?? false,
  weeklyReports: user.weeklyReports ?? false,
  notifications: user.notifications ?? true,
  syncStatus: user.syncStatus || "idle",
  codeforcesSyncStatus: user.codeforcesSyncStatus || "idle",
  codeforcesLastSyncedAt: user.codeforcesLastSyncedAt || null,
});

// ─── controllers ────────────────────────────────────────────────────────────

export const githubLogin = (req, res) => { };

/**
 * GET /auth/github/callback
 *
 * After passport resolves, set the JWT cookie and redirect to the
 * frontend's /auth/callback page. That page calls /auth/me itself,
 * handles the loading state, then navigates to /setup or /dashboard.
 *
 * Why redirect to /auth/callback instead of /dashboard directly?
 * Because when the browser follows the redirect to the frontend,
 * React mounts fresh and AuthContext fires /auth/me — but if there's
 * any tiny timing issue or cookie domain mismatch the user just sees
 * a blank redirect loop. /auth/callback gives us a dedicated loading
 * screen with error handling.
 */
export const githubCallback = (req, res) => {
  try {
    const token = signToken(req.user._id);
    attachCookie(res, token);
    res.redirect(`${process.env.CLIENT_URL}/auth/callback`);
  } catch (err) {
    console.error("[githubCallback] error:", err.message);
    res.redirect(`${process.env.CLIENT_URL}/login?error=auth_failed`);
  }
};

/**
 * GET /auth/me
 * Returns the currently logged-in user's profile.
 */
export const getMe = (req, res) => {
  res.status(200).json({ success: true, user: formatUser(req.user) });
};

/**
 * GET /auth/sync-status
 * Lightweight endpoint for polling initial sync progress.
 */
export const getSyncStatus = async (req, res) => {
  try {
    const user = await User.findById(req.user._id).select("syncStatus lastSynced").lean();
    res.status(200).json({
      success: true,
      syncStatus: user.syncStatus || "idle",
      lastSynced: user.lastSynced,
    });
  } catch (err) {
    console.error("[getSyncStatus] error:", err.message);
    res.status(500).json({ success: false, message: "Server error" });
  }
};

// ─── PATCH /auth/connect/leetcode ────────────────────────────────────────────

/**
 * Connects the user's LeetCode account.
 * Triggers a background sync after saving.
 * Body: { leetcodeUsername: string }
 */
export const connectLeetCode = async (req, res) => {
  try {
    const { leetcodeUsername } = req.body;
    if (!leetcodeUsername) {
      return res.status(400).json({ success: false, message: "leetcodeUsername is required" });
    }

    const cleaned = extractLeetCodeUsername(leetcodeUsername);
    if (cleaned.length < 2 || cleaned.length > 40) {
      return res.status(400).json({ success: false, message: "Invalid LeetCode username" });
    }

    const user = await User.findByIdAndUpdate(
      req.user._id,
      { leetcodeUsername: cleaned, syncStatus: "syncing" },
      { returnDocument: 'after' }
    );

    res.status(200).json({
      success: true,
      message: "LeetCode connected. Syncing in background…",
      user: formatUser(user),
    });

    // background sync — include all currently connected platforms
    syncUserActivity(
      user._id,
      user.githubUsername,
      cleaned,
      user.tryhackmeUsername,
      user.tryhackmeUserId,
      null // null = full sync since this is a new platform connection
    )
      .then(async () => {
        await User.findByIdAndUpdate(user._id, { syncStatus: "done" });
        console.log(`[Connect] LeetCode sync complete for ${user.githubUsername}`);
      })
      .catch(async (err) => {
        await User.findByIdAndUpdate(user._id, { syncStatus: "failed" });
        console.error(`[Connect] LeetCode sync failed:`, err.message);
      });

  } catch (err) {
    console.error("[connectLeetCode] error:", err.message);
    res.status(500).json({ success: false, message: "Server error" });
  }
};


// ─── PATCH /auth/connect/tryhackme ───────────────────────────────────────────

/**
 * Connects the user's TryHackMe account.
 *
 * TryHackMe aggressively rate-limits API calls from datacenter IPs (like Render),
 * so we skip real-time validation. Instead:
 *   1. Basic username format check (no API call)
 *   2. Save immediately → user sees "Connected" right away
 *   3. Background sync attempts to fetch activity data from THM
 *   4. If sync fails (rate limit / bad username), the hourly auto-sync retries
 *
 * Body: { tryhackmeUsername: string }
 */
export const connectTryHackMe = async (req, res) => {
  try {
    const { tryhackmeUsername } = req.body;
    console.log(`[Auth] connectTryHackMe called with username: ${tryhackmeUsername}`);
    
    if (!tryhackmeUsername) {
      return res.status(400).json({ success: false, message: "tryhackmeUsername is required" });
    }

    const cleaned = tryhackmeUsername.trim();

    // Basic format validation (no API call) — THM usernames are alphanumeric + underscores/hyphens
    if (cleaned.length < 2 || cleaned.length > 40 || !/^[a-zA-Z0-9_-]+$/.test(cleaned)) {
      return res.status(400).json({
        success: false,
        message: "Invalid TryHackMe username format. Usernames can only contain letters, numbers, underscores, and hyphens.",
      });
    }

    console.log(`[Auth] Saving TryHackMe username (skipping API validation): ${cleaned}`);

    const user = await User.findByIdAndUpdate(
      req.user._id,
      {
        tryhackmeUsername: cleaned,
        tryhackmeUserId: cleaned, // THM v2 API uses username directly
        syncStatus: "syncing",
      },
      { returnDocument: 'after' }
    );

    res.status(200).json({
      success: true,
      message: "TryHackMe connected. Syncing activity in background…",
      user: formatUser(user),
    });

    // background sync — will attempt to fetch THM data
    // if THM rate-limits, the sync still succeeds for other platforms
    // and the hourly auto-sync will retry THM later
    syncUserActivity(
      user._id,
      user.githubUsername,
      user.leetcodeUsername,
      cleaned,
      cleaned, // userId = username for THM v2
      null // full sync for new platform
    )
      .then(async () => {
        await User.findByIdAndUpdate(user._id, { syncStatus: "done" });
        console.log(`[Connect] TryHackMe sync complete for ${user.githubUsername}`);
      })
      .catch(async (err) => {
        await User.findByIdAndUpdate(user._id, { syncStatus: "failed" });
        console.error(`[Connect] TryHackMe sync failed:`, err.message);
      });

  } catch (err) {
    console.error("[connectTryHackMe] error:", err.message);
    res.status(500).json({ success: false, message: "Server error" });
  }
};

// ─── PATCH /auth/disconnect/:platform ────────────────────────────────────────

/**
 * Disconnects a platform (leetcode or tryhackme).
 * Clears the username from the User model.
 * Does NOT delete activity data — the user can reconnect later.
 */
export const disconnectPlatform = async (req, res) => {
  try {
    const { platform } = req.params;
    const allowed = ["leetcode", "tryhackme", "codeforces"];

    if (!allowed.includes(platform)) {
      return res.status(400).json({ success: false, message: "Unknown platform" });
    }

    const updates = {};
    if (platform === "leetcode") {
      updates.leetcodeUsername = null;
      updates.leetcodeRatingHistory = [];
      updates["platformStats.leetcode"] = {
        totalSolved: 0,
        easy: 0,
        medium: 0,
        hard: 0,
        rating: null,
        maxRating: null,
        globalRanking: null,
        topPercentage: null,
        attendedContests: 0,
      };
    }
    if (platform === "tryhackme") {
      updates.tryhackmeUsername = null;
      updates.tryhackmeUserId = null;
    }
    if (platform === "codeforces") {
      updates.codeforcesHandle = null;
      updates.codeforcesConnectedAt = null;
      updates.codeforcesLastSyncedAt = null;
      updates.codeforcesLastSubmissionId = null;
      updates.codeforcesSyncStatus = "idle";
      updates.codeforcesSyncError = null;
      updates["platformStats.codeforces"] = {
        rating: null,
        maxRating: null,
        rank: null,
        maxRank: null,
        totalSubmissions: 0,
        acceptedSubmissions: 0,
        uniqueSolved: 0,
      };
    }

    const user = await User.findByIdAndUpdate(req.user._id, updates, { returnDocument: 'after' });
    res.status(200).json({ success: true, message: `${platform} disconnected`, user: formatUser(user) });
  } catch (err) {
    console.error("[disconnectPlatform] error:", err.message);
    res.status(500).json({ success: false, message: "Server error" });
  }
};

export const setupLeetcode = connectLeetCode;

/**
 * PATCH /auth/preferences
 * Body: { includePrivate, weeklyReports, notifications }
 */
export const updatePreferences = async (req, res) => {
  try {
    const { includePrivate, weeklyReports, notifications } = req.body;
    const updates = {};
    if (typeof includePrivate === "boolean") updates.includePrivate = includePrivate;
    if (typeof weeklyReports === "boolean") updates.weeklyReports = weeklyReports;
    if (typeof notifications === "boolean") updates.notifications = notifications;

    const user = await User.findByIdAndUpdate(req.user._id, updates, { returnDocument: 'after' });
    res.status(200).json({ success: true, message: "Preferences updated", user: formatUser(user) });
  } catch (err) {
    console.error("[updatePreferences] error:", err.message);
    res.status(500).json({ success: false, message: "Server error" });
  }
};


/**
 * POST /auth/logout
 * Clears the JWT cookie.
 */
export const logout = (req, res) => {
  res.clearCookie("dashx_token", {
    httpOnly: true,
    secure: true,
    sameSite: "none",
  });

  res.status(200).json({ success: true, message: "Logged out" });
};