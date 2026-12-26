import { describe, it, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import mongoose, { Types } from "mongoose";

import User from "../models/User.js";
import UserGoal from "../models/UserGoal.js";
import GoalEvent from "../models/GoalEvent.js";
import GoalProgress from "../models/GoalProgress.js";
import GoalNotification from "../models/GoalNotification.js";
import { parseGoalDateBoundary } from "../utils/goalTimezone.js";
import {
  buildGoalNotificationContent,
  emitGoalNotification,
  evaluateGoalReminders,
  listUserNotifications,
  retryFailedNotifications,
} from "../services/goalNotificationService.js";
import { cancelGoalForUser } from "../services/goalService.js";
import { runGoalDeadlineEvaluation } from "../jobs/goalDeadlineJob.js";

const clone = (val) => {
  if (val === null || typeof val !== "object") return val;
  if (val instanceof Types.ObjectId) return new Types.ObjectId(val.toString());
  if (val instanceof Date) return new Date(val.getTime());
  if (Array.isArray(val)) return val.map(clone);
  const out = {};
  for (const [k, v] of Object.entries(val)) out[k] = clone(v);
  return out;
};

const matches = (doc, filter = {}) =>
  Object.entries(filter).every(([key, cond]) => {
    const val = doc[key];
    if (cond === null) return val === null || val === undefined;
    if (cond && typeof cond === "object" && !(cond instanceof Types.ObjectId) && !(cond instanceof Date)) {
      if ("$ne" in cond) {
        if (cond.$ne === null && (val === null || val === undefined)) return false;
        if (cond.$ne !== null && String(val) === String(cond.$ne)) return false;
      }
      if ("$in" in cond && !cond.$in.map(String).includes(String(val))) return false;
      if ("$lt" in cond && !(new Date(val).getTime() < new Date(cond.$lt).getTime())) return false;
      if ("$lte" in cond && !(new Date(val).getTime() <= new Date(cond.$lte).getTime())) return false;
      if ("$gt" in cond && !(new Date(val).getTime() > new Date(cond.$gt).getTime())) return false;
      return true;
    }
    return String(val) === String(cond);
  });

const chain = (resolver) => {
  const c = {
    select() { return c; },
    session() { return c; },
    sort(spec) { c._sort = spec; return c; },
    limit(n) { c._limit = n; return c; },
    lean() { c._lean = true; return c; },
    then(resolve, reject) {
      try {
        let out = resolver(c);
        if (Array.isArray(out) && c._sort?.createdAt) {
          out = [...out].sort(
            (a, b) => (new Date(a.createdAt) - new Date(b.createdAt)) * c._sort.createdAt
          );
        }
        if (Array.isArray(out) && c._limit) out = out.slice(0, c._limit);
        return Promise.resolve(out).then(resolve, reject);
      } catch (err) {
        return Promise.reject(err).then(resolve, reject);
      }
    },
  };
  return c;
};

describe("Custom Goal Notifications & Reminders", () => {
  let usersStore;
  let goalsStore;
  let notificationsStore;
  let originals;

  const seedUser = (overrides = {}) => {
    const id = new Types.ObjectId();
    const doc = {
      _id: id,
      githubId: `gh-${id}`,
      githubUsername: "tanmay-gh",
      email: "tanmay@example.com",
      notifications: true,
      lastSynced: new Date("2027-01-05T00:00:00.000Z"),
      syncStatus: "done",
      ...overrides,
    };
    usersStore.set(String(id), doc);
    return doc;
  };

  const seedGoal = (overrides = {}) => {
    const goalId = new Types.ObjectId();
    const tz = overrides.timezone || "UTC";
    const startDate =
      overrides.startDate instanceof Date
        ? overrides.startDate
        : parseGoalDateBoundary(overrides.startDate || "2026-12-01", tz, "start");
    const deadline =
      overrides.deadline instanceof Date
        ? overrides.deadline
        : parseGoalDateBoundary(overrides.deadline || "2026-12-31", tz, "end");

    const doc = {
      _id: goalId,
      userId: overrides.userId,
      title: overrides.title || "Solve 30 LeetCode problems",
      platform: overrides.platform || "leetcode",
      metric: overrides.metric || "leetcode_unique_solved_delta",
      unit: overrides.unit || "problems",
      targetValue: overrides.targetValue ?? 30,
      currentProgress: overrides.currentProgress ?? 18,
      startDate,
      deadline,
      timezone: tz,
      status: overrides.status || "active",
      completedAt: overrides.completedAt ?? null,
      deletedAt: null,
      createdAt: new Date(),
      updatedAt: new Date(),
    };
    goalsStore.set(String(goalId), doc);
    return doc;
  };

  const wrapGoal = (raw) => {
    const doc = new UserGoal(raw);
    doc.isNew = false;
    doc.save = async () => {
      goalsStore.set(String(doc._id), clone(doc.toObject()));
      return doc;
    };
    return doc;
  };

  beforeEach(() => {
    usersStore = new Map();
    goalsStore = new Map();
    notificationsStore = new Map();

    originals = {
      startSession: mongoose.startSession,
      userFindById: User.findById,
      userFind: User.find,
      goalFind: UserGoal.find,
      goalFindOne: UserGoal.findOne,
      goalUpdateMany: UserGoal.updateMany,
      eventFind: GoalEvent.find,
      progressFindOneAndUpdate: GoalProgress.findOneAndUpdate,
      notifCreate: GoalNotification.create,
      notifFindOne: GoalNotification.findOne,
      notifFind: GoalNotification.find,
      notifFindByIdAndUpdate: GoalNotification.findByIdAndUpdate,
      notifCountDocuments: GoalNotification.countDocuments,
    };

    mongoose.startSession = async () => ({
      async withTransaction(fn) { return fn(null); },
      async endSession() {},
    });

    User.findById = (id) => chain(() => clone(usersStore.get(String(id)) || null));
    User.find = (filter) =>
      chain(() => clone(Array.from(usersStore.values()).filter((u) => matches(u, filter))));

    UserGoal.find = (filter) =>
      chain((c) => {
        const list = Array.from(goalsStore.values()).filter((g) => matches(g, filter));
        return c._lean ? clone(list) : list.map(wrapGoal);
      });

    UserGoal.findOne = (filter) =>
      chain((c) => {
        const found = Array.from(goalsStore.values()).find((g) => matches(g, filter));
        if (!found) return null;
        return c._lean ? clone(found) : wrapGoal(found);
      });

    UserGoal.updateMany = async (filter, update) => {
      let modifiedCount = 0;
      for (const [id, g] of goalsStore.entries()) {
        if (matches(g, filter)) {
          goalsStore.set(id, { ...g, ...(update.$set || {}) });
          modifiedCount++;
        }
      }
      return { modifiedCount };
    };

    GoalEvent.find = () => chain(() => []);
    GoalProgress.findOneAndUpdate = async () => ({});

    GoalNotification.create = async (payload) => {
      for (const existing of notificationsStore.values()) {
        if (existing.idempotencyKey === payload.idempotencyKey) {
          const dupErr = new Error("Duplicate idempotencyKey");
          dupErr.code = 11000;
          throw dupErr;
        }
      }
      const doc = new GoalNotification(payload);
      await doc.validate();
      const now = new Date();
      const obj = { ...doc.toObject(), createdAt: now, updatedAt: now };
      notificationsStore.set(String(obj._id), clone(obj));
      return obj;
    };

    GoalNotification.findOne = (filter) =>
      chain(() =>
        clone(Array.from(notificationsStore.values()).find((n) => matches(n, filter)) || null)
      );

    GoalNotification.find = (filter) =>
      chain(() =>
        clone(Array.from(notificationsStore.values()).filter((n) => matches(n, filter)))
      );

    GoalNotification.findByIdAndUpdate = async (id, update) => {
      const cur = notificationsStore.get(String(id));
      if (!cur) return null;
      const updated = { ...cur, ...(update.$set || {}), updatedAt: new Date() };
      notificationsStore.set(String(id), clone(updated));
      return clone(updated);
    };

    GoalNotification.countDocuments = (filter) =>
      chain(() =>
        Array.from(notificationsStore.values()).filter((n) => matches(n, filter)).length
      );
  });

  afterEach(() => {
    mongoose.startSession = originals.startSession;
    User.findById = originals.userFindById;
    User.find = originals.userFind;
    UserGoal.find = originals.goalFind;
    UserGoal.findOne = originals.goalFindOne;
    UserGoal.updateMany = originals.goalUpdateMany;
    GoalEvent.find = originals.eventFind;
    GoalProgress.findOneAndUpdate = originals.progressFindOneAndUpdate;
    GoalNotification.create = originals.notifCreate;
    GoalNotification.findOne = originals.notifFindOne;
    GoalNotification.find = originals.notifFind;
    GoalNotification.findByIdAndUpdate = originals.notifFindByIdAndUpdate;
    GoalNotification.countDocuments = originals.notifCountDocuments;
  });

  it("formats accurate progress message content from backend state and prevents duplicate reminders", async () => {
    const user = seedUser();
    const goal = seedGoal({
      userId: user._id,
      currentProgress: 18,
      targetValue: 30,
      startDate: "2026-12-01",
      deadline: "2026-12-31",
      timezone: "UTC",
    });

    const content = buildGoalNotificationContent("goal_deadline_approaching", goal);
    assert.match(content.message, /18 of 30 problems/);
    assert.match(content.message, /12 remaining/);

    let providerCalls = 0;
    const provider = async () => {
      providerCalls++;
      return { delivered: true, channel: "in_app" };
    };

    // Dec 29 (2 days left -> triggers 3d_window once)
    const nowDec29 = new Date("2026-12-29T10:00:00.000Z");
    const first = await evaluateGoalReminders({ now: nowDec29, provider });
    assert.equal(first.sent, 1);
    assert.equal(providerCalls, 1);

    // Repeating reminder run inside same window produces zero duplicates
    const second = await evaluateGoalReminders({ now: new Date("2026-12-29T14:00:00.000Z"), provider });
    assert.equal(second.sent, 0);
    assert.equal(providerCalls, 1);

    // Dec 31 (final_day) with STILL unchanged progress (18) < 24h after prior alert is suppressed (no_new_information)
    // Once progress increases (e.g. 22) or >24h later with new info on final_day, sends once
    goalsStore.get(String(goal._id)).currentProgress = 22;
    const finalDay = await evaluateGoalReminders({
      now: new Date("2026-12-31T10:00:00.000Z"),
      provider,
    });
    assert.equal(finalDay.sent, 1);
    assert.equal(providerCalls, 2);
  });

  it("schedules deadline reminders in the user's IANA timezone (Asia/Kolkata vs America/New_York)", async () => {
    const userIst = seedUser();
    const istGoal = seedGoal({
      userId: userIst._id,
      title: "IST Goal",
      startDate: "2026-12-01",
      deadline: "2026-12-31",
      timezone: "Asia/Kolkata",
      currentProgress: 25,
      targetValue: 30,
    });

    const userNy = seedUser();
    const nyGoal = seedGoal({
      userId: userNy._id,
      title: "NY Goal",
      startDate: "2026-12-01",
      deadline: "2026-12-31",
      timezone: "America/New_York",
      currentProgress: 25,
      targetValue: 30,
    });

    // 2026-12-27T19:00:00Z = Dec 28 00:30 IST (3 days left -> inside 3d window)
    //                        = Dec 27 14:00 EST (4 days left -> NOT inside 3d window yet!)
    const instant = new Date("2026-12-27T19:00:00.000Z");
    const delivered = [];
    const provider = async (rec) => {
      delivered.push({ goalId: String(rec.goalId), eventType: rec.eventType });
      return { delivered: true };
    };

    const res = await evaluateGoalReminders({ now: instant, provider });
    assert.equal(res.sent, 1);
    assert.deepEqual(delivered, [
      { goalId: String(istGoal._id), eventType: "goal_deadline_approaching" },
    ]);
    assert.equal(delivered.some((d) => d.goalId === String(nyGoal._id)), false);
  });

  it("suppresses reminders for completed and cancelled goals, and emits cancellation/failure events", async () => {
    const user = seedUser();
    const completedGoal = seedGoal({
      userId: user._id,
      status: "completed",
      currentProgress: 30,
      targetValue: 30,
      completedAt: new Date("2026-12-28T00:00:00.000Z"),
      startDate: "2026-12-01",
      deadline: "2026-12-31",
    });

    const activeGoalToCancel = seedGoal({
      userId: user._id,
      status: "active",
      currentProgress: 9,
      targetValue: 30,
      startDate: "2026-12-01",
      deadline: "2026-12-31",
    });

    // Cancelling emits goal_cancelled once
    await cancelGoalForUser(user, activeGoalToCancel._id);
    const notifs = Array.from(notificationsStore.values());
    assert.equal(notifs.some((n) => n.eventType === "goal_cancelled" && String(n.goalId) === String(activeGoalToCancel._id)), true);

    // Reminder evaluation must send ZERO reminders to completed or cancelled goals
    let calls = 0;
    const reminderRes = await evaluateGoalReminders({
      now: new Date("2026-12-30T10:00:00.000Z"),
      provider: async () => {
        calls++;
        return { delivered: true };
      },
    });
    assert.equal(reminderRes.sent, 0);
    assert.equal(calls, 0);

    // Direct attempt to emit reminder against completed/cancelled goal is suppressed cleanly
    const directCompleted = await emitGoalNotification({
      user,
      goal: completedGoal,
      eventType: "goal_deadline_approaching",
      idempotencyKey: `goal_deadline_approaching:${completedGoal._id}:3d_window`,
    });
    assert.equal(directCompleted.skipped, true);
    assert.equal(directCompleted.reason, "goal_not_active");
  });

  it("handles provider failures with exponential backoff retries and suppresses stale retries if goal completes/cancels", async () => {
    const user = seedUser();
    const goal = seedGoal({
      userId: user._id,
      status: "active",
      currentProgress: 12,
      targetValue: 30,
      startDate: "2026-12-01",
      deadline: "2026-12-31",
    });

    const t0 = new Date("2026-12-29T10:00:00.000Z");

    // 1. Simulated provider failure records failed attempt + nextRetryAt (+5 min)
    const failOutcome = await emitGoalNotification({
      user,
      goal,
      eventType: "goal_deadline_approaching",
      idempotencyKey: `goal_deadline_approaching:${goal._id}:3d_window`,
      now: t0,
      provider: async () => {
        throw new Error("SMTP / Webhook timeout");
      },
    });

    assert.equal(failOutcome.failed, true);
    assert.equal(failOutcome.record.deliveryStatus, "failed");
    assert.equal(failOutcome.record.attempts, 1);
    assert.match(failOutcome.record.lastError, /timeout/i);
    assert.ok(new Date(failOutcome.record.nextRetryAt).getTime() >= t0.getTime() + 5 * 60 * 1000);

    // Too early (2 mins later) -> retry skipped
    const earlyRetry = await retryFailedNotifications({
      now: new Date(t0.getTime() + 2 * 60 * 1000),
      provider: async () => ({ delivered: true }),
    });
    assert.equal(earlyRetry.checked, 0);

    // After backoff (6 mins later) -> retry succeeds
    const okRetry = await retryFailedNotifications({
      now: new Date(t0.getTime() + 6 * 60 * 1000),
      provider: async () => ({ delivered: true, channel: "in_app" }),
    });
    assert.equal(okRetry.delivered, 1);
    const saved = notificationsStore.get(String(failOutcome.record._id));
    assert.equal(saved.deliveryStatus, "delivered");
    assert.equal(saved.attempts, 2);
    assert.equal(saved.lastError, null);

    // Edge case: failed reminder where goal was subsequently cancelled suppresses on retry
    const goal2 = seedGoal({
      userId: user._id,
      status: "active",
      currentProgress: 2,
      targetValue: 10,
      startDate: "2026-12-01",
      deadline: "2026-12-31",
    });
    const failOutcome2 = await emitGoalNotification({
      user,
      goal: goal2,
      eventType: "goal_deadline_approaching",
      idempotencyKey: `goal_deadline_approaching:${goal2._id}:3d_window`,
      now: t0,
      provider: async () => {
        throw new Error("Temporary outage");
      },
    });
    goalsStore.get(String(goal2._id)).status = "cancelled";
    const suppressedRetry = await retryFailedNotifications({
      now: new Date(t0.getTime() + 6 * 60 * 1000),
      provider: async () => ({ delivered: true }),
    });
    assert.equal(suppressedRetry.suppressed, 1);
    assert.equal(
      notificationsStore.get(String(failOutcome2.record._id)).suppressionReason,
      "goal_no_longer_active"
    );
  });

  it("respects user unsubscribe preference (notifications: false) and emits goal_failed on deadline miss", async () => {
    const unsubscribedUser = seedUser({ notifications: false });
    const goalA = seedGoal({
      userId: unsubscribedUser._id,
      startDate: "2026-12-01",
      deadline: "2026-12-31",
      currentProgress: 5,
      targetValue: 30,
    });

    let providerCalled = false;
    const res = await evaluateGoalReminders({
      now: new Date("2026-12-30T10:00:00.000Z"),
      provider: async () => {
        providerCalled = true;
        return { delivered: true };
      },
    });
    assert.equal(providerCalled, false);
    assert.equal(res.suppressed, 1);

    // Subscribed user missing deadline via deadline job receives goal_failed once
    const subscribedUser = seedUser({
      notifications: true,
      lastSynced: new Date("2027-01-02T00:00:00.000Z"),
    });
    const missedGoal = seedGoal({
      userId: subscribedUser._id,
      startDate: "2026-12-01",
      deadline: "2026-12-31",
      currentProgress: 5,
      targetValue: 30,
    });

    await runGoalDeadlineEvaluation({ now: new Date("2027-01-01T02:00:00.000Z") });
    assert.equal(goalsStore.get(String(missedGoal._id)).status, "failed");

    const feedSubscribed = await listUserNotifications(subscribedUser._id);
    const feedUnsubscribed = await listUserNotifications(unsubscribedUser._id);
    assert.equal(feedSubscribed.notifications.some((n) => n.eventType === "goal_failed"), true);
    assert.equal(feedUnsubscribed.notifications.length, 0);
    assert.ok(goalA);
  });
});
