import { Types } from "mongoose";
import UserGoal from "../models/UserGoal.js";
import GoalEvent from "../models/GoalEvent.js";
import GoalProgress from "../models/GoalProgress.js";
import {
  GOAL_PLATFORMS,
  GOAL_STATUSES,
  getAvailableMetricsForUser,
  getGoalMetric,
  isUserConnectedToPlatform,
  validateGoalMetricTarget,
} from "../config/goalMetrics.js";
import {
  isValidIanaTimezone,
  parseGoalDateBoundary,
  toDateKeyInTimezone,
} from "../utils/goalTimezone.js";
import { runWithTransactionIfSupported } from "../utils/mongoTransactions.js";
import { getOwnedGoalProgressHistory } from "./goalStorageService.js";
import {
  evaluateGoalsAfterSync,
  reconcileGoalsForUser,
} from "./goalEvaluationService.js";
import { emitGoalNotification } from "./goalNotificationService.js";

const STATUS_SORT_ORDER = Object.freeze({
  active: 0,
  completed: 1,
  failed: 2,
  cancelled: 3,
});

const createHttpError = (statusCode, message) => {
  const err = new Error(message);
  err.statusCode = statusCode;
  return err;
};

const assertValidObjectId = (goalId) => {
  if (!Types.ObjectId.isValid(goalId)) {
    throw createHttpError(400, "Invalid goalId format.");
  }
  return new Types.ObjectId(goalId);
};

const computePercentage = (currentProgress, targetValue) => {
  if (!Number.isFinite(targetValue) || targetValue <= 0) return 0;
  return Math.min(100, Math.max(0, Math.round((currentProgress / targetValue) * 10000) / 100));
};

const buildDeadlineInfo = (goal, now = new Date()) => {
  const deadlineMs = new Date(goal.deadline).getTime();
  const startMs = new Date(goal.startDate).getTime();
  const msRemaining = Math.max(0, deadlineMs - now.getTime());
  const daysRemaining = Math.ceil(msRemaining / (1000 * 60 * 60 * 24));
  return {
    startDate: goal.startDate,
    deadline: goal.deadline,
    timezone: goal.timezone,
    startDateKey: toDateKeyInTimezone(startMs, goal.timezone),
    deadlineDateKey: toDateKeyInTimezone(deadlineMs, goal.timezone),
    isExpired: now.getTime() > deadlineMs,
    msRemaining,
    daysRemaining,
  };
};

export const formatGoalResponse = (goal, now = new Date(), extra = {}) => {
  const plain = typeof goal.toObject === "function" ? goal.toObject() : goal;
  const currentProgress = Number(plain.currentProgress || 0);
  const targetValue = Number(plain.targetValue || 1);
  const metricDef = getGoalMetric(plain.metric);

  return {
    _id: plain._id,
    userId: plain.userId,
    title: plain.title,
    platform: plain.platform,
    metric: plain.metric,
    unit: metricDef?.unit ?? null,
    metricDisplayName: metricDef?.displayName ?? plain.metric,
    ...(extra.includeMetricMeta && {
      metricDescription: metricDef?.description ?? null,
      countingRule: metricDef?.countingRule ?? null,
      limitations: metricDef?.limitations ?? null,
    }),
    ...(extra.recentChange !== undefined && { recentChange: extra.recentChange }),
    targetValue,
    currentProgress,
    remainingTarget: Math.max(0, targetValue - currentProgress),
    percentage: computePercentage(currentProgress, targetValue),
    baselineValue: plain.baselineValue ?? null,
    startDate: plain.startDate,
    deadline: plain.deadline,
    timezone: plain.timezone,
    status: plain.status,
    completedAt: plain.completedAt ?? null,
    deadlineInfo: buildDeadlineInfo(plain, now),
    createdAt: plain.createdAt,
    updatedAt: plain.updatedAt,
  };
};

