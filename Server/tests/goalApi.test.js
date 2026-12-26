process.env.JWT_SECRET = process.env.JWT_SECRET || "test-jwt-secret-goals";

import { describe, it, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import express from "express";
import cookieParser from "cookie-parser";
import jwt from "jsonwebtoken";
import mongoose, { Types } from "mongoose";

import User from "../models/User.js";
import UserGoal from "../models/UserGoal.js";
import GoalEvent from "../models/GoalEvent.js";
import GoalProgress from "../models/GoalProgress.js";
import Activity from "../models/Activity.js";
import CodeforcesProfile from "../models/CodeforcesProfile.js";
import GoalNotification from "../models/GoalNotification.js";
import goalRoutes from "../routes/goalRoutes.js";
import { errorHandler, notFound } from "../middleware/errorHandler.js";

// ─── In-memory stores & Mongoose query shims ──────────────────────────────────

const usersStore = new Map();
const goalsStore = new Map();
const eventsStore = new Map();
const progressStore = new Map();
const activityStore = new Map();
const cfProfileStore = new Map();
const notificationsStore = new Map();

const clone = (val) => {
  if (val === null || typeof val !== "object") return val;
  if (val instanceof Types.ObjectId) return new Types.ObjectId(val.toString());
  if (val instanceof Date) return new Date(val.getTime());
  if (Array.isArray(val)) return val.map(clone);
  const out = {};
  for (const [k, v] of Object.entries(val)) out[k] = clone(v);
  return out;
};

const matchesFilter = (doc, filter = {}) => {
  return Object.entries(filter).every(([key, cond]) => {
    const val = doc[key];
    if (cond === null) return val === null || val === undefined;
    if (cond && typeof cond === "object" && !(cond instanceof Types.ObjectId) && !(cond instanceof Date)) {
      if ("$ne" in cond && String(val) === String(cond.$ne)) return false;
      if ("$in" in cond && !cond.$in.map(String).includes(String(val))) return false;
      if ("$lt" in cond && !(new Date(val).getTime() < new Date(cond.$lt).getTime())) return false;
      if ("$lte" in cond && !(val <= cond.$lte)) return false;
      if ("$gte" in cond && !(val >= cond.$gte)) return false;
      if ("$gt" in cond && !(Number(val || 0) > cond.$gt)) return false;
      return true;
    }
    return String(val) === String(cond);
  });
};

const wrapGoalDoc = (raw) => {
  const doc = new UserGoal(raw);
  doc.isNew = false;
  doc.createdAt = raw.createdAt || new Date();
  doc.updatedAt = raw.updatedAt || new Date();
  doc.save = async () => {
    await doc.validate();
    doc.updatedAt = new Date();
    goalsStore.set(String(doc._id), clone(doc.toObject()));
    return doc;
  };
  return doc;
};

const chainable = (resolver) => {
  const c = {
    select() { return c; },
    session() { return c; },
    sort(spec) { c._sort = spec; return c; },
    limit(n) { c._limit = n; return c; },
    lean() { c._lean = true; return c; },
    then(resolve, reject) {
      try {
        let out = resolver(c);
        if (Array.isArray(out) && c._sort) {
          if (c._sort.createdAt) {
            out = [...out].sort(
              (a, b) => (new Date(a.createdAt) - new Date(b.createdAt)) * c._sort.createdAt
            );
          } else if (c._sort.date) {
            out = [...out].sort((a, b) => (a.date > b.date ? c._sort.date : a.date < b.date ? -c._sort.date : 0));
          } else if (c._sort.eventDate) {
            out = [...out].sort((a, b) => (a.eventDate > b.eventDate ? c._sort.eventDate : a.eventDate < b.eventDate ? -c._sort.eventDate : 0));
          }
        }
        if (Array.isArray(out) && c._limit) {
          out = out.slice(0, c._limit);
        }
        return Promise.resolve(out).then(resolve, reject);
      } catch (err) {
        return Promise.reject(err).then(resolve, reject);
      }
    },
  };
  return c;
};

// ─── Wire ephemeral HTTP app with real verifyToken + goalRoutes + errorHandler

const app = express();
app.use(express.json());
app.use(cookieParser());
app.use("/api/goals", goalRoutes);
app.use(notFound);
app.use(errorHandler);

let server;
let baseUrl;

const makeCookieFor = (userId) => {
  const token = jwt.sign({ id: String(userId) }, process.env.JWT_SECRET, { expiresIn: "1d" });
  return `dashx_token=${token}`;
};

const requestJson = async (method, path, { cookie = null, body = undefined } = {}) => {
  const res = await fetch(`${baseUrl}${path}`, {
    method,
    headers: {
      ...(body !== undefined && { "Content-Type": "application/json" }),
      ...(cookie && { Cookie: cookie }),
    },
    ...(body !== undefined && { body: JSON.stringify(body) }),
  });
  const data = await res.json();
  return { status: res.status, data };
};

describe("Custom Goals Backend APIs (/api/goals)", () => {
  const userAId = new Types.ObjectId();
  const userBId = new Types.ObjectId();
  let cookieA;
  let cookieB;
  let originals;

  before(async () => {
    originals = {
      startSession: mongoose.startSession,
      userFindById: User.findById,
      goalCreate: UserGoal.create,
      goalFind: UserGoal.find,
      goalFindOne: UserGoal.findOne,
      goalUpdateMany: UserGoal.updateMany,
      eventCount: GoalEvent.countDocuments,
      eventFind: GoalEvent.find,
      eventBulkWrite: GoalEvent.bulkWrite,
      progressFind: GoalProgress.find,
      progressFindOneAndUpdate: GoalProgress.findOneAndUpdate,
      activityFind: Activity.find,
      cfProfileFindOne: CodeforcesProfile.findOne,
      notifFind: GoalNotification.find,
      notifCountDocuments: GoalNotification.countDocuments,
      notifFindOneAndUpdate: GoalNotification.findOneAndUpdate,
      notifUpdateMany: GoalNotification.updateMany,
    };

    mongoose.startSession = async () => ({
      async withTransaction(fn) { return fn(null); },
      async endSession() {},
    });

    User.findById = (id) =>
      chainable(() => clone(usersStore.get(String(id)) || null));

    UserGoal.create = async (payload) => {
      const doc = new UserGoal(payload);
      await doc.validate();
      const now = new Date();
      const obj = { ...doc.toObject(), createdAt: now, updatedAt: now };
      goalsStore.set(String(obj._id), clone(obj));
      return wrapGoalDoc(obj);
    };

    UserGoal.find = (filter) =>
      chainable((c) => {
        const list = Array.from(goalsStore.values()).filter((g) => matchesFilter(g, filter));
        return c._lean ? clone(list) : list.map(wrapGoalDoc);
      });

    UserGoal.findOne = (filter) =>
      chainable((c) => {
        const found = Array.from(goalsStore.values()).find((g) => matchesFilter(g, filter));
        if (!found) return null;
        return c._lean ? clone(found) : wrapGoalDoc(found);
      });

    UserGoal.updateMany = async (filter, update) => {
      let modifiedCount = 0;
      for (const [id, g] of goalsStore.entries()) {
        if (matchesFilter(g, filter)) {
          goalsStore.set(id, { ...g, ...update.$set, updatedAt: new Date() });
          modifiedCount++;
        }
      }
      return { modifiedCount };
    };

    GoalEvent.countDocuments = (filter) =>
      chainable(() =>
        Array.from(eventsStore.values()).filter((e) => matchesFilter(e, filter)).length
      );

    GoalEvent.find = (filter) =>
      chainable(() =>
        clone(Array.from(eventsStore.values()).filter((e) => matchesFilter(e, filter)))
      );

    GoalEvent.bulkWrite = async (ops) => {
      let upsertedCount = 0;
      for (const { updateOne } of ops) {
        const key = `${updateOne.filter.goalId}:${updateOne.filter.sourceEventId}`;
        if (!eventsStore.has(key)) {
          eventsStore.set(key, { ...updateOne.update.$setOnInsert, createdAt: new Date() });
          upsertedCount++;
        }
      }
      return { upsertedCount };
    };

    GoalProgress.find = (filter) =>
      chainable(() =>
        clone(Array.from(progressStore.values()).filter((p) => matchesFilter(p, filter)))
      );

    GoalProgress.findOneAndUpdate = async (filter, update) => {
      const key = `${filter.goalId}:${filter.date}`;
      const doc = {
        goalId: filter.goalId,
        date: filter.date,
        ...update.$set,
        createdAt: new Date(),
      };
      progressStore.set(key, clone(doc));
      return doc;
    };

    Activity.find = (filter) =>
      chainable(() =>
        clone(Array.from(activityStore.values()).filter((a) => matchesFilter(a, filter)))
      );

    CodeforcesProfile.findOne = () => chainable(() => null);

    GoalNotification.find = (filter) =>
      chainable(() =>
        clone(Array.from(notificationsStore.values()).filter((n) => matchesFilter(n, filter)))
      );

    GoalNotification.countDocuments = (filter) =>
      chainable(() =>
        Array.from(notificationsStore.values()).filter((n) => matchesFilter(n, filter)).length
      );

    GoalNotification.findOneAndUpdate = (filter, update) =>
      chainable(() => {
        for (const [id, n] of notificationsStore.entries()) {
          if (matchesFilter(n, filter)) {
            const updated = { ...n, ...update.$set };
            notificationsStore.set(id, clone(updated));
            return clone(updated);
          }
        }
        return null;
      });

    GoalNotification.updateMany = async (filter, update) => {
      let modifiedCount = 0;
      for (const [id, n] of notificationsStore.entries()) {
        if (matchesFilter(n, filter)) {
          notificationsStore.set(id, { ...n, ...update.$set });
          modifiedCount++;
        }
      }
      return { modifiedCount };
    };

    cookieA = makeCookieFor(userAId);
    cookieB = makeCookieFor(userBId);

    await new Promise((resolve) => {
      server = http.createServer(app);
      server.listen(0, "127.0.0.1", () => {
        const { port } = server.address();
        baseUrl = `http://127.0.0.1:${port}`;
        resolve();
      });
    });
  });

  after(async () => {
    Object.assign(mongoose, { startSession: originals.startSession });
    User.findById = originals.userFindById;
    UserGoal.create = originals.goalCreate;
    UserGoal.find = originals.goalFind;
    UserGoal.findOne = originals.goalFindOne;
    UserGoal.updateMany = originals.goalUpdateMany;
    GoalEvent.countDocuments = originals.eventCount;
    GoalEvent.find = originals.eventFind;
    GoalEvent.bulkWrite = originals.eventBulkWrite;
    GoalProgress.find = originals.progressFind;
    GoalProgress.findOneAndUpdate = originals.progressFindOneAndUpdate;
    Activity.find = originals.activityFind;
    CodeforcesProfile.findOne = originals.cfProfileFindOne;
    GoalNotification.find = originals.notifFind;
    GoalNotification.countDocuments = originals.notifCountDocuments;
    GoalNotification.findOneAndUpdate = originals.notifFindOneAndUpdate;
    GoalNotification.updateMany = originals.notifUpdateMany;
    await new Promise((resolve) => server.close(resolve));
  });

  beforeEach(() => {
    usersStore.clear();
    goalsStore.clear();
    eventsStore.clear();
    progressStore.clear();
    activityStore.clear();
    cfProfileStore.clear();
    notificationsStore.clear();

    usersStore.set(String(userAId), {
      _id: userAId,
      githubUsername: "tanmay-gh",
      leetcodeUsername: "tanmay-lc",
      codeforcesHandle: null, // deliberately disconnected for User A
      tryhackmeUsername: "tanmay-thm",
      tryhackmeUserId: "tanmay-thm",
      lastSynced: new Date(),
      syncStatus: "done",
      platformStats: {
        github: { publicRepos: 12 },
        leetcode: { totalSolved: 150, easy: 60, medium: 70, hard: 20, rating: 1550 },
        codeforces: { rating: null, uniqueSolved: 0 },
      },
    });

    usersStore.set(String(userBId), {
      _id: userBId,
      githubUsername: "other-user",
      leetcodeUsername: null,
      codeforcesHandle: "other_cf",
      platformStats: {
        github: { publicRepos: 2 },
        leetcode: { totalSolved: 0 },
        codeforces: { rating: 1200, uniqueSolved: 40 },
      },
    });
  });

  it("rejects unauthenticated requests with 401", async () => {
    const res1 = await requestJson("GET", "/api/goals/available-metrics");
    const res2 = await requestJson("GET", "/api/goals");
    const res3 = await requestJson("POST", "/api/goals", {
      body: { title: "Test", platform: "github", metric: "github_active_days" },
    });

    assert.equal(res1.status, 401);
    assert.equal(res2.status, 401);
    assert.equal(res3.status, 401);
  });

  it("returns available metrics filtered by connected platforms and hides unsupported metrics", async () => {
    const resA = await requestJson("GET", "/api/goals/available-metrics", { cookie: cookieA });
    assert.equal(resA.status, 200);
    assert.equal(resA.data.success, true);

    const platformsA = new Set(resA.data.metrics.map((m) => m.platform));
    assert.equal(platformsA.has("github"), true);
    assert.equal(platformsA.has("leetcode"), true);
    assert.equal(platformsA.has("codeforces"), false); // not connected for userA
    assert.equal(platformsA.has("tryhackme"), false); // unsupported even though connected

    const sample = resA.data.metrics[0];
    assert.ok(sample.metricKey && sample.displayName && sample.unit && sample.suggestedRange);

    const resB = await requestJson("GET", "/api/goals/available-metrics", { cookie: cookieB });
    const platformsB = new Set(resB.data.metrics.map((m) => m.platform));
    assert.equal(platformsB.has("github"), true);
    assert.equal(platformsB.has("leetcode"), false);
    assert.equal(platformsB.has("codeforces"), true);
  });

  it("creates valid goals, ignores spoofed userId, hydrates Activity, and blocks duplicates", async () => {
    const todayUtc = new Date().toISOString().split("T")[0];
    activityStore.set(`${userAId}:${todayUtc}`, {
      userId: userAId,
      date: todayUtc,
      githubCount: 4,
      leetcodeCount: 0,
    });

    const futureEnd = new Date(Date.now() + 30 * 86400000).toISOString().split("T")[0];

    const res = await requestJson("POST", "/api/goals", {
      cookie: cookieA,
      body: {
        userId: String(userBId), // spoof attempt must be ignored
        title: "Solve 30 LeetCode problems",
        platform: "leetcode",
        metric: "leetcode_unique_solved_delta",
        targetValue: 30,
        startDate: todayUtc,
        deadline: futureEnd,
        timezone: "Asia/Kolkata",
      },
    });

    assert.equal(res.status, 201);
    assert.equal(String(res.data.goal.userId), String(userAId));
    assert.equal(res.data.goal.baselineValue, 150);
    assert.equal(res.data.goal.remainingTarget, 30);

    // Duplicate active goal for same metric is rejected with 409
    const dup = await requestJson("POST", "/api/goals", {
      cookie: cookieA,
      body: {
        title: "Another LeetCode solve goal",
        platform: "leetcode",
        metric: "leetcode_unique_solved_delta",
        targetValue: 10,
        startDate: todayUtc,
        deadline: futureEnd,
        timezone: "UTC",
      },
    });
    assert.equal(dup.status, 409);

    // GitHub active days goal immediately hydrates existing synced Activity day
    const ghRes = await requestJson("POST", "/api/goals", {
      cookie: cookieA,
      body: {
        title: "Be active 20 days on GitHub",
        platform: "github",
        metric: "github_active_days",
        targetValue: 20,
        startDate: todayUtc,
        deadline: futureEnd,
        timezone: "UTC",
      },
    });
    assert.equal(ghRes.status, 201);
    assert.equal(ghRes.data.goal.currentProgress, 1);
    assert.equal(ghRes.data.goal.remainingTarget, 19);
  });

  it("rejects disconnected platform, unsupported metrics, mismatched platform, and invalid deadlines", async () => {
    const todayUtc = new Date().toISOString().split("T")[0];
    const futureEnd = new Date(Date.now() + 20 * 86400000).toISOString().split("T")[0];

    const disconnected = await requestJson("POST", "/api/goals", {
      cookie: cookieA,
      body: {
        title: "Solve 15 CF",
        platform: "codeforces",
        metric: "codeforces_unique_solved_delta",
        targetValue: 15,
        startDate: todayUtc,
        deadline: futureEnd,
      },
    });
    assert.equal(disconnected.status, 400);
    assert.match(disconnected.data.message, /not connected/i);

    const unsupported = await requestJson("POST", "/api/goals", {
      cookie: cookieA,
      body: {
        title: "Improve coding",
        platform: "github",
        metric: "improve_coding_skills",
        targetValue: 10,
        startDate: todayUtc,
        deadline: futureEnd,
      },
    });
    assert.equal(unsupported.status, 400);

    const unverifiedThm = await requestJson("POST", "/api/goals", {
      cookie: cookieA,
      body: {
        title: "Complete 5 THM rooms",
        platform: "tryhackme",
        metric: "tryhackme_rooms_completed",
        targetValue: 5,
        startDate: todayUtc,
        deadline: futureEnd,
      },
    });
    assert.equal(unverifiedThm.status, 400);

    const mismatched = await requestJson("POST", "/api/goals", {
      cookie: cookieA,
      body: {
        title: "Mismatch",
        platform: "github",
        metric: "leetcode_unique_solved_delta",
        targetValue: 10,
        startDate: todayUtc,
        deadline: futureEnd,
      },
    });
    assert.equal(mismatched.status, 400);

    const pastDeadline = await requestJson("POST", "/api/goals", {
      cookie: cookieA,
      body: {
        title: "Reversed dates",
        platform: "github",
        metric: "github_active_days",
        targetValue: 10,
        startDate: futureEnd,
        deadline: todayUtc,
      },
    });
    assert.equal(pastDeadline.status, 400);

    const badTarget = await requestJson("POST", "/api/goals", {
      cookie: cookieA,
      body: {
        title: "Zero target",
        platform: "github",
        metric: "github_active_days",
        targetValue: 0,
        startDate: todayUtc,
        deadline: futureEnd,
      },
    });
    assert.equal(badTarget.status, 400);
  });

  it("enforces ownership isolation, ObjectId checks, sorting/filtering, edits, cancel, and audit-safe delete", async () => {
    const startPast = new Date("2026-11-01T00:00:00.000Z");
    const pastDeadline = new Date("2026-11-10T23:59:59.000Z");
    const futureDeadline = new Date(Date.now() + 20 * 86400000);

    // Seed goals in multiple statuses for User A
    const gCancelled = await UserGoal.create({
      userId: userAId,
      title: "Cancelled GH",
      platform: "github",
      metric: "github_contributions",
      targetValue: 50,
      startDate: startPast,
      deadline: futureDeadline,
      timezone: "UTC",
      status: "cancelled",
    });
    const gCompleted = await UserGoal.create({
      userId: userAId,
      title: "Completed LC",
      platform: "leetcode",
      metric: "leetcode_submissions",
      targetValue: 10,
      startDate: startPast,
      deadline: futureDeadline,
      timezone: "UTC",
      status: "completed",
      currentProgress: 10,
      completedAt: new Date(),
    });
    const gExpiredToFail = await UserGoal.create({
      userId: userAId,
      title: "Expired LC",
      platform: "leetcode",
      metric: "leetcode_active_days",
      targetValue: 5,
      startDate: startPast,
      deadline: pastDeadline,
      timezone: "UTC",
      status: "active",
      currentProgress: 1,
    });
    const gActive = await UserGoal.create({
      userId: userAId,
      title: "Active GH",
      platform: "github",
      metric: "github_active_days",
      targetValue: 20,
      startDate: startPast,
      deadline: futureDeadline,
      timezone: "UTC",
      status: "active",
      currentProgress: 3,
    });

    // Listing sorts: active -> completed -> failed -> cancelled
    const listRes = await requestJson("GET", "/api/goals", { cookie: cookieA });
    assert.equal(listRes.status, 200);
    assert.deepEqual(
      listRes.data.goals.map((g) => g.status),
      ["active", "completed", "failed", "cancelled"]
    );

    // Filter by platform
    const lcOnly = await requestJson("GET", "/api/goals?platform=leetcode", { cookie: cookieA });
    assert.equal(lcOnly.data.goals.length, 2);
    assert.ok(lcOnly.data.goals.every((g) => g.platform === "leetcode"));

    // Invalid ObjectId -> 400; cross-user GET/PATCH/CANCEL/DELETE -> 404
    const badId = await requestJson("GET", "/api/goals/not-an-id", { cookie: cookieA });
    assert.equal(badId.status, 400);

    const crossGet = await requestJson("GET", `/api/goals/${gActive._id}`, { cookie: cookieB });
    const crossPatch = await requestJson("PATCH", `/api/goals/${gActive._id}`, {
      cookie: cookieB,
      body: { title: "Hijacked" },
    });
    const crossCancel = await requestJson("PATCH", `/api/goals/${gActive._id}/cancel`, {
      cookie: cookieB,
    });
    const crossDelete = await requestJson("DELETE", `/api/goals/${gActive._id}`, {
      cookie: cookieB,
    });
    assert.equal(crossGet.status, 404);
    assert.equal(crossPatch.status, 404);
    assert.equal(crossCancel.status, 404);
    assert.equal(crossDelete.status, 404);

    // GET one goal returns details, remainingTarget, deadlineInfo, and progressHistory
    const oneRes = await requestJson("GET", `/api/goals/${gActive._id}`, { cookie: cookieA });
    assert.equal(oneRes.status, 200);
    assert.equal(oneRes.data.progress.remainingTarget, 17);
    assert.equal(oneRes.data.deadlineInfo.isExpired, false);
    assert.ok(Array.isArray(oneRes.data.progressHistory));

    // Safe PATCH of title + targetValue
    const patchOk = await requestJson("PATCH", `/api/goals/${gActive._id}`, {
      cookie: cookieA,
      body: { title: "Active GH Updated", targetValue: 25 },
    });
    assert.equal(patchOk.status, 200);
    assert.equal(patchOk.data.goal.title, "Active GH Updated");
    assert.equal(patchOk.data.goal.targetValue, 25);

    // Disallow changing platform/metric after verified events exist
    eventsStore.set(`${gActive._id}:act:github:2026-12-26`, {
      userId: userAId,
      goalId: gActive._id,
      platform: "github",
      metric: "github_active_days",
      sourceEventId: "act:github:2026-12-26",
      eventDate: "2026-12-26",
      contribution: 1,
    });
    const blockedMetricChange = await requestJson("PATCH", `/api/goals/${gActive._id}`, {
      cookie: cookieA,
      body: { platform: "leetcode", metric: "leetcode_active_days" },
    });
    assert.equal(blockedMetricChange.status, 400);
    assert.match(blockedMetricChange.data.message, /after verified events/i);

    // Cancel active goal
    const cancelRes = await requestJson("PATCH", `/api/goals/${gActive._id}/cancel`, {
      cookie: cookieA,
    });
    assert.equal(cancelRes.status, 200);
    assert.equal(cancelRes.data.goal.status, "cancelled");

    // Re-cancelling non-active fails
    const reCancel = await requestJson("PATCH", `/api/goals/${gActive._id}/cancel`, {
      cookie: cookieA,
    });
    assert.equal(reCancel.status, 400);

    // Delete goal soft-deletes while preserving GoalEvent audit records
    const delRes = await requestJson("DELETE", `/api/goals/${gActive._id}`, {
      cookie: cookieA,
    });
    assert.equal(delRes.status, 200);
    assert.equal(delRes.data.deleted, true);
    assert.equal(delRes.data.auditPreserved, true);
    assert.equal(eventsStore.has(`${gActive._id}:act:github:2026-12-26`), true);

    const afterDelGet = await requestJson("GET", `/api/goals/${gActive._id}`, { cookie: cookieA });
    assert.equal(afterDelGet.status, 404);
    assert.ok(gCancelled && gCompleted && gExpiredToFail);
  });

  it("keeps GET /api/goals compact (no GoalEvent queries) and loads details/recentEvents only on GET /api/goals/:goalId", async () => {
    const goal = await UserGoal.create({
      userId: userAId,
      title: "Solve 30 LeetCode problems",
      platform: "leetcode",
      metric: "leetcode_unique_solved_delta",
      targetValue: 30,
      startDate: new Date("2026-12-01T00:00:00.000Z"),
      deadline: new Date(Date.now() + 20 * 86400000),
      timezone: "UTC",
      status: "active",
      currentProgress: 18,
    });

    progressStore.set(`${goal._id}:2026-12-25`, {
      userId: userAId,
      goalId: goal._id,
      date: "2026-12-25",
      progressValue: 14,
      targetValue: 30,
      percentage: 46.67,
    });
    progressStore.set(`${goal._id}:2026-12-26`, {
      userId: userAId,
      goalId: goal._id,
      date: "2026-12-26",
      progressValue: 18,
      targetValue: 30,
      percentage: 60,
    });
    eventsStore.set(`${goal._id}:stat:leetcode_unique_solved_delta:to:18`, {
      userId: userAId,
      goalId: goal._id,
      platform: "leetcode",
      metric: "leetcode_unique_solved_delta",
      sourceEventId: "stat:leetcode_unique_solved_delta:to:18",
      eventDate: "2026-12-26",
      contribution: 4,
      metadata: { source: "platformStats", total: 168 },
    });

    let eventFindCalls = 0;
    const prevEventFind = GoalEvent.find;
    GoalEvent.find = (filter) => {
      eventFindCalls++;
      return prevEventFind(filter);
    };

    try {
      const listRes = await requestJson("GET", "/api/goals?status=active", { cookie: cookieA });
      assert.equal(listRes.status, 200);
      assert.equal(eventFindCalls, 0); // list never queries historical GoalEvent rows
      assert.equal(listRes.data.goals[0].recentChange, 4);

      const detailRes = await requestJson("GET", `/api/goals/${goal._id}`, { cookie: cookieA });
      assert.equal(detailRes.status, 200);
      assert.equal(eventFindCalls, 1); // details endpoint fetches bounded recent verified events
      assert.equal(detailRes.data.progressHistory.length, 2);
      assert.equal(detailRes.data.recentEvents.length, 1);
      assert.ok(detailRes.data.goal.countingRule && detailRes.data.goal.metricDescription);
    } finally {
      GoalEvent.find = prevEventFind;
    }
  });

  it("blocks fake manual progress/completion tampering, secures notifications, and supports POST /api/goals/reconcile", async () => {
    const todayUtc = new Date().toISOString().split("T")[0];
    const futureEnd = new Date(Date.now() + 20 * 86400000).toISOString().split("T")[0];

    // 1. Block fake progress or completed status on POST /api/goals
    const fakePost = await requestJson("POST", "/api/goals", {
      cookie: cookieA,
      body: {
        title: "Fake completed goal",
        platform: "github",
        metric: "github_active_days",
        targetValue: 10,
        startDate: todayUtc,
        deadline: futureEnd,
        status: "completed",
        currentProgress: 10,
      },
    });
    assert.equal(fakePost.status, 400);

    // 2. Seed valid goal and block manual progress/status mutation on PATCH /api/goals/:goalId
    const goal = await UserGoal.create({
      userId: userAId,
      title: "Active GitHub days",
      platform: "github",
      metric: "github_active_days",
      targetValue: 10,
      startDate: new Date("2026-12-01T00:00:00.000Z"),
      deadline: new Date(Date.now() + 20 * 86400000),
      timezone: "UTC",
      status: "active",
      currentProgress: 99, // intentionally corrupted cache
    });

    const fakePatchProgress = await requestJson("PATCH", `/api/goals/${goal._id}`, {
      cookie: cookieA,
      body: { currentProgress: 10 },
    });
    const fakePatchStatus = await requestJson("PATCH", `/api/goals/${goal._id}`, {
      cookie: cookieA,
      body: { status: "completed" },
    });
    assert.equal(fakePatchProgress.status, 400);
    assert.equal(fakePatchStatus.status, 400);

    // 3. Reconcile endpoint repairs corrupted cache from trusted DB records
    activityStore.set(`${userAId}:2026-12-20`, { userId: userAId, date: "2026-12-20", githubCount: 3 });
    const recRes = await requestJson("POST", "/api/goals/reconcile", { cookie: cookieA });
    assert.equal(recRes.status, 200);
    assert.equal(goalsStore.get(String(goal._id)).currentProgress, 1);

    // 4. Notifications HTTP API enforces auth and ownership
    const unauthNotif = await requestJson("GET", "/api/goals/notifications");
    assert.equal(unauthNotif.status, 401);

    const nId = new Types.ObjectId();
    notificationsStore.set(String(nId), {
      _id: nId,
      userId: userAId,
      goalId: goal._id,
      eventType: "goal_created",
      idempotencyKey: `goal_created:${goal._id}`,
      title: "GitHub goal created",
      message: "Target: 10 days",
      deliveryStatus: "delivered",
      readAt: null,
      createdAt: new Date(),
    });

    const listNotif = await requestJson("GET", "/api/goals/notifications", { cookie: cookieA });
    assert.equal(listNotif.status, 200);
    assert.equal(listNotif.data.unreadCount, 1);

    // User B cannot mark User A's notification read
    const crossRead = await requestJson("PATCH", `/api/goals/notifications/${nId}/read`, {
      cookie: cookieB,
    });
    assert.equal(crossRead.status, 404);

    // User A marks all read
    const markAll = await requestJson("PATCH", "/api/goals/notifications/read-all", {
      cookie: cookieA,
    });
    assert.equal(markAll.status, 200);
    const afterList = await requestJson("GET", "/api/goals/notifications", { cookie: cookieA });
    assert.equal(afterList.data.unreadCount, 0);
  });
});
