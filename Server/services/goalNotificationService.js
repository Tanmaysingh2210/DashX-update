import mongoose, { Types } from "mongoose";
import User from "../models/User.js";
import UserGoal from "../models/UserGoal.js";
import GoalNotification from "../models/GoalNotification.js";
import { getGoalMetric } from "../config/goalMetrics.js";
import {
  diffCalendarDateKeys,
  toDateKeyInTimezone,
} from "../utils/goalTimezone.js";

const REMINDER_EVENT_TYPES = new Set([
  "goal_deadline_approaching",
  "goal_behind_pace",
]);

const PLATFORM_LABELS = Object.freeze({
  github: "GitHub",
  leetcode: "LeetCode",
  codeforces: "Codeforces",
  tryhackme: "TryHackMe",
});

const isNotificationStoreAvailable = () =>
  mongoose.connection.readyState === 1 ||
  GoalNotification.findOne !== mongoose.Model.findOne;

const toObjectId = (id) =>
  id instanceof Types.ObjectId ? id : new Types.ObjectId(id);

const formatDeadlineHuman = (deadline, timezone) => {
  const key = toDateKeyInTimezone(deadline, timezone || "UTC");
  const [y, m, d] = key.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d)).toLocaleDateString("en-US", {
    month: "long",
    day: "numeric",
    year: "numeric",
    timeZone: "UTC",
  });
};

const computeRetryDate = (attempts, now = new Date()) => {
  const backoffMs = 5 * 60 * 1000 * Math.pow(2, Math.max(0, attempts - 1));
  return new Date(now.getTime() + backoffMs);
};

/**
 * Formats notification title & body strictly from backend-computed progress.
 */
export const buildGoalNotificationContent = (eventType, goal) => {
  const platformName = PLATFORM_LABELS[goal.platform] || goal.platform;
  const metricDef = getGoalMetric(goal.metric);
  const unit = goal.unit || metricDef?.unit || "units";
  const current = Number(goal.currentProgress || 0);
  const target = Number(goal.targetValue || 0);
  const remaining = Math.max(0, target - current);
  const deadlineText = formatDeadlineHuman(goal.deadline, goal.timezone);

  const verb =
    unit === "problems"
      ? "solved"
      : unit === "days"
        ? "logged"
        : "completed";

  switch (eventType) {
    case "goal_created":
      return {
        title: `${platformName} goal created`,
        message: `Your ${platformName} goal "${goal.title}" is now active. Target: ${target} ${unit} by ${deadlineText}.`,
      };
    case "goal_completed":
      return {
        title: `${platformName} goal completed`,
        message: `Goal achieved! Your ${platformName} goal "${goal.title}" reached ${current} of ${target} ${unit}.`,
      };
    case "goal_deadline_approaching":
      return {
        title: `${platformName} goal deadline approaching`,
        message: `Your ${platformName} goal "${goal.title}" is approaching its deadline (${deadlineText}). You have ${verb} ${current} of ${target} ${unit}, with ${remaining} remaining.`,
      };
    case "goal_behind_pace":
      return {
        title: `${platformName} goal behind pace`,
        message: `Your ${platformName} goal "${goal.title}" is behind pace. You have ${verb} ${current} of ${target} ${unit}, with ${remaining} remaining before ${deadlineText}.`,
      };
    case "goal_failed":
      return {
        title: `${platformName} goal ended`,
        message: `Your ${platformName} goal "${goal.title}" missed its deadline (${deadlineText}) with ${current} of ${target} ${unit} verified.`,
      };
    case "goal_cancelled":
      return {
        title: `${platformName} goal cancelled`,
        message: `Your ${platformName} goal "${goal.title}" was cancelled at ${current} of ${target} ${unit}. Verified history remains preserved.`,
      };
    default:
      return {
        title: `${platformName} goal update`,
        message: `Goal "${goal.title}": ${current} of ${target} ${unit} (${remaining} remaining).`,
      };
  }
};

/**
 * Default delivery dispatcher: in-app ledger persists via MongoDB, plus optional
 * HTTP webhook delivery if NOTIFICATION_WEBHOOK_URL is configured.
 */