const extractSnapshotBaseline = (user, metricDef) => {
  if (!metricDef?.requiresBaseline) return null;
  const stats = user?.platformStats || {};
  switch (metricDef.key) {
    case "github_public_repos_delta":
      return Number(stats.github?.publicRepos || 0);
    case "leetcode_unique_solved_delta":
      return Number(stats.leetcode?.totalSolved || 0);
    case "leetcode_easy_solved_delta":
      return Number(stats.leetcode?.easy || 0);
    case "leetcode_medium_solved_delta":
      return Number(stats.leetcode?.medium || 0);
    case "leetcode_hard_solved_delta":
      return Number(stats.leetcode?.hard || 0);
    case "codeforces_unique_solved_delta":
      return Number(stats.codeforces?.uniqueSolved || 0);
    default:
      return 0;
  }
};

const ACTIVITY_FIELD_BY_PLATFORM = Object.freeze({
  github: "githubCount",
  leetcode: "leetcodeCount",
  codeforces: "codeforcesCount",
  tryhackme: "tryhackmeCount",
});

const hasConfirmedPostDeadlineSync = (user, goal) => {
  const deadlineMs = new Date(goal.deadline).getTime();
  if (goal.platform === "codeforces") {
    return Boolean(
      user?.codeforcesLastSyncedAt &&
        user?.codeforcesSyncStatus === "done" &&
        new Date(user.codeforcesLastSyncedAt).getTime() >= deadlineMs
    );
  }
  return Boolean(
    user?.lastSynced &&
      user?.syncStatus !== "failed" &&
      new Date(user.lastSynced).getTime() >= deadlineMs
  );
};

const expirePastDueActiveGoalsForUser = async (user, now = new Date()) => {
  const expiredCandidates = await UserGoal.find({
    userId: user._id,
    deletedAt: null,
    status: "active",
    deadline: { $lt: now },
  })
    .select("_id userId title platform metric timezone deadline startDate currentProgress targetValue")
    .lean();

  const toFail = expiredCandidates.filter(
    (g) =>
      Number(g.currentProgress || 0) < Number(g.targetValue || 0) &&
      hasConfirmedPostDeadlineSync(user, g)
  );
  const toFailIds = toFail.map((g) => g._id);

  if (toFailIds.length > 0) {
    await UserGoal.updateMany(
      { _id: { $in: toFailIds }, status: "active", deletedAt: null },
      { $set: { status: "failed" } }
    );
    for (const g of toFail) {
      await emitGoalNotification({
        user,
        goal: { ...g, status: "failed" },
        eventType: "goal_failed",
        idempotencyKey: `goal_failed:${g._id}`,
        now,
      }).catch(() => {});
    }
  }
};

// ─── Service API methods ──────────────────────────────────────────────────────

export const listConnectedPlatformsSummary = (user) => {
  const candidates = [
    { platform: "github", handle: user?.githubUsername || null },
    { platform: "leetcode", handle: user?.leetcodeUsername || null },
    { platform: "codeforces", handle: user?.codeforcesHandle || null },
    {
      platform: "tryhackme",
      handle: user?.tryhackmeUsername && user?.tryhackmeUserId ? user.tryhackmeUsername : null,
    },
  ];
  const available = getAvailableMetricsForUser(user);

  return candidates
    .filter((c) => Boolean(c.handle))
    .map((c) => {
      const count = available.filter((m) => m.platform === c.platform).length;
      return {
        platform: c.platform,
        handle: c.handle,
        availableMetricsCount: count,
        verifiable: count > 0,
      };
    });
};

export const listAvailableMetrics = (user) => {
  return getAvailableMetricsForUser(user).map((entry) => ({
    key: entry.key,
    metricKey: entry.key,
    platform: entry.platform,
    displayName: entry.displayName,
    description: entry.description,
    countingRule: entry.countingRule,
    limitations: entry.limitations,
    previewPhrase: entry.previewPhrase,
    unit: entry.unit,
    suggestedRange: {
      min: entry.minTarget,
      max: entry.maxTarget,
    },
    requiresBaseline: entry.requiresBaseline,
    supportsBackdatedStart: entry.supportsBackdatedStart,
  }));
};

