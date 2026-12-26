import { Schema, model, Types } from "mongoose";

export const NOTIFICATION_EVENT_TYPES = Object.freeze([
  "goal_created",
  "goal_completed",
  "goal_deadline_approaching",
  "goal_behind_pace",
  "goal_failed",
  "goal_cancelled",
]);

export const NOTIFICATION_STATUSES = Object.freeze([
  "pending",
  "delivered",
  "failed",
  "suppressed",
]);

const goalNotificationSchema = new Schema(
  {
    userId: {
      type: Types.ObjectId,
      ref: "User",
      required: true,
    },
    goalId: {
      type: Types.ObjectId,
      ref: "UserGoal",
      required: true,
    },
    eventType: {
      type: String,
      required: true,
      enum: NOTIFICATION_EVENT_TYPES,
    },
    idempotencyKey: {
      type: String,
      required: true,
      trim: true,
      maxlength: 200,
    },
    channel: {
      type: String,
      enum: ["in_app", "webhook"],
      default: "in_app",
    },
    title: {
      type: String,
      required: true,
      trim: true,
      maxlength: 160,
    },
    message: {
      type: String,
      required: true,
      trim: true,
      maxlength: 600,
    },
    progressSnapshot: {
      currentProgress: { type: Number, default: 0 },
      targetValue: { type: Number, default: 0 },
      remainingTarget: { type: Number, default: 0 },
      unit: { type: String, default: "" },
    },
    deliveryStatus: {
      type: String,
      required: true,
      enum: NOTIFICATION_STATUSES,
      default: "pending",
    },
    suppressionReason: {
      type: String,
      default: null,
    },
    attempts: {
      type: Number,
      default: 0,
      min: 0,
    },
    maxAttempts: {
      type: Number,
      default: 3,
      min: 1,
    },
    lastError: {
      type: String,
      default: null,
    },
    nextRetryAt: {
      type: Date,
      default: null,
    },
    deliveredAt: {
      type: Date,
      default: null,
    },
    readAt: {
      type: Date,
      default: null,
    },
  },
  {
    timestamps: true,
  }
);

// Enforces once-per-event / once-per-reminder-window delivery semantics
goalNotificationSchema.index({ idempotencyKey: 1 }, { unique: true });

// Fast per-user inbox & unread badge queries
goalNotificationSchema.index({ userId: 1, deliveryStatus: 1, readAt: 1, createdAt: -1 });

// Supports retry sweeps on failed deliveries
goalNotificationSchema.index({ deliveryStatus: 1, nextRetryAt: 1 });

export default model("GoalNotification", goalNotificationSchema);