const defaultProvider = async (record, user) => {
  const webhookUrl = process.env.NOTIFICATION_WEBHOOK_URL;
  if (!webhookUrl) {
    return { delivered: true, channel: "in_app" };
  }

  const resp = await fetch(webhookUrl, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    signal: AbortSignal.timeout(5000),
    body: JSON.stringify({
      userId: String(record.userId),
      email: user?.email || null,
      eventType: record.eventType,
      title: record.title,
      message: record.message,
      idempotencyKey: record.idempotencyKey,
      progress: record.progressSnapshot,
    }),
  });

  if (!resp.ok) {
    throw new Error(`Notification webhook HTTP ${resp.status}`);
  }
  return { delivered: true, channel: "webhook" };
};

/**
 * Sends or suppresses a single goal notification idempotently.
 */
export const emitGoalNotification = async ({
  user,
  userId,
  goal,
  eventType,
  idempotencyKey,
  now = new Date(),
  provider = null,
}) => {
  if (!isNotificationStoreAvailable()) {
    return { skipped: true, reason: "store_unavailable" };
  }

  const targetUserId = toObjectId(user?._id || userId || goal.userId);
  const goalObjId = toObjectId(goal._id);
  const isReminder = REMINDER_EVENT_TYPES.has(eventType);

  // Deduplicate upfront by idempotencyKey
  const existing = await GoalNotification.findOne({ idempotencyKey }).lean();
  if (existing) {
    return { skipped: true, reason: "duplicate_idempotency_key", record: existing };
  }

  // Re-check reminder eligibility against live goal status
  if (isReminder) {
    if (goal.status !== "active" || goal.deletedAt) {
      return { skipped: true, reason: "goal_not_active" };
    }
    if (Number(goal.currentProgress || 0) >= Number(goal.targetValue || 0)) {
      return { skipped: true, reason: "target_already_met" };
    }

    // Avoid repeating identical reminders that offer zero new information
    const recentSameType = await GoalNotification.findOne({
      userId: targetUserId,
      goalId: goalObjId,
      eventType,
      deliveryStatus: "delivered",
    })
      .sort({ createdAt: -1 })
      .lean();

    if (
      recentSameType &&
      Number(recentSameType.progressSnapshot?.currentProgress) ===
        Number(goal.currentProgress || 0) &&
      now.getTime() - new Date(recentSameType.deliveredAt || recentSameType.createdAt).getTime() <
        24 * 60 * 60 * 1000
    ) {
      return { skipped: true, reason: "no_new_information" };
    }
  }

  const resolvedUser =
    user && typeof user.notifications === "boolean"
      ? user
      : await User.findById(targetUserId).select("_id email notifications").lean();

  const currentProgress = Number(goal.currentProgress || 0);
  const targetValue = Number(goal.targetValue || 0);
  const remainingTarget = Math.max(0, targetValue - currentProgress);
  const unit = goal.unit || getGoalMetric(goal.metric)?.unit || "";
  const { title, message } = buildGoalNotificationContent(eventType, goal);

  const isUnsubscribed = resolvedUser?.notifications === false;
  const channel = process.env.NOTIFICATION_WEBHOOK_URL ? "webhook" : "in_app";

  let record;
  try {
    record = await GoalNotification.create({
      userId: targetUserId,
      goalId: goalObjId,
      eventType,
      idempotencyKey,
      channel,
      title,
      message,
      progressSnapshot: {
        currentProgress,
        targetValue,
        remainingTarget,
        unit,
      },
      deliveryStatus: isUnsubscribed ? "suppressed" : "pending",
      suppressionReason: isUnsubscribed ? "user_unsubscribed" : null,
      attempts: 0,
      maxAttempts: 3,
      readAt: isUnsubscribed ? now : null,
    });
  } catch (err) {
    if (err?.code === 11000) {
      return { skipped: true, reason: "duplicate_idempotency_key" };
    }
    throw err;
  }

  if (isUnsubscribed) {
    return { sent: false, suppressed: true, reason: "user_unsubscribed", record };
  }

  return attemptDelivery(record, resolvedUser, { now, provider });
};