export const createGoalForUser = async (user, payload = {}) => {
  if (
    payload.currentProgress !== undefined ||
    payload.status !== undefined ||
    payload.completedAt !== undefined
  ) {
    throw createHttpError(
      400,
      "Goal progress and status are automatically computed by DashX and cannot be set manually."
    );
  }

  const rawTitle = typeof payload.title === "string" ? payload.title.trim() : "";
  const platform = typeof payload.platform === "string" ? payload.platform.trim() : "";
  const metric = typeof payload.metric === "string" ? payload.metric.trim() : "";
  const timezone =
    payload.timezone !== undefined && payload.timezone !== null && String(payload.timezone).trim()
      ? String(payload.timezone).trim()
      : "UTC";

  if (rawTitle.length < 2 || rawTitle.length > 120) {
    throw createHttpError(400, "Goal title must be between 2 and 120 characters.");
  }

  if (!GOAL_PLATFORMS.includes(platform)) {
    throw createHttpError(400, `Invalid or unsupported platform "${platform}".`);
  }

  const metricDef = getGoalMetric(metric);
  if (!metricDef || !metricDef.supported) {
    throw createHttpError(400, `Goal metric "${metric}" is not supported.`);
  }

  if (metricDef.platform !== platform) {
    throw createHttpError(
      400,
      `Metric "${metric}" belongs to "${metricDef.platform}", not "${platform}".`
    );
  }

  if (!isUserConnectedToPlatform(user, platform)) {
    throw createHttpError(
      400,
      `Platform "${platform}" is not connected to your account. Connect it in Settings first.`
    );
  }

  if (!isValidIanaTimezone(timezone)) {
    throw createHttpError(400, `Invalid IANA timezone "${timezone}".`);
  }

  const targetValue = Number(payload.targetValue);
  const targetValidation = validateGoalMetricTarget(platform, metric, targetValue);
  if (!targetValidation.valid) {
    throw createHttpError(400, targetValidation.reason);
  }

  const startDate = parseGoalDateBoundary(payload.startDate, timezone, "start");
  if (!startDate) {
    throw createHttpError(400, "Invalid startDate. Provide a valid YYYY-MM-DD or ISO date.");
  }

  const deadline = parseGoalDateBoundary(payload.deadline, timezone, "end");
  if (!deadline) {
    throw createHttpError(400, "Invalid deadline. Provide a valid YYYY-MM-DD or ISO date.");
  }

  if (deadline.getTime() <= startDate.getTime()) {
    throw createHttpError(400, "deadline must be after startDate.");
  }

  const now = new Date();
  if (deadline.getTime() <= now.getTime()) {
    throw createHttpError(400, "deadline must be in the future.");
  }

  if (!metricDef.supportsBackdatedStart) {
    const startKey = toDateKeyInTimezone(startDate, timezone);
    const todayKey = toDateKeyInTimezone(now, timezone);
    if (startKey < todayKey) {
      throw createHttpError(
        400,
        `Metric "${metric}" tracks incremental snapshots from goal creation and cannot have a backdated startDate (${startKey} < ${todayKey}).`
      );
    }
  }

  const existingDuplicate = await UserGoal.findOne({
    userId: user._id,
    platform,
    metric,
    status: "active",
    deletedAt: null,
  }).lean();

  if (existingDuplicate) {
    throw createHttpError(
      409,
      `You already have an active goal tracking "${metricDef.displayName}". Complete, cancel, or edit it instead.`
    );
  }

  const baselineValue = extractSnapshotBaseline(user, metricDef);

  const created = await UserGoal.create({
    userId: user._id,
    title: rawTitle,
    platform,
    metric,
    targetValue,
    startDate,
    deadline,
    timezone,
    status: "active",
    currentProgress: 0,
    completedAt: null,
    baselineValue,
    deletedAt: null,
  });

  await evaluateGoalsAfterSync(user._id, {
    goalId: created._id,
    platforms: [platform],
    syncTimestamp: now,
  }).catch((err) => {
    console.warn(`[Goals] initial evaluation warning for ${created._id}:`, err.message);
  });

  const refreshed = await UserGoal.findOne({
    _id: created._id,
    userId: user._id,
    deletedAt: null,
  }).lean();

  const finalGoal = refreshed || created;
  const creationEventType =
    finalGoal.status === "completed" ? "goal_completed" : "goal_created";
  await emitGoalNotification({
    user,
    goal: finalGoal,
    eventType: creationEventType,
    idempotencyKey: `${creationEventType}:${finalGoal._id}`,
    now,
  }).catch((err) => {
    console.warn(`[GoalNotification] create emit warning:`, err.message);
  });

  return formatGoalResponse(finalGoal, now);
};

