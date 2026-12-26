import { Types } from "mongoose";
import UserGoal from "../models/UserGoal.js";
import GoalEvent from "../models/GoalEvent.js";
import GoalProgress from "../models/GoalProgress.js";
import { toDateKeyInTimezone } from "../utils/goalTimezone.js";
import { runWithTransactionIfSupported } from "../utils/mongoTransactions.js";

const toObjectId = (id) => (id instanceof Types.ObjectId ? id : new Types.ObjectId(id));

const computePercentage = (progressValue, targetValue) => {
  if (!Number.isFinite(targetValue) || targetValue <= 0) return 0;
  return Math.min(100, Math.max(0, Math.round((progressValue / targetValue) * 10000) / 100));
};

/**
 * Loads a goal strictly scoped to its owning user.
 */
export const getOwnedGoal = async (userId, goalId, session = null) => {
  return UserGoal.findOne({
    _id: toObjectId(goalId),
    userId: toObjectId(userId),
    deletedAt: null,
  })
    .session(session)
    .lean();
};

/**
 * Loads GoalProgress chart history strictly scoped to the owning user.
 */
export const getOwnedGoalProgressHistory = async (userId, goalId) => {
  return GoalProgress.find({ userId: toObjectId(userId), goalId: toObjectId(goalId) })
    .sort({ date: 1 })
    .lean();
};

/**
 * Rebuilds a goal's cached `currentProgress`, completion state, and daily GoalProgress
 * snapshot directly from verified GoalEvent records inside an optional session.
 */
export const rebuildGoalProgressFromEvents = async (
  userId,
  goalId,
  { snapshotDate = null, session = null } = {}
) => {
  const userObjId = toObjectId(userId);
  const goalObjId = toObjectId(goalId);

  const goal = await UserGoal.findOne({
    _id: goalObjId,
    userId: userObjId,
    deletedAt: null,
  }).session(session);
  if (!goal) {
    const err = new Error("Goal not found for user.");
    err.statusCode = 404;
    throw err;
  }

  // Terminal goals (completed, failed, cancelled) keep their final progress and records immutable
  if (goal.status !== "active") {
    return {
      goalId: goal._id,
      currentProgress: Number(goal.currentProgress || 0),
      targetValue: goal.targetValue,
      percentage: computePercentage(Number(goal.currentProgress || 0), goal.targetValue),
      status: goal.status,
      snapshotDate: snapshotDate || toDateKeyInTimezone(new Date(), goal.timezone || "UTC"),
      immutable: true,
    };
  }

  const events = await GoalEvent.find({ userId: userObjId, goalId: goalObjId })
    .select("contribution eventDate")
    .session(session)
    .lean();

  const totalProgress = events.reduce((sum, ev) => sum + Number(ev.contribution || 0), 0);
  const effectiveDate =
    snapshotDate || toDateKeyInTimezone(new Date(), goal.timezone || "UTC");
  const percentage = computePercentage(totalProgress, goal.targetValue);

  goal.currentProgress = totalProgress;
  if (goal.status === "active" && totalProgress >= goal.targetValue) {
    goal.status = "completed";
    goal.completedAt = goal.completedAt || new Date();
  }
  await goal.save(session ? { session } : {});

  await GoalProgress.findOneAndUpdate(
    { goalId: goalObjId, date: effectiveDate },
    {
      $set: {
        userId: userObjId,
        progressValue: totalProgress,
        targetValue: goal.targetValue,
        percentage,
      },
    },
    {
      upsert: true,
      runValidators: true,
      returnDocument: "after",
      ...(session && { session }),
    }
  );

  return {
    goalId: goal._id,
    currentProgress: totalProgress,
    targetValue: goal.targetValue,
    percentage,
    status: goal.status,
    snapshotDate: effectiveDate,
  };
};

/**
 * Atomically records verified events for an owned goal, ignoring duplicates by
 * `(goalId, sourceEventId)`, and rebuilds cached progress + today's snapshot.
 */
export const recordVerifiedGoalEvents = async (userId, goalId, rawEvents = []) => {
  const userObjId = toObjectId(userId);
  const goalObjId = toObjectId(goalId);

  return runWithTransactionIfSupported(async (session) => {
    const goal = await UserGoal.findOne({
      _id: goalObjId,
      userId: userObjId,
      deletedAt: null,
    })
      .session(session)
      .lean();

    if (!goal) {
      const err = new Error("Goal not found for user.");
      err.statusCode = 404;
      throw err;
    }

    if (goal.status !== "active") {
      return {
        insertedCount: 0,
        duplicateSkippedCount: 0,
        goalId: goal._id,
        currentProgress: Number(goal.currentProgress || 0),
        targetValue: goal.targetValue,
        percentage: computePercentage(Number(goal.currentProgress || 0), goal.targetValue),
        status: goal.status,
        immutable: true,
      };
    }

    const dedupedBySourceId = new Map();
    for (const ev of rawEvents) {
      if (!ev || !ev.sourceEventId) continue;
      if (!dedupedBySourceId.has(ev.sourceEventId)) {
        dedupedBySourceId.set(ev.sourceEventId, ev);
      }
    }

    let insertedCount = 0;

    if (dedupedBySourceId.size > 0) {
      const candidateDocs = [];
      for (const ev of dedupedBySourceId.values()) {
        const eventDate =
          ev.eventDate || toDateKeyInTimezone(ev.occurredAt || new Date(), goal.timezone);

        const doc = new GoalEvent({
          userId: userObjId,
          goalId: goalObjId,
          platform: goal.platform,
          metric: goal.metric,
          sourceEventId: ev.sourceEventId,
          eventDate,
          contribution: ev.contribution,
          metadata: ev.metadata || {},
        });
        await doc.validate();
        candidateDocs.push(doc.toObject());
      }

      const bulkOps = candidateDocs.map((doc) => ({
        updateOne: {
          filter: { goalId: goalObjId, sourceEventId: doc.sourceEventId },
          update: {
            $setOnInsert: {
              userId: doc.userId,
              goalId: doc.goalId,
              platform: doc.platform,
              metric: doc.metric,
              sourceEventId: doc.sourceEventId,
              eventDate: doc.eventDate,
              contribution: doc.contribution,
              metadata: doc.metadata,
            },
          },
          upsert: true,
        },
      }));

      const result = await GoalEvent.bulkWrite(bulkOps, {
        ordered: false,
        ...(session && { session }),
      });
      insertedCount = result.upsertedCount || 0;
    }

    const rebuilt = await rebuildGoalProgressFromEvents(userObjId, goalObjId, {
      session,
    });

    return {
      insertedCount,
      duplicateSkippedCount: dedupedBySourceId.size - insertedCount,
      ...rebuilt,
    };
  });
};
