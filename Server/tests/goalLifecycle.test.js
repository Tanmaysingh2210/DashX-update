process.env.CF_MIN_INTERVAL_MS = "1";

import { describe, it, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import mongoose, { Types } from "mongoose";

import User from "../models/User.js";
import Activity from "../models/Activity.js";
import CodeforcesProfile from "../models/CodeforcesProfile.js";
import UserGoal from "../models/UserGoal.js";
import GoalEvent from "../models/GoalEvent.js";
import GoalProgress from "../models/GoalProgress.js";
import { parseGoalDateBoundary, toDateKeyInTimezone } from "../utils/goalTimezone.js";
import { recordVerifiedGoalEvents } from "../services/goalStorageService.js";
import { evaluateGoalsAfterSync } from "../services/goalEvaluationService.js";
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
      if ("$in" in cond && !cond.$in.map(String).includes(String(val))) return false;
      if ("$lt" in cond && !(new Date(val).getTime() < new Date(cond.$lt).getTime())) return false;
      if ("$lte" in cond && !(val <= cond.$lte)) return false;
      if ("$gte" in cond && !(val >= cond.$gte)) return false;
      if ("$gt" in cond && !(Number(val || 0) > cond.$gt)) return false;
      return true;
    }
    return String(val) === String(cond);
  });

const chain = (resolver) => {
  const c = {
    select() { return c; },
    session() { return c; },
    sort() { return c; },
    lean() { c._lean = true; return c; },
    then(resolve, reject) {
      try {
        return Promise.resolve(resolver(c)).then(resolve, reject);
      } catch (err) {
        return Promise.reject(err).then(resolve, reject);
      }
    },
  };
  return c;
};