export const listGoalsForUser = async (user, filters = {}) => {
  const filterQuery = {
    userId: user._id,
    deletedAt: null,
  };

  if (filters.status !== undefined && filters.status !== "") {
    if (!GOAL_STATUSES.includes(filters.status)) {
      throw createHttpError(400, `Invalid status filter "${filters.status}".`);
    }
    filterQuery.status = filters.status;
  }

  if (filters.platform !== undefined && filters.platform !== "") {
    if (!GOAL_PLATFORMS.includes(filters.platform)) {
      throw createHttpError(400, `Invalid platform filter "${filters.platform}".`);
    }
    filterQuery.platform = filters.platform;
  }

  const now = new Date();
  await expirePastDueActiveGoalsForUser(user, now);

  const visible = await UserGoal.find(filterQuery).sort({ createdAt: -1 }).lean();

  visible.sort((a, b) => {
    const rankDiff =
      (STATUS_SORT_ORDER[a.status] ?? 99) - (STATUS_SORT_ORDER[b.status] ?? 99);
    if (rankDiff !== 0) return rankDiff;
    return new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime();
  });

  // Compute compact recent progress deltas for active goals using GoalProgress snapshots only
  const recentChangeByGoalId = new Map();
  const activeGoalIds = visible.filter((g) => g.status === "active").map((g) => g._id);
  if (activeGoalIds.length > 0) {
    const snapshots = await GoalProgress.find({
      userId: user._id,
      goalId: { $in: activeGoalIds },
    })
      .select("goalId date progressValue")
      .sort({ date: -1 })
      .lean();

    const grouped = new Map();
    for (const snap of snapshots) {
      const gid = String(snap.goalId);
      if (!grouped.has(gid)) grouped.set(gid, []);
      const arr = grouped.get(gid);
      if (arr.length < 2) arr.push(snap);
    }

    for (const [gid, arr] of grouped.entries()) {
      const sortedDesc = [...arr].sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0));
      if (sortedDesc.length >= 2) {
        recentChangeByGoalId.set(
          gid,
          Math.max(0, Number(sortedDesc[0].progressValue || 0) - Number(sortedDesc[1].progressValue || 0))
        );
      } else if (sortedDesc.length === 1) {
        recentChangeByGoalId.set(gid, Number(sortedDesc[0].progressValue || 0));
      }
    }
  }

  return visible.map((g) =>
    formatGoalResponse(g, now, {
      recentChange: recentChangeByGoalId.get(String(g._id)) ?? 0,
    })
  );
};

