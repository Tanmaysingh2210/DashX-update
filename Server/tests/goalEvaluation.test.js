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
import { syncUserActivity } from "../services/activityService.js";
import { runFullCodeforcesReconciliation } from "../services/codeforcesService.js";
import {
  evaluateGoalsAfterSync,
  reconcileGoalsForUser,
} from "../services/goalEvaluationService.js";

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
    sort(spec) { c._sort = spec; return c; },
    lean() { c._lean = true; return c; },
    then(resolve, reject) {
      try {
        let out = resolver(c);
        if (Array.isArray(out) && c._sort?.date) {
          out = [...out].sort((a, b) => (a.date > b.date ? c._sort.date : -c._sort.date));
        }
        return Promise.resolve(out).then(resolve, reject);
      } catch (err) {
        return Promise.reject(err).then(resolve, reject);
      }
    },
  };
  return c;
};

describe("Automatic Goal Progress Tracking Engine & Sync Integration", () => {
  let usersStore;
  let activityStore;
  let cfProfilesStore;
  let goalsStore;
  let eventsStore;
  let progressStore;
  let eventWriteCount;
  let originals;

  const seedUser = (overrides = {}) => {
    const id = new Types.ObjectId();
    const doc = {
      _id: id,
      githubId: `gh-${id}`,
      githubUsername: "tanmay-dev",
      leetcodeUsername: "tanmay-lc",
      codeforcesHandle: "tanmay-cf",
      lastSynced: null,
      longestStreak: 0,
      platformStats: {
        github: { publicRepos: 5 },
        leetcode: { totalSolved: 100, easy: 40, medium: 45, hard: 15, rating: 1500 },
        codeforces: { rating: 1200, maxRating: 1200, uniqueSolved: 20, totalSubmissions: 30, acceptedSubmissions: 22 },
      },
      leetcodeRatingHistory: [],
      ...overrides,
    };
    usersStore.set(String(id), doc);
    return doc;
  };

  const seedGoal = (overrides = {}) => {
    const goalId = new Types.ObjectId();
    const doc = {
      _id: goalId,
      userId: overrides.userId,
      title: overrides.title || "Test Goal",
      platform: overrides.platform,
      metric: overrides.metric,
      targetValue: overrides.targetValue,
      startDate: overrides.startDate || new Date("2026-12-01T00:00:00.000Z"),
      deadline: overrides.deadline || new Date("2026-12-31T23:59:59.999Z"),
      timezone: overrides.timezone || "UTC",
      status: overrides.status || "active",
      currentProgress: overrides.currentProgress ?? 0,
      completedAt: null,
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
    eventWriteCount = 0;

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
      eventWriteCount++;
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

  it("deduplicates repeated Codeforces accepted problems, ignores wrong verdicts, and excludes out-of-window submissions", async () => {
    const user = seedUser();
    const goal = seedGoal({
      userId: user._id,
      platform: "codeforces",
      metric: "codeforces_unique_solved_delta",
      targetValue: 5,
      startDate: new Date("2026-12-10T00:00:00.000Z"),
      deadline: new Date("2026-12-31T23:59:59.999Z"),
      baselineValue: 1,
    });

    const beforeGoalSec = Math.floor(Date.UTC(2026, 11, 5, 10, 0) / 1000);
    const inGoalDay1 = Math.floor(Date.UTC(2026, 11, 15, 10, 0) / 1000);
    const inGoalDay2 = Math.floor(Date.UTC(2026, 11, 16, 10, 0) / 1000);
    const afterDeadlineSec = Math.floor(Date.UTC(2027, 0, 2, 10, 0) / 1000);

    globalThis.fetch = async (url) => {
      if (url.includes("/user.info")) {
        return new Response(JSON.stringify({ status: "OK", result: [{ handle: "tanmay-cf", rating: 1250 }] }), { status: 200 });
      }
      if (url.includes("/user.rating")) {
        return new Response(JSON.stringify({ status: "OK", result: [] }), { status: 200 });
      }
      if (url.includes("/user.status")) {
        // Decreasing submission IDs (newest -> oldest)
        return new Response(
          JSON.stringify({
            status: "OK",
            result: [
              { id: 107, creationTimeSeconds: afterDeadlineSec, verdict: "OK", contestId: 2000, problem: { index: "Z", name: "PostDeadline" } },
              { id: 106, creationTimeSeconds: inGoalDay2, verdict: "OK", contestId: 1000, problem: { index: "A", name: "PreSolvedRepeat" } },
              { id: 105, creationTimeSeconds: inGoalDay2, verdict: "WRONG_ANSWER", contestId: 1000, problem: { index: "D", name: "WrongOnly" } },
              { id: 104, creationTimeSeconds: inGoalDay2, verdict: "OK", contestId: 1000, problem: { index: "C", name: "TwoACsSameProblem" } },
              { id: 103, creationTimeSeconds: inGoalDay1, verdict: "OK", contestId: 1000, problem: { index: "C", name: "TwoACsSameProblem" } },
              { id: 102, creationTimeSeconds: inGoalDay1, verdict: "OK", contestId: 1000, problem: { index: "B", name: "NewSolve" } },
              { id: 101, creationTimeSeconds: beforeGoalSec, verdict: "OK", contestId: 1000, problem: { index: "A", name: "PreSolvedRepeat" } },
            ],
          }),
          { status: 200 }
        );
      }
      throw new Error(`Unexpected URL: ${url}`);
    };

    await runFullCodeforcesReconciliation(String(user._id), "tanmay-cf");

    const updatedGoal = goalsStore.get(String(goal._id));
    // Only 1000_B and 1000_C qualify (1000_A was first solved Dec 5; 1000_D was WA; 2000_Z is after deadline)
    assert.equal(updatedGoal.currentProgress, 2);
    assert.equal(eventsStore.has(`${goal._id}:cf:prob:1000-B`), true);
    assert.equal(eventsStore.has(`${goal._id}:cf:prob:1000-C`), true);
    assert.equal(eventsStore.has(`${goal._id}:cf:prob:1000-A`), false);
    assert.equal(eventsStore.has(`${goal._id}:cf:prob:1000-D`), false);
    assert.equal(eventsStore.has(`${goal._id}:cf:prob:2000-Z`), false);
  });

  it("is 10x idempotent and avoids redundant DB writes on repeated syncs", async () => {
    const user = seedUser();
    const goal = seedGoal({
      userId: user._id,
      platform: "leetcode",
      metric: "leetcode_unique_solved_delta",
      targetValue: 10,
      baselineValue: 100,
    });
    user.platformStats.leetcode.totalSolved = 104;

    await evaluateGoalsAfterSync(user._id, {
      platforms: ["leetcode"],
      syncTimestamp: new Date("2026-12-20T12:00:00.000Z"),
    });
    assert.equal(goalsStore.get(String(goal._id)).currentProgress, 4);
    assert.equal(eventWriteCount, 1);

    // Repeat 10 times with unchanged platform stats
    for (let i = 0; i < 10; i++) {
      await evaluateGoalsAfterSync(user._id, {
        platforms: ["leetcode"],
        syncTimestamp: new Date("2026-12-20T12:00:00.000Z"),
      });
    }

    assert.equal(goalsStore.get(String(goal._id)).currentProgress, 4);
    assert.equal(eventWriteCount, 1); // zero extra GoalEvent writes across all 10 repeats
  });

  it("counts same GitHub day with multiple events as 1 active day while incrementing contribution sums cleanly", async () => {
    const user = seedUser();
    const gDays = seedGoal({
      userId: user._id,
      platform: "github",
      metric: "github_active_days",
      targetValue: 5,
    });
    const gContribs = seedGoal({
      userId: user._id,
      platform: "github",
      metric: "github_contributions",
      targetValue: 20,
    });

    // Outside window + inside window day
    activityStore.set(`${user._id}:2026-11-30`, { userId: user._id, date: "2026-11-30", githubCount: 10 });
    activityStore.set(`${user._id}:2026-12-20`, { userId: user._id, date: "2026-12-20", githubCount: 4 });

    await evaluateGoalsAfterSync(user._id, { platforms: ["github"] });
    assert.equal(goalsStore.get(String(gDays._id)).currentProgress, 1);
    assert.equal(goalsStore.get(String(gContribs._id)).currentProgress, 4);

    // More commits arrive later on the SAME day (2026-12-20 -> 15 total)
    activityStore.set(`${user._id}:2026-12-20`, { userId: user._id, date: "2026-12-20", githubCount: 15 });
    await evaluateGoalsAfterSync(user._id, { platforms: ["github"] });

    assert.equal(goalsStore.get(String(gDays._id)).currentProgress, 1); // still 1 active day
    assert.equal(goalsStore.get(String(gContribs._id)).currentProgress, 15); // 4 + delta(11) = 15
  });

  it("handles historical backfills, early goal completion, and multiple simultaneous active goals via syncUserActivity", async () => {
    const user = seedUser({ lastSynced: new Date("2026-12-10T00:00:00.000Z") });
    const gGh = seedGoal({
      userId: user._id,
      platform: "github",
      metric: "github_active_days",
      targetValue: 2,
    });
    const gLc = seedGoal({
      userId: user._id,
      platform: "leetcode",
      metric: "leetcode_unique_solved_delta",
      targetValue: 5,
      baselineValue: 100,
    });

    globalThis.fetch = async (url, opts) => {
      if (url.includes("api.github.com/graphql")) {
        const body = JSON.parse(opts.body);
        if (body.query.includes("getProfileStats")) {
          return new Response(JSON.stringify({ data: { user: { repositories: { totalCount: 6 } } } }), { status: 200 });
        }
        return new Response(
          JSON.stringify({
            data: {
              user: {
                contributionsCollection: {
                  contributionCalendar: {
                    totalContributions: 12,
                    weeks: [
                      {
                        contributionDays: [
                          { date: "2026-12-02", contributionCount: 3, weekday: 3 },
                          { date: "2026-12-03", contributionCount: 9, weekday: 4 },
                        ],
                      },
                    ],
                  },
                },
              },
            },
          }),
          { status: 200 }
        );
      }

      if (url.includes("leetcode.com/graphql")) {
        const body = JSON.parse(opts.body);
        if (body.query.includes("getUserProblemStats")) {
          return new Response(
            JSON.stringify({
              data: {
                matchedUser: {
                  submitStatsGlobal: {
                    acSubmissionNum: [
                      { difficulty: "All", count: 105 },
                      { difficulty: "Easy", count: 42 },
                      { difficulty: "Medium", count: 48 },
                      { difficulty: "Hard", count: 15 },
                    ],
                  },
                },
              },
            }),
            { status: 200 }
          );
        }
        if (body.query.includes("getContestRanking")) {
          return new Response(JSON.stringify({ data: { userContestRanking: null, userContestRankingHistory: [] } }), { status: 200 });
        }
        return new Response(
          JSON.stringify({ data: { matchedUser: { userCalendar: { submissionCalendar: "{}" } } } }),
          { status: 200 }
        );
      }

      throw new Error(`Unexpected URL: ${url}`);
    };

    await syncUserActivity(user._id, "tanmay-dev", "tanmay-lc", null, null, user.lastSynced);

    const ghGoalAfter = goalsStore.get(String(gGh._id));
    const lcGoalAfter = goalsStore.get(String(gLc._id));
    assert.equal(ghGoalAfter.currentProgress, 2);
    assert.equal(ghGoalAfter.status, "completed");
    assert.ok(ghGoalAfter.completedAt instanceof Date);

    assert.equal(lcGoalAfter.currentProgress, 5);
    assert.equal(lcGoalAfter.status, "completed");
  });

  it("serializes concurrent event processing without double-counting", async () => {
    const user = seedUser();
    const goal = seedGoal({
      userId: user._id,
      platform: "github",
      metric: "github_contributions",
      targetValue: 50,
    });
    activityStore.set(`${user._id}:2026-12-26`, { userId: user._id, date: "2026-12-26", githubCount: 7 });

    await Promise.all([
      evaluateGoalsAfterSync(user._id, { platforms: ["github"] }),
      evaluateGoalsAfterSync(user._id, { platforms: ["github"] }),
      evaluateGoalsAfterSync(user._id, { platforms: ["github"] }),
    ]);

    assert.equal(goalsStore.get(String(goal._id)).currentProgress, 7);
    const goalEvents = Array.from(eventsStore.values()).filter((e) => String(e.goalId) === String(goal._id));
    assert.equal(goalEvents.length, 1);
  });

  it("reconciles corrupted currentProgress and corrected Activity records back to trusted values", async () => {
    const user = seedUser();
    const goal = seedGoal({
      userId: user._id,
      platform: "github",
      metric: "github_active_days",
      targetValue: 10,
      currentProgress: 0,
    });

    activityStore.set(`${user._id}:2026-12-10`, { userId: user._id, date: "2026-12-10", githubCount: 2 });
    activityStore.set(`${user._id}:2026-12-11`, { userId: user._id, date: "2026-12-11", githubCount: 5 });

    await evaluateGoalsAfterSync(user._id, { platforms: ["github"] });
    assert.equal(goalsStore.get(String(goal._id)).currentProgress, 2);

    // Simulate cache corruption AND upstream correction removing 2026-12-11
    goalsStore.get(String(goal._id)).currentProgress = 999;
    activityStore.delete(`${user._id}:2026-12-11`);

    await reconcileGoalsForUser(user._id);

    const reconciled = goalsStore.get(String(goal._id));
    assert.equal(reconciled.currentProgress, 1);
    assert.equal(eventsStore.has(`${goal._id}:act_day:github:2026-12-11`), false);
    assert.equal(eventsStore.has(`${goal._id}:act_day:github:2026-12-10`), true);
  });
});