const attemptDelivery = async (record, user, { now = new Date(), provider = null } = {}) => {
  const dispatch = provider || defaultProvider;
  const nextAttempts = Number(record.attempts || 0) + 1;

  try {
    const res = await dispatch(record, user);
    const updated = await GoalNotification.findByIdAndUpdate(
      record._id,
      {
        $set: {
          deliveryStatus: "delivered",
          channel: res?.channel || record.channel || "in_app",
          attempts: nextAttempts,
          lastError: null,
          nextRetryAt: null,
          deliveredAt: now,
        },
      },
      { returnDocument: "after" }
    );
    return { sent: true, suppressed: false, record: updated || record };
  } catch (err) {
    const maxAttempts = Number(record.maxAttempts || 3);
    const retryAt = nextAttempts < maxAttempts ? computeRetryDate(nextAttempts, now) : null;
    const updated = await GoalNotification.findByIdAndUpdate(
      record._id,
      {
        $set: {
          deliveryStatus: "failed",
          attempts: nextAttempts,
          lastError: err.message || "Notification delivery failed",
          nextRetryAt: retryAt,
        },
      },
      { returnDocument: "after" }
    );
    return {
      sent: false,
      suppressed: false,
      failed: true,
      error: err.message,
      record: updated || record,
    };
  }
};

/**
 * Retries failed deliveries whose backoff window has elapsed.
 * Suppresses stale reminders if the goal was completed, cancelled, failed, or user unsubscribed.
 */
export const retryFailedNotifications = async ({ now = new Date(), provider = null } = {}) => {
  if (!isNotificationStoreAvailable()) {
    return { checked: 0, delivered: 0, suppressed: 0, failed: 0 };
  }

  const dueRetries = await GoalNotification.find({
    deliveryStatus: "failed",
    nextRetryAt: { $ne: null, $lte: now },
  }).lean();

  let delivered = 0;
  let suppressed = 0;
  let failed = 0;

  for (const rec of dueRetries) {
    if (Number(rec.attempts || 0) >= Number(rec.maxAttempts || 3)) {
      continue;
    }

    const [user, goal] = await Promise.all([
      User.findById(rec.userId).select("_id email notifications").lean(),
      UserGoal.findOne({ _id: rec.goalId, userId: rec.userId, deletedAt: null }).lean(),
    ]);

    const shouldSuppress =
      !user ||
      user.notifications === false ||
      !goal ||
      (REMINDER_EVENT_TYPES.has(rec.eventType) && goal.status !== "active");

    if (shouldSuppress) {
      await GoalNotification.findByIdAndUpdate(rec._id, {
        $set: {
          deliveryStatus: "suppressed",
          suppressionReason:
            user?.notifications === false ? "user_unsubscribed" : "goal_no_longer_active",
          nextRetryAt: null,
        },
      });
      suppressed++;
      continue;
    }

    const outcome = await attemptDelivery(rec, user, { now, provider });
    if (outcome.sent) delivered++;
    else failed++;
  }

  return {
    checked: dueRetries.length,
    delivered,
    suppressed,
    failed,
  };
};

/**
 * Evaluates approaching-deadline and behind-pace reminders for active goals
 * using each goal's IANA timezone calendar boundaries.
 */