export const getGoalDetailsForUser = async (user, goalId) => {
  const goalObjId = assertValidObjectId(goalId);
  const now = new Date();
  await expirePastDueActiveGoalsForUser(user, now);

  const goal = await UserGoal.findOne({
    _id: goalObjId,
    userId: user._id,
    deletedAt: null,
  }).lean();

  if (!goal) {
    throw createHttpError(404, "Goal not found.");
  }

  const [progressHistory, eventsCount, recentEvents] = await Promise.all([
    getOwnedGoalProgressHistory(user._id, goalObjId),
    GoalEvent.countDocuments({ userId: user._id, goalId: goalObjId }),
    GoalEvent.find({ userId: user._id, goalId: goalObjId })
      .select("eventDate contribution sourceEventId metadata createdAt")
      .sort({ eventDate: -1, createdAt: -1 })
      .limit(10)
      .lean(),
  ]);

  const formatted = formatGoalResponse(goal, now, { includeMetricMeta: true });

  return {
    goal: formatted,
    progress: {
      currentProgress: formatted.currentProgress,
      targetValue: formatted.targetValue,
      remainingTarget: formatted.remainingTarget,
      percentage: formatted.percentage,
      status: formatted.status,
      completedAt: formatted.completedAt,
      eventsCount,
    },
    deadlineInfo: formatted.deadlineInfo,
    progressHistory,
    recentEvents,
  };
};

export const updateGoalForUser = async (user, goalId, updates = {}) => {
  const goalObjId = assertValidObjectId(goalId);

  return runWithTransactionIfSupported(async (session) => {
    const goal = await UserGoal.findOne({
      _id: goalObjId,
      userId: user._id,
      deletedAt: null,
    }).session(session);

    if (!goal) {
      throw createHttpError(404, "Goal not found.");
    }

    if (goal.status === "cancelled" || goal.status === "failed") {
      throw createHttpError(400, `Cannot update a ${goal.status} goal.`);
    }

    if (
      updates.currentProgress !== undefined ||
      updates.status !== undefined ||
      updates.completedAt !== undefined ||
      updates.baselineValue !== undefined ||
      updates.deletedAt !== undefined
    ) {
      throw createHttpError(
        400,
        "Goal progress and completion status are calculated automatically and cannot be modified manually."
      );
    }

    const wantsPlatformChange =
      updates.platform !== undefined && updates.platform !== goal.platform;
    const wantsMetricChange =
      updates.metric !== undefined && updates.metric !== goal.metric;

    if (wantsPlatformChange || wantsMetricChange) {
      const recordedEvents = await GoalEvent.countDocuments({
        userId: user._id,
        goalId: goalObjId,
      }).session(session);

      if (recordedEvents > 0) {
        throw createHttpError(
          400,
          "Cannot change platform or metric after verified events have been recorded."
        );
      }
      if (goal.status !== "active") {
        throw createHttpError(400, "Cannot change platform or metric on a completed goal.");
      }

      const nextPlatform = updates.platform ?? goal.platform;
      const nextMetric = updates.metric ?? goal.metric;
      if (!GOAL_PLATFORMS.includes(nextPlatform)) {
        throw createHttpError(400, `Invalid platform "${nextPlatform}".`);
      }
      const nextMetricDef = getGoalMetric(nextMetric);
      if (!nextMetricDef || !nextMetricDef.supported) {
        throw createHttpError(400, `Goal metric "${nextMetric}" is not supported.`);
      }
      if (nextMetricDef.platform !== nextPlatform) {
        throw createHttpError(
          400,
          `Metric "${nextMetric}" belongs to "${nextMetricDef.platform}", not "${nextPlatform}".`
        );
      }
      if (!isUserConnectedToPlatform(user, nextPlatform)) {
        throw createHttpError(
          400,
          `Platform "${nextPlatform}" is not connected to your account.`
        );
      }

      const dup = await UserGoal.findOne({
        _id: { $ne: goalObjId },
        userId: user._id,
        platform: nextPlatform,
        metric: nextMetric,
        status: "active",
        deletedAt: null,
      })
        .session(session)
        .lean();
      if (dup) {
        throw createHttpError(
          409,
          `You already have an active goal tracking "${nextMetricDef.displayName}".`
        );
      }

      goal.platform = nextPlatform;
      goal.metric = nextMetric;
      goal.baselineValue = extractSnapshotBaseline(user, nextMetricDef);
    }

    if (goal.status === "completed") {
      if (updates.targetValue !== undefined || updates.deadline !== undefined) {
        throw createHttpError(400, "Cannot modify targetValue or deadline on a completed goal.");
      }
    }

    if (updates.title !== undefined) {
      const nextTitle = typeof updates.title === "string" ? updates.title.trim() : "";
      if (nextTitle.length < 2 || nextTitle.length > 120) {
        throw createHttpError(400, "Goal title must be between 2 and 120 characters.");
      }
      goal.title = nextTitle;
    }

    if (updates.targetValue !== undefined) {
      const nextTarget = Number(updates.targetValue);
      const check = validateGoalMetricTarget(goal.platform, goal.metric, nextTarget);
      if (!check.valid) {
        throw createHttpError(400, check.reason);
      }
      goal.targetValue = nextTarget;
    }

    if (updates.deadline !== undefined) {
      const nextDeadline = parseGoalDateBoundary(updates.deadline, goal.timezone, "end");
      if (!nextDeadline) {
        throw createHttpError(400, "Invalid deadline. Provide a valid YYYY-MM-DD or ISO date.");
      }
      if (nextDeadline.getTime() <= new Date(goal.startDate).getTime()) {
        throw createHttpError(400, "deadline must be after startDate.");
      }
      if (nextDeadline.getTime() <= Date.now()) {
        throw createHttpError(400, "deadline must be in the future.");
      }
      goal.deadline = nextDeadline;
    }

    const becameCompleted =
      goal.status === "active" && goal.currentProgress >= goal.targetValue;
    if (becameCompleted) {
      goal.status = "completed";
      goal.completedAt = goal.completedAt || new Date();
    }

    await goal.save(session ? { session } : {});

    // Keep latest GoalProgress target/percentage consistent if targetValue changed
    if (updates.targetValue !== undefined) {
      const todayKey = toDateKeyInTimezone(new Date(), goal.timezone);
      await GoalProgress.findOneAndUpdate(
        { userId: user._id, goalId: goalObjId, date: todayKey },
        {
          $set: {
            userId: user._id,
            progressValue: goal.currentProgress,
            targetValue: goal.targetValue,
            percentage: computePercentage(goal.currentProgress, goal.targetValue),
          },
        },
        { upsert: true, runValidators: true, ...(session && { session }) }
      );
    }

    if (becameCompleted) {
      await emitGoalNotification({
        user,
        goal,
        eventType: "goal_completed",
        idempotencyKey: `goal_completed:${goal._id}`,
      }).catch(() => {});
    }

    return formatGoalResponse(goal);
  });
};