describe("Custom Goal Lifecycle & Deadline Evaluation", () => {
  let usersStore;
  let activityStore;
  let cfProfilesStore;
  let goalsStore;
  let eventsStore;
  let progressStore;
  let originals;

  const seedUser = (overrides = {}) => {
    const id = new Types.ObjectId();
    const doc = {
      _id: id,
      githubId: `gh-${id}`,
      githubUsername: "tanmay-gh",
      leetcodeUsername: "tanmay-lc",
      codeforcesHandle: "tanmay-cf",
      lastSynced: new Date("2026-12-30T10:00:00.000Z"),
      syncStatus: "done",
      codeforcesLastSyncedAt: new Date("2026-12-30T10:00:00.000Z"),
      codeforcesSyncStatus: "done",
      codeforcesLastSubmissionId: null,
      longestStreak: 0,
      platformStats: {
        github: { publicRepos: 4 },
        leetcode: { totalSolved: 100, easy: 40, medium: 40, hard: 20, rating: 1500 },
        codeforces: { rating: 1200, maxRating: 1200, uniqueSolved: 10, totalSubmissions: 15, acceptedSubmissions: 10 },
      },
      leetcodeRatingHistory: [],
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
      title: overrides.title || "Lifecycle Goal",
      platform: overrides.platform || "github",
      metric: overrides.metric || "github_active_days",
      targetValue: overrides.targetValue ?? 5,
      startDate,
      deadline,
      timezone: tz,
      status: overrides.status || "active",
      currentProgress: overrides.currentProgress ?? 0,
      completedAt: overrides.completedAt ?? null,
      baselineValue: overrides.baselineValue ?? null,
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
    activityStore = new Map();
    cfProfilesStore = new Map();
    goalsStore = new Map();
    eventsStore = new Map();
    progressStore = new Map();

    originals = {
      fetch: globalThis.fetch,
      startSession: mongoose.startSession,
      userFindById: User.findById,
      userFindByIdAndUpdate: User.findByIdAndUpdate,
      actFind: Activity.find,
      actBulkWrite: Activity.bulkWrite,
      cfFindOneAndUpdate: CodeforcesProfile.findOneAndUpdate,
      cfFindOne: CodeforcesProfile.findOne,
      goalFind: UserGoal.find,
      goalFindOne: UserGoal.findOne,
      goalUpdateMany: UserGoal.updateMany,
      eventFind: GoalEvent.find,
      eventBulkWrite: GoalEvent.bulkWrite,
      eventDeleteMany: GoalEvent.deleteMany,
      progressFindOneAndUpdate: GoalProgress.findOneAndUpdate,
    };

    mongoose.startSession = async () => ({
      async withTransaction(fn) { return fn(null); },
      async endSession() {},
    });

    User.findById = (id) => chain(() => clone(usersStore.get(String(id)) || null));
    User.findByIdAndUpdate = async (id, update) => {
      const cur = usersStore.get(String(id));
      if (!cur) return null;
      const setObj = update?.$set || update || {};
      for (const [k, v] of Object.entries(setObj)) {
        if (k.includes(".")) {
          const parts = k.split(".");
          let target = cur;
          for (let i = 0; i < parts.length - 1; i++) {
            target[parts[i]] = target[parts[i]] || {};
            target = target[parts[i]];
          }
          target[parts[parts.length - 1]] = clone(v);
        } else {
          cur[k] = clone(v);
        }
      }
      return clone(cur);
    };

    Activity.find = (filter) =>
      chain(() => clone(Array.from(activityStore.values()).filter((a) => matches(a, filter))));

    Activity.bulkWrite = async (ops) => {
      for (const { updateOne } of ops) {
        const key = `${updateOne.filter.userId}:${updateOne.filter.date}`;
        const existing = activityStore.get(key) || {
          userId: updateOne.filter.userId,
          date: updateOne.filter.date,
          ...(updateOne.update.$setOnInsert || {}),
        };
        activityStore.set(key, { ...existing, ...(updateOne.update.$set || {}) });
      }
      return { upsertedCount: ops.length, modifiedCount: 0 };
    };

    CodeforcesProfile.findOneAndUpdate = async (filter, update) => {
      const doc = { userId: filter.userId, ...(update.$set || {}) };
      cfProfilesStore.set(String(filter.userId), clone(doc));
      return doc;
    };

    CodeforcesProfile.findOne = (filter) =>
      chain(() => clone(cfProfilesStore.get(String(filter.userId)) || null));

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
          goalsStore.set(id, { ...g, ...(update.$set || {}), updatedAt: new Date() });
          modifiedCount++;
        }
      }
      return { modifiedCount };
    };

    GoalEvent.find = (filter) =>
      chain(() => clone(Array.from(eventsStore.values()).filter((e) => matches(e, filter))));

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

    GoalEvent.deleteMany = async (filter) => {
      let deletedCount = 0;
      for (const [k, ev] of eventsStore.entries()) {
        if (matches(ev, filter)) {
          eventsStore.delete(k);
          deletedCount++;
        }
      }
      return { deletedCount };
    };

    GoalProgress.findOneAndUpdate = async (filter, update) => {
      const key = `${filter.goalId}:${filter.date}`;
      const doc = { goalId: filter.goalId, date: filter.date, ...(update.$set || {}) };
      progressStore.set(key, clone(doc));
      return doc;
    };
  });

  afterEach(() => {
    globalThis.fetch = originals.fetch;
    mongoose.startSession = originals.startSession;
    User.findById = originals.userFindById;
    User.findByIdAndUpdate = originals.userFindByIdAndUpdate;
    Activity.find = originals.actFind;
    Activity.bulkWrite = originals.actBulkWrite;
    CodeforcesProfile.findOneAndUpdate = originals.cfFindOneAndUpdate;
    CodeforcesProfile.findOne = originals.cfFindOne;
    UserGoal.find = originals.goalFind;
    UserGoal.findOne = originals.goalFindOne;
    UserGoal.updateMany = originals.goalUpdateMany;
    GoalEvent.find = originals.eventFind;
    GoalEvent.bulkWrite = originals.eventBulkWrite;
    GoalEvent.deleteMany = originals.eventDeleteMany;
    GoalProgress.findOneAndUpdate = originals.progressFindOneAndUpdate;
  });

  it("completes a goal before its deadline and keeps final result immutable against additional progress", async () => {
    const user = seedUser();
    const goal = seedGoal({
      userId: user._id,
      platform: "github",
      metric: "github_active_days",
      targetValue: 2,
      startDate: "2026-12-01",
      deadline: "2026-12-31",
    });

    activityStore.set(`${user._id}:2026-12-10`, { userId: user._id, date: "2026-12-10", githubCount: 3 });
    activityStore.set(`${user._id}:2026-12-11`, { userId: user._id, date: "2026-12-11", githubCount: 2 });

    await evaluateGoalsAfterSync(user._id, {
      platforms: ["github"],
      syncTimestamp: new Date("2026-12-12T10:00:00.000Z"),
    });

    const completedGoal = goalsStore.get(String(goal._id));
    assert.equal(completedGoal.status, "completed");
    assert.equal(completedGoal.currentProgress, 2);
    const savedCompletedAt = new Date(completedGoal.completedAt).getTime();
    assert.ok(savedCompletedAt > 0);

    // Further activity and direct event writes must NOT alter final result or completedAt
    activityStore.set(`${user._id}:2026-12-15`, { userId: user._id, date: "2026-12-15", githubCount: 9 });
    const replay = await recordVerifiedGoalEvents(user._id, goal._id, [
      { sourceEventId: "act_day:github:2026-12-15", eventDate: "2026-12-15", contribution: 1 },
    ]);
    assert.equal(replay.immutable, true);
    assert.equal(goalsStore.get(String(goal._id)).currentProgress, 2);
    assert.equal(goalsStore.get(String(goal._id)).status, "completed");
    assert.equal(new Date(goalsStore.get(String(goal._id)).completedAt).getTime(), savedCompletedAt);
  });

  it("credits progress reached right before deadline during final post-deadline sync (completed, not failed)", async () => {
    const user = seedUser({
      lastSynced: new Date("2026-12-30T10:00:00.000Z"), // needs post-deadline final sync
    });
    const goal = seedGoal({
      userId: user._id,
      platform: "leetcode",
      metric: "leetcode_unique_solved_delta",
      targetValue: 5,
      baselineValue: 100,
      startDate: "2026-12-01",
      deadline: "2026-12-31",
      timezone: "UTC",
    });

    // Mock LeetCode final sync returning 105 solved (hit target 5 before midnight, synced at 00:05 Jan 1)
    globalThis.fetch = async (url, opts) => {
      if (url.includes("api.github.com/graphql")) {
        const b = JSON.parse(opts.body);
        if (b.query.includes("getProfileStats")) {
          return new Response(JSON.stringify({ data: { user: { repositories: { totalCount: 4 } } } }), { status: 200 });
        }
        return new Response(JSON.stringify({ data: { user: { contributionsCollection: { contributionCalendar: { totalContributions: 0, weeks: [] } } } } }), { status: 200 });
      }
      if (url.includes("leetcode.com/graphql")) {
        const b = JSON.parse(opts.body);
        if (b.query.includes("getUserProblemStats")) {
          return new Response(
            JSON.stringify({
              data: {
                matchedUser: {
                  submitStatsGlobal: { acSubmissionNum: [{ difficulty: "All", count: 105 }] },
                },
              },
            }),
            { status: 200 }
          );
        }
        if (b.query.includes("getContestRanking")) {
          return new Response(JSON.stringify({ data: { userContestRanking: null, userContestRankingHistory: [] } }), { status: 200 });
        }
        return new Response(JSON.stringify({ data: { matchedUser: { userCalendar: { submissionCalendar: "{}" } } } }), { status: 200 });
      }
      throw new Error(`Unexpected URL: ${url}`);
    };

    const summary = await runGoalDeadlineEvaluation({
      now: new Date("2027-01-01T00:05:00.000Z"),
    });

    assert.equal(summary.processedUsers, 1);
    const updated = goalsStore.get(String(goal._id));
    assert.equal(updated.status, "completed");
    assert.equal(updated.currentProgress, 5);
  });

  it("handles deadline crossing accurately in Asia/Kolkata vs different user timezones and DST transitions", async () => {
    // Asia/Kolkata (UTC+5:30): 2026-12-31 23:59:59.999 IST == 2026-12-31T18:29:59.999Z
    const userIst = seedUser({ lastSynced: new Date("2027-01-02T00:00:00.000Z") });
    const istGoal = seedGoal({
      userId: userIst._id,
      platform: "github",
      metric: "github_active_days",
      targetValue: 10,
      startDate: "2026-12-01",
      deadline: "2026-12-31",
      timezone: "Asia/Kolkata",
    });

    // America/New_York (UTC-5 in winter): 2026-12-31 23:59:59.999 EST == 2027-01-01T04:59:59.999Z
    const userNy = seedUser({ lastSynced: new Date("2027-01-02T00:00:00.000Z") });
    const nyGoal = seedGoal({
      userId: userNy._id,
      platform: "github",
      metric: "github_active_days",
      targetValue: 10,
      startDate: "2026-12-01",
      deadline: "2026-12-31",
      timezone: "America/New_York",
    });

    assert.equal(istGoal.deadline.toISOString(), "2026-12-31T18:29:59.999Z");
    assert.equal(nyGoal.deadline.toISOString(), "2027-01-01T04:59:59.999Z");

    // DST transition checks:
    // Spring-forward 2026-03-08 in America/New_York (EDT UTC-4 at 23:59:59 -> 2026-03-09T03:59:59.999Z)
    const dstSpringEnd = parseGoalDateBoundary("2026-03-08", "America/New_York", "end");
    assert.equal(dstSpringEnd.toISOString(), "2026-03-09T03:59:59.999Z");
    assert.equal(toDateKeyInTimezone(dstSpringEnd, "America/New_York"), "2026-03-08");

    // Fall-back 2026-11-01 in America/New_York (EST UTC-5 at 23:59:59 -> 2026-11-02T04:59:59.999Z)
    const dstFallEnd = parseGoalDateBoundary("2026-11-01", "America/New_York", "end");
    assert.equal(dstFallEnd.toISOString(), "2026-11-02T04:59:59.999Z");
    assert.equal(toDateKeyInTimezone(dstFallEnd, "America/New_York"), "2026-11-01");

    // At 2026-12-31T18:29:00.000Z (23:59:00 IST): BOTH goals are still within their deadline!
    await runGoalDeadlineEvaluation({ now: new Date("2026-12-31T18:29:00.000Z") });
    assert.equal(goalsStore.get(String(istGoal._id)).status, "active");
    assert.equal(goalsStore.get(String(nyGoal._id)).status, "active");

    // At 2026-12-31T18:35:00.000Z (00:05:00 Jan 1 IST, but only 13:35 Dec 31 EST):
    // IST goal fails (target missed after post-deadline sync); NY goal remains ACTIVE!
    await runGoalDeadlineEvaluation({ now: new Date("2026-12-31T18:35:00.000Z") });
    assert.equal(goalsStore.get(String(istGoal._id)).status, "failed");
    assert.equal(goalsStore.get(String(nyGoal._id)).status, "active");
  });

  it("does NOT mark goal failed when platform API is temporarily unavailable, and recovers on next successful run", async () => {
    const user = seedUser({
      lastSynced: new Date("2026-12-30T10:00:00.000Z"),
    });
    const goal = seedGoal({
      userId: user._id,
      platform: "leetcode",
      metric: "leetcode_unique_solved_delta",
      targetValue: 10,
      baselineValue: 100,
      startDate: "2026-12-01",
      deadline: "2026-12-31",
      currentProgress: 2,
    });
    // Record 2 existing verified events so missing target would fail once sync succeeds
    eventsStore.set(`${goal._id}:stat:leetcode_unique_solved_delta:to:2`, {
      userId: user._id,
      goalId: goal._id,
      platform: "leetcode",
      metric: "leetcode_unique_solved_delta",
      sourceEventId: "stat:leetcode_unique_solved_delta:to:2",
      eventDate: "2026-12-20",
      contribution: 2,
    });

    // Simulate LeetCode outage (403) during first deadline evaluation run
    globalThis.fetch = async (url, opts) => {
      if (url.includes("api.github.com/graphql")) {
        const b = JSON.parse(opts.body);
        if (b.query.includes("getProfileStats")) {
          return new Response(JSON.stringify({ data: { user: { repositories: { totalCount: 4 } } } }), { status: 200 });
        }
        return new Response(JSON.stringify({ data: { user: { contributionsCollection: { contributionCalendar: { totalContributions: 0, weeks: [] } } } } }), { status: 200 });
      }
      if (url.includes("leetcode.com/graphql")) {
        return new Response("Forbidden", { status: 403 });
      }
      throw new Error(`Unexpected URL: ${url}`);
    };

    await runGoalDeadlineEvaluation({ now: new Date("2027-01-01T01:00:00.000Z") });
    // Must stay active because LeetCode sync had sourceErrors.leetcode
    assert.equal(goalsStore.get(String(goal._id)).status, "active");

    // Next run: LeetCode API recovers cleanly with 102 solved (< 110 target)
    // Reset lastSynced before deadline so second run re-syncs LeetCode cleanly
    usersStore.get(String(user._id)).lastSynced = new Date("2026-12-30T10:00:00.000Z");
    globalThis.fetch = async (url, opts) => {
      if (url.includes("api.github.com/graphql")) {
        const b = JSON.parse(opts.body);
        if (b.query.includes("getProfileStats")) {
          return new Response(JSON.stringify({ data: { user: { repositories: { totalCount: 4 } } } }), { status: 200 });
        }
        return new Response(JSON.stringify({ data: { user: { contributionsCollection: { contributionCalendar: { totalContributions: 0, weeks: [] } } } } }), { status: 200 });
      }
      if (url.includes("leetcode.com/graphql")) {
        const b = JSON.parse(opts.body);
        if (b.query.includes("getUserProblemStats")) {
          return new Response(
            JSON.stringify({
              data: { matchedUser: { submitStatsGlobal: { acSubmissionNum: [{ difficulty: "All", count: 102 }] } } },
            }),
            { status: 200 }
          );
        }
        if (b.query.includes("getContestRanking")) {
          return new Response(JSON.stringify({ data: { userContestRanking: null, userContestRankingHistory: [] } }), { status: 200 });
        }
        return new Response(JSON.stringify({ data: { matchedUser: { userCalendar: { submissionCalendar: "{}" } } } }), { status: 200 });
      }
      throw new Error(`Unexpected URL: ${url}`);
    };

    await runGoalDeadlineEvaluation({ now: new Date("2027-01-01T01:15:00.000Z") });
    const finalized = goalsStore.get(String(goal._id));
    assert.equal(finalized.status, "failed");
    assert.equal(finalized.currentProgress, 2); // final progress preserved
  });

  it("protects cancelled & completed goals and is safe when the deadline job is re-run", async () => {
    const user = seedUser({ lastSynced: new Date("2027-01-02T00:00:00.000Z") });
    const cancelledGoal = seedGoal({
      userId: user._id,
      platform: "github",
      metric: "github_active_days",
      targetValue: 10,
      status: "cancelled",
      currentProgress: 3,
      startDate: "2026-12-01",
      deadline: "2026-12-31",
    });
    const completedGoal = seedGoal({
      userId: user._id,
      platform: "github",
      metric: "github_contributions",
      targetValue: 10,
      status: "completed",
      currentProgress: 12,
      completedAt: new Date("2026-12-15T00:00:00.000Z"),
      startDate: "2026-12-01",
      deadline: "2026-12-31",
    });
    const expiredGoal = seedGoal({
      userId: user._id,
      platform: "github",
      metric: "github_streak",
      targetValue: 7,
      status: "active",
      currentProgress: 0,
      startDate: "2026-12-01",
      deadline: "2026-12-31",
    });

    const first = await runGoalDeadlineEvaluation({ now: new Date("2027-01-01T02:00:00.000Z") });
    assert.equal(first.evaluatedGoals, 1); // only expiredGoal was active

    assert.equal(goalsStore.get(String(cancelledGoal._id)).status, "cancelled");
    assert.equal(goalsStore.get(String(cancelledGoal._id)).currentProgress, 3);
    assert.equal(goalsStore.get(String(completedGoal._id)).status, "completed");
    assert.equal(goalsStore.get(String(completedGoal._id)).currentProgress, 12);
    assert.equal(goalsStore.get(String(expiredGoal._id)).status, "failed");

    // Re-running the same deadline job does zero redundant work and mutates nothing
    const second = await runGoalDeadlineEvaluation({ now: new Date("2027-01-01T02:15:00.000Z") });
    assert.equal(second.evaluatedGoals, 0);
    assert.equal(goalsStore.get(String(cancelledGoal._id)).status, "cancelled");
    assert.equal(goalsStore.get(String(completedGoal._id)).status, "completed");
    assert.equal(goalsStore.get(String(expiredGoal._id)).status, "failed");
  });
});