export const evaluateGoalReminders = async ({ now = new Date(), provider = null } = {}) => {
  if (!isNotificationStoreAvailable()) {
    return { evaluated: 0, sent: 0, suppressed: 0, failed: 0 };
  }

  const activeGoals = await UserGoal.find({
    status: "active",
    deletedAt: null,
    deadline: { $gt: now },
  }).lean();

  if (!activeGoals.length) {
    return { evaluated: 0, sent: 0, suppressed: 0, failed: 0 };
  }

  const userIds = Array.from(new Set(activeGoals.map((g) => String(g.userId))));
  const users = await User.find({ _id: { $in: userIds } })
    .select("_id email notifications")
    .lean();
  const userById = new Map(users.map((u) => [String(u._id), u]));

  let sent = 0;
  let suppressed = 0;
  let failed = 0;

  for (const goal of activeGoals) {
    if (Number(goal.currentProgress || 0) >= Number(goal.targetValue || 0)) {
      continue;
    }

    const user = userById.get(String(goal.userId));
    if (!user) continue;

    const tz = goal.timezone || "UTC";
    const todayKey = toDateKeyInTimezone(now, tz);
    const startKey = toDateKeyInTimezone(goal.startDate, tz);
    const deadlineKey = toDateKeyInTimezone(goal.deadline, tz);

    const calendarDaysLeft = diffCalendarDateKeys(todayKey, deadlineKey);
    const totalCalendarDays = Math.max(1, diffCalendarDateKeys(startKey, deadlineKey));
    const elapsedCalendarDays = Math.max(0, diffCalendarDateKeys(startKey, todayKey));

    // 1. Approaching deadline reminder in the user's timezone (<= 3 local days remaining)
    if (calendarDaysLeft >= 0 && calendarDaysLeft <= 3) {
      const bucket = calendarDaysLeft <= 1 ? "final_day" : "3d_window";
      const res = await emitGoalNotification({
        user,
        goal,
        eventType: "goal_deadline_approaching",
        idempotencyKey: `goal_deadline_approaching:${goal._id}:${bucket}`,
        now,
        provider,
      });
      if (res.sent) sent++;
      else if (res.suppressed) suppressed++;
      else if (res.failed) failed++;
      continue;
    }

    // 2. Pace reminder for linear metrics when significantly behind (>= 40% elapsed, >25% behind)
    const metricDef = getGoalMetric(goal.metric);
    if (
      metricDef &&
      metricDef.calculationMode !== "stats_threshold" &&
      totalCalendarDays >= 4
    ) {
      const elapsedFraction = elapsedCalendarDays / totalCalendarDays;
      const progressFraction =
        Number(goal.currentProgress || 0) / Math.max(1, Number(goal.targetValue || 1));

      if (elapsedFraction >= 0.4 && progressFraction < elapsedFraction - 0.25) {
        const weekBucket = Math.floor(elapsedCalendarDays / 7);
        const res = await emitGoalNotification({
          user,
          goal,
          eventType: "goal_behind_pace",
          idempotencyKey: `goal_behind_pace:${goal._id}:w${weekBucket}`,
          now,
          provider,
        });
        if (res.sent) sent++;
        else if (res.suppressed) suppressed++;
        else if (res.failed) failed++;
      }
    }
  }

  return {
    evaluated: activeGoals.length,
    sent,
    suppressed,
    failed,
  };
};

// ─── User Notification Feed & Read State ──────────────────────────────────────

export const listUserNotifications = async (userId, { limit = 20 } = {}) => {
  const userObjId = toObjectId(userId);
  const cappedLimit = Math.min(50, Math.max(1, Number(limit) || 20));

  const [notifications, unreadCount] = await Promise.all([
    GoalNotification.find({
      userId: userObjId,
      deliveryStatus: "delivered",
    })
      .sort({ createdAt: -1 })
      .limit(cappedLimit)
      .lean(),
    GoalNotification.countDocuments({
      userId: userObjId,
      deliveryStatus: "delivered",
      readAt: null,
    }),
  ]);

  return { notifications, unreadCount };
};

export const markNotificationRead = async (userId, notificationId) => {
  if (!Types.ObjectId.isValid(notificationId)) {
    const err = new Error("Invalid notificationId format.");
    err.statusCode = 400;
    throw err;
  }

  const updated = await GoalNotification.findOneAndUpdate(
    {
      _id: new Types.ObjectId(notificationId),
      userId: toObjectId(userId),
      deliveryStatus: "delivered",
    },
    { $set: { readAt: new Date() } },
    { returnDocument: "after" }
  ).lean();

  if (!updated) {
    const err = new Error("Notification not found.");
    err.statusCode = 404;
    throw err;
  }

  return updated;
};

export const markAllNotificationsRead = async (userId) => {
  const result = await GoalNotification.updateMany(
    {
      userId: toObjectId(userId),
      deliveryStatus: "delivered",
      readAt: null,
    },
    { $set: { readAt: new Date() } }
  );
  return { modifiedCount: result.modifiedCount || 0 };
};