export const cancelGoalForUser = async (user, goalId) => {
  const goalObjId = assertValidObjectId(goalId);
  const goal = await UserGoal.findOne({
    _id: goalObjId,
    userId: user._id,
    deletedAt: null,
  });

  if (!goal) {
    throw createHttpError(404, "Goal not found.");
  }

  if (goal.status !== "active") {
    throw createHttpError(400, `Only active goals can be cancelled (current status: ${goal.status}).`);
  }

  goal.status = "cancelled";
  await goal.save();

  await emitGoalNotification({
    user,
    goal,
    eventType: "goal_cancelled",
    idempotencyKey: `goal_cancelled:${goal._id}`,
  }).catch(() => {});

  return formatGoalResponse(goal);
};

/**
 * Safely soft-deletes a goal so audit/event records (GoalEvent, GoalProgress, Activity)
 * stay intact without breaking historical reporting or foreign-key integrity.
 */
export const deleteGoalForUser = async (user, goalId) => {
  const goalObjId = assertValidObjectId(goalId);
  const goal = await UserGoal.findOne({
    _id: goalObjId,
    userId: user._id,
    deletedAt: null,
  });

  if (!goal) {
    throw createHttpError(404, "Goal not found.");
  }

  goal.deletedAt = new Date();
  if (goal.status === "active") {
    goal.status = "cancelled";
  }
  await goal.save();

  return {
    deleted: true,
    goalId: goal._id,
    auditPreserved: true,
  };
};

export const reconcileUserGoals = async (user) => {
  return reconcileGoalsForUser(user._id);
};
