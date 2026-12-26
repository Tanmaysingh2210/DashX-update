import { describe, it, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import mongoose, { Types } from "mongoose";

import UserGoal from "../models/UserGoal.js";
import GoalEvent from "../models/GoalEvent.js";
import GoalProgress from "../models/GoalProgress.js";
import {
  GOAL_METRICS,
  getAvailableMetricsForUser,
  validateGoalMetricTarget,
} from "../config/goalMetrics.js";
import {
  isValidDateKey,
  isValidIanaTimezone,
  toDateKeyInTimezone,
} from "../utils/goalTimezone.js";
import { runWithTransactionIfSupported } from "../utils/mongoTransactions.js";
import {
  getOwnedGoal,
  rebuildGoalProgressFromEvents,
  recordVerifiedGoalEvents,
} from "../services/goalStorageService.js";

const hasIndex = (indexes, expectedFields, expectedOptions = {}) => {
  return indexes.some(([fields, opts]) => {
    const fieldKeys = Object.keys(fields);
    const expectedKeys = Object.keys(expectedFields);
    if (fieldKeys.length !== expectedKeys.length) return false;
    const fieldsMatch = expectedKeys.every((k, i) => fieldKeys[i] === k && fields[k] === expectedFields[k]);
    if (!fieldsMatch) return false;
    return Object.entries(expectedOptions).every(([optKey, optVal]) => opts?.[optKey] === optVal);
  });
};

describe("Custom Goal MongoDB Models & Metric Catalogue", () => {
  const userIdA = new Types.ObjectId();
  const userIdB = new Types.ObjectId();
  const startDate = new Date("2026-12-01T00:00:00.000Z");
  const deadline = new Date("2026-12-31T23:59:59.000Z");

  // ── 1. Schema indexes verification ──────────────────────────────────────────

  it("defines required indexes on UserGoal, GoalEvent, and GoalProgress", () => {
    const goalIndexes = UserGoal.schema.indexes();
    assert.ok(hasIndex(goalIndexes, { userId: 1, status: 1 }), "Missing { userId: 1, status: 1 } index");
    assert.ok(hasIndex(goalIndexes, { userId: 1, createdAt: -1 }), "Missing { userId: 1, createdAt: -1 } index");
    assert.ok(hasIndex(goalIndexes, { status: 1, deadline: 1 }), "Missing { status: 1, deadline: 1 } index");

    const eventIndexes = GoalEvent.schema.indexes();
    assert.ok(
      hasIndex(eventIndexes, { goalId: 1, sourceEventId: 1 }, { unique: true }),
      "Missing unique index on { goalId: 1, sourceEventId: 1 }"
    );
    assert.ok(
      hasIndex(eventIndexes, { userId: 1, goalId: 1, eventDate: 1 }),
      "Missing { userId: 1, goalId: 1, eventDate: 1 } index"
    );

    const progressIndexes = GoalProgress.schema.indexes();
    assert.ok(
      hasIndex(progressIndexes, { goalId: 1, date: 1 }, { unique: true }),
      "Missing unique index on { goalId: 1, date: 1 }"
    );
  });

  // ── 2. Metric catalogue filtering & validation ──────────────────────────────

  it("filters available metrics by connected platforms and hides unverified TryHackMe metrics", () => {
    const githubOnly = getAvailableMetricsForUser({ githubUsername: "tanmay" });
    assert.ok(githubOnly.every((m) => m.platform === "github"));
    assert.ok(githubOnly.some((m) => m.key === "github_active_days"));

    const allConnected = getAvailableMetricsForUser({
      githubUsername: "tanmay",
      leetcodeUsername: "lc_tanmay",
      codeforcesHandle: "cf_tanmay",
      tryhackmeUsername: "thm_tanmay",
      tryhackmeUserId: "thm_tanmay",
    });
    assert.equal(allConnected.some((m) => m.platform === "tryhackme"), false);
    assert.equal(GOAL_METRICS.tryhackme_rooms_completed.supported, false);

    assert.equal(
      validateGoalMetricTarget("leetcode", "leetcode_unique_solved_delta", 30).valid,
      true
    );
    assert.equal(
      validateGoalMetricTarget("github", "leetcode_unique_solved_delta", 30).valid,
      false
    );
  });

  // ── 3. UserGoal model validation ────────────────────────────────────────────

  it("validates a proper UserGoal document cleanly", async () => {
    const goal = new UserGoal({
      userId: userIdA,
      title: "Solve 30 LeetCode problems in December",
      platform: "leetcode",
      metric: "leetcode_unique_solved_delta",
      targetValue: 30,
      startDate,
      deadline,
      timezone: "Asia/Kolkata",
    });

    await goal.validate();
    assert.equal(goal.status, "active");
    assert.equal(goal.currentProgress, 0);
    assert.equal(goal.completedAt, null);
  });

  it("rejects arbitrary metrics, unsupported TryHackMe metrics, and platform-metric mismatches", async () => {
    const arbitraryGoal = new UserGoal({
      userId: userIdA,
      title: "Become better at DSA",
      platform: "leetcode",
      metric: "become_better_at_dsa",
      targetValue: 10,
      startDate,
      deadline,
      timezone: "UTC",
    });
    await assert.rejects(() => arbitraryGoal.validate(), /Metric/);

    const unverifiedThmGoal = new UserGoal({
      userId: userIdA,
      title: "Complete 5 THM rooms",
      platform: "tryhackme",
      metric: "tryhackme_rooms_completed",
      targetValue: 5,
      startDate,
      deadline,
      timezone: "UTC",
    });
    await assert.rejects(() => unverifiedThmGoal.validate(), /Metric/);

    const mismatchedGoal = new UserGoal({
      userId: userIdA,
      title: "Mismatched platform",
      platform: "github",
      metric: "codeforces_unique_solved_delta",
      targetValue: 15,
      startDate,
      deadline,
      timezone: "UTC",
    });
    await assert.rejects(() => mismatchedGoal.validate(), /Metric/);
  });

  it("rejects invalid deadlines, target bounds, negative progress, and invalid timezones", async () => {
    const badDeadline = new UserGoal({
      userId: userIdA,
      title: "Bad window",
      platform: "github",
      metric: "github_active_days",
      targetValue: 20,
      startDate: deadline,
      deadline: startDate,
      timezone: "UTC",
    });
    await assert.rejects(() => badDeadline.validate(), /deadline/);

    const fractionalTarget = new UserGoal({
      userId: userIdA,
      title: "Fractional target",
      platform: "github",
      metric: "github_active_days",
      targetValue: 5.5,
      startDate,
      deadline,
      timezone: "UTC",
    });
    await assert.rejects(() => fractionalTarget.validate(), /targetValue/);

    const outOfRangeTarget = new UserGoal({
      userId: userIdA,
      title: "Too many days",
      platform: "github",
      metric: "github_active_days",
      targetValue: 400,
      startDate,
      deadline,
      timezone: "UTC",
    });
    await assert.rejects(() => outOfRangeTarget.validate(), /targetValue/);

    const badTimezone = new UserGoal({
      userId: userIdA,
      title: "Invalid TZ",
      platform: "codeforces",
      metric: "codeforces_unique_solved_delta",
      targetValue: 15,
      startDate,
      deadline,
      timezone: "Mars/Olympus",
    });
    await assert.rejects(() => badTimezone.validate(), /Invalid IANA timezone/);

    const negativeProgress = new UserGoal({
      userId: userIdA,
      title: "Negative cache",
      platform: "codeforces",
      metric: "codeforces_unique_solved_delta",
      targetValue: 15,
      startDate,
      deadline,
      timezone: "UTC",
      currentProgress: -3,
    });
    await assert.rejects(() => negativeProgress.validate(), /currentProgress/);
  });

  // ── 4. GoalEvent & GoalProgress model validation ────────────────────────────

  it("validates GoalEvent compact metadata and blocks raw platform response dumps", async () => {
    const goalId = new Types.ObjectId();

    const validEvent = new GoalEvent({
      userId: userIdA,
      goalId,
      platform: "codeforces",
      metric: "codeforces_unique_solved_delta",
      sourceEventId: "cf:sub:401803381",
      eventDate: "2026-12-26",
      contribution: 1,
      metadata: { problemKey: "2050_A", verdict: "OK" },
    });
    await validEvent.validate();

    const bloatedEvent = new GoalEvent({
      userId: userIdA,
      goalId,
      platform: "leetcode",
      metric: "leetcode_unique_solved_delta",
      sourceEventId: "lc:2026-12-26",
      eventDate: "2026-12-26",
      contribution: 2,
      metadata: { submissionCalendar: '{"1704067200":3}' },
    });
    await assert.rejects(() => bloatedEvent.validate(), /metadata/);

    const badDateEvent = new GoalEvent({
      userId: userIdA,
      goalId,
      platform: "github",
      metric: "github_active_days",
      sourceEventId: "gh:2026-02-30",
      eventDate: "2026-02-30",
      contribution: 1,
    });
    await assert.rejects(() => badDateEvent.validate(), /eventDate/);
  });

  it("validates GoalProgress fields and bounds", async () => {
    const progress = new GoalProgress({
      userId: userIdA,
      goalId: new Types.ObjectId(),
      date: "2026-12-26",
      progressValue: 15,
      targetValue: 30,
      percentage: 50,
    });
    await progress.validate();

    const badPct = new GoalProgress({
      userId: userIdA,
      goalId: new Types.ObjectId(),
      date: "2026-12-26",
      progressValue: 35,
      targetValue: 30,
      percentage: 116.67,
    });
    await assert.rejects(() => badPct.validate(), /percentage/);
  });

  // ── 5. Timezone calendar evaluation ─────────────────────────────────────────

  it("evaluates calendar event dates accurately in the goal owner's IANA timezone", () => {
    // 2026-12-26 20:00 UTC is already 2026-12-27 01:30 in Asia/Kolkata (UTC+5:30)
    const lateUtc = new Date("2026-12-26T20:00:00.000Z");
    assert.equal(toDateKeyInTimezone(lateUtc, "UTC"), "2026-12-26");
    assert.equal(toDateKeyInTimezone(lateUtc, "Asia/Kolkata"), "2026-12-27");
    assert.equal(isValidIanaTimezone("America/New_York"), true);
    assert.equal(isValidIanaTimezone("UTC+5:30"), false);
    assert.equal(isValidDateKey("2026-12-27"), true);
    assert.equal(isValidDateKey("2026-13-01"), false);
  });
});

// ── 6. Duplicate event protection, cache rebuild, ownership & transactions ────

describe("GoalEvent Duplicate Protection, Rebuild & Ownership Enforcement", () => {
  const userIdA = new Types.ObjectId();
  const userIdB = new Types.ObjectId();
  const goalIdA = new Types.ObjectId();

  let goalDoc;
  let eventStore;
  let progressStore;
  let originals;

  beforeEach(() => {
    goalDoc = new UserGoal({
      _id: goalIdA,
      userId: userIdA,
      title: "Solve 15 CF problems",
      platform: "codeforces",
      metric: "codeforces_unique_solved_delta",
      targetValue: 15,
      startDate: new Date("2026-12-01T00:00:00.000Z"),
      deadline: new Date("2026-12-31T23:59:59.000Z"),
      timezone: "Asia/Kolkata",
      status: "active",
      currentProgress: 0,
    });
    eventStore = new Map(); // enforces unique index key `${goalId}:${sourceEventId}`
    progressStore = new Map(); // enforces unique index key `${goalId}:${date}`

    originals = {
      startSession: mongoose.startSession,
      goalFindOne: UserGoal.findOne,
      eventFind: GoalEvent.find,
      eventBulkWrite: GoalEvent.bulkWrite,
      progressFindOneAndUpdate: GoalProgress.findOneAndUpdate,
    };

    // Simulate standalone MongoDB error on transactions so fallback is exercised
    mongoose.startSession = async () => ({
      async withTransaction() {
        const err = new Error("Transaction numbers are only allowed on a replica set member");
        err.code = 20;
        throw err;
      },
      async endSession() {},
    });

    UserGoal.findOne = (filter) => {
      const chain = {
        session() { return chain; },
        lean() { return chain; },
        then(resolve, reject) {
          const matches =
            String(filter._id) === String(goalDoc._id) &&
            String(filter.userId) === String(goalDoc.userId);
          if (!matches) return Promise.resolve(null).then(resolve, reject);
          goalDoc.save = async () => goalDoc;
          return Promise.resolve(goalDoc).then(resolve, reject);
        },
      };
      return chain;
    };

    GoalEvent.find = (filter) => {
      const chain = {
        select() { return chain; },
        session() { return chain; },
        lean() { return chain; },
        then(resolve, reject) {
          const matched = Array.from(eventStore.values()).filter(
            (ev) =>
              String(ev.userId) === String(filter.userId) &&
              String(ev.goalId) === String(filter.goalId)
          );
          return Promise.resolve(matched).then(resolve, reject);
        },
      };
      return chain;
    };

    GoalEvent.bulkWrite = async (ops) => {
      let upsertedCount = 0;
      for (const { updateOne } of ops) {
        const key = `${updateOne.filter.goalId}:${updateOne.filter.sourceEventId}`;
        if (!eventStore.has(key)) {
          eventStore.set(key, {
            ...updateOne.update.$setOnInsert,
            createdAt: new Date(),
          });
          upsertedCount++;
        }
      }
      return { upsertedCount };
    };

    GoalProgress.findOneAndUpdate = async (filter, update) => {
      const key = `${filter.goalId}:${filter.date}`;
      const doc = {
        goalId: filter.goalId,
        date: filter.date,
        ...update.$set,
      };
      progressStore.set(key, doc);
      return doc;
    };
  });

  afterEach(() => {
    mongoose.startSession = originals.startSession;
    UserGoal.findOne = originals.goalFindOne;
    GoalEvent.find = originals.eventFind;
    GoalEvent.bulkWrite = originals.eventBulkWrite;
    GoalProgress.findOneAndUpdate = originals.progressFindOneAndUpdate;
  });

  it("prevents duplicate sourceEventId from double-counting progress and falls back cleanly without replica set", async () => {
    const first = await recordVerifiedGoalEvents(userIdA, goalIdA, [
      {
        sourceEventId: "cf:sub:1001",
        occurredAt: new Date("2026-12-26T20:00:00.000Z"), // 2026-12-27 in Asia/Kolkata
        contribution: 1,
        metadata: { problemKey: "2050_A" },
      },
      {
        sourceEventId: "cf:sub:1002",
        occurredAt: new Date("2026-12-26T10:00:00.000Z"), // 2026-12-26 in Asia/Kolkata
        contribution: 2,
        metadata: { problemKey: "2050_B" },
      },
    ]);

    assert.equal(first.insertedCount, 2);
    assert.equal(first.duplicateSkippedCount, 0);
    assert.equal(first.currentProgress, 3);
    assert.equal(eventStore.get(`${goalIdA}:cf:sub:1001`).eventDate, "2026-12-27");
    assert.equal(eventStore.get(`${goalIdA}:cf:sub:1002`).eventDate, "2026-12-26");

    // Re-ingest overlapping batch with duplicate + 1 genuinely new event
    const replay = await recordVerifiedGoalEvents(userIdA, goalIdA, [
      { sourceEventId: "cf:sub:1001", eventDate: "2026-12-27", contribution: 1 },
      { sourceEventId: "cf:sub:1002", eventDate: "2026-12-26", contribution: 2 },
      { sourceEventId: "cf:sub:1003", eventDate: "2026-12-27", contribution: 12 },
    ]);

    assert.equal(replay.insertedCount, 1);
    assert.equal(replay.duplicateSkippedCount, 2);
    assert.equal(replay.currentProgress, 15);
    assert.equal(replay.percentage, 100);
    assert.equal(replay.status, "completed");
    assert.ok(goalDoc.completedAt instanceof Date);
  });

  it("rebuilds corrupted cached currentProgress accurately from verified GoalEvents", async () => {
    await recordVerifiedGoalEvents(userIdA, goalIdA, [
      { sourceEventId: "cf:sub:2001", eventDate: "2026-12-26", contribution: 4 },
    ]);
    // Corrupt cached value on UserGoal
    goalDoc.currentProgress = 999;

    const rebuilt = await rebuildGoalProgressFromEvents(userIdA, goalIdA, {
      snapshotDate: "2026-12-26",
    });

    assert.equal(rebuilt.currentProgress, 4);
    assert.equal(goalDoc.currentProgress, 4);
    assert.equal(progressStore.get(`${goalIdA}:2026-12-26`).progressValue, 4);
  });

  it("denies access when another user tries to read or mutate a goal", async () => {
    const crossUserGoal = await getOwnedGoal(userIdB, goalIdA);
    assert.equal(crossUserGoal, null);

    await assert.rejects(
      () =>
        recordVerifiedGoalEvents(userIdB, goalIdA, [
          { sourceEventId: "cf:sub:9999", eventDate: "2026-12-26", contribution: 1 },
        ]),
      /Goal not found for user/
    );
  });

  it("rethrows non-transaction errors inside runWithTransactionIfSupported", async () => {
    await assert.rejects(
      () =>
        runWithTransactionIfSupported(async () => {
          throw new Error("Simulated write failure");
        }),
      /Simulated write failure/
    );
  });
});
