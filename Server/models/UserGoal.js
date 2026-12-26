import { Schema, model, Types } from "mongoose";
import {
  GOAL_PLATFORMS,
  GOAL_STATUSES,
  getGoalMetric,
  validateGoalMetricTarget,
} from "../config/goalMetrics.js";
import { isValidIanaTimezone } from "../utils/goalTimezone.js";

const userGoalSchema = new Schema(
  {
    userId: {
      type: Types.ObjectId,
      ref: "User",
      required: true,
    },
    title: {
      type: String,
      required: true,
      trim: true,
      minlength: [2, "Goal title must be at least 2 characters."],
      maxlength: [120, "Goal title cannot exceed 120 characters."],
    },
    platform: {
      type: String,
      required: true,
      enum: {
        values: GOAL_PLATFORMS,
        message: "Unsupported goal platform: {VALUE}.",
      },
    },
    metric: {
      type: String,
      required: true,
      trim: true,
      validate: {
        validator: function (metricKey) {
          const def = getGoalMetric(metricKey);
          if (!def || !def.supported) return false;
          const platform =
            typeof this.get === "function" ? this.get("platform") : this.platform;
          return !platform || def.platform === platform;
        },
        message: (props) =>
          `Metric "${props.value}" is not supported or does not match the selected platform.`,
      },
    },
    targetValue: {
      type: Number,
      required: true,
      validate: {
        validator: function (value) {
          const platform =
            typeof this.get === "function" ? this.get("platform") : this.platform;
          const metric =
            typeof this.get === "function" ? this.get("metric") : this.metric;
          if (!platform || !metric) {
            return Number.isInteger(value) && value >= 1;
          }
          return validateGoalMetricTarget(platform, metric, value).valid;
        },
        message: (props) =>
          `targetValue (${props.value}) is outside the valid integer bounds for this metric.`,
      },
    },
    startDate: {
      type: Date,
      required: true,
      validate: {
        validator: (d) => d instanceof Date && !Number.isNaN(d.getTime()),
        message: "startDate must be a valid date.",
      },
    },
    deadline: {
      type: Date,
      required: true,
      validate: {
        validator: function (d) {
          if (!(d instanceof Date) || Number.isNaN(d.getTime())) return false;
          const start =
            typeof this.get === "function" ? this.get("startDate") : this.startDate;
          if (!(start instanceof Date) || Number.isNaN(start.getTime())) return true;
          return d.getTime() > start.getTime();
        },
        message: "deadline must be strictly after startDate.",
      },
    },
    timezone: {
      type: String,
      required: true,
      default: "UTC",
      trim: true,
      validate: {
        validator: isValidIanaTimezone,
        message: (props) => `Invalid IANA timezone "${props.value}".`,
      },
    },
    status: {
      type: String,
      required: true,
      enum: {
        values: GOAL_STATUSES,
        message: "Invalid goal status: {VALUE}.",
      },
      default: "active",
    },
    // Derived cache for fast reads — GoalEvent records are the source of truth
    currentProgress: {
      type: Number,
      required: true,
      default: 0,
      min: [0, "currentProgress cannot be negative."],
      validate: {
        validator: Number.isFinite,
        message: "currentProgress must be a finite number.",
      },
    },
    completedAt: {
      type: Date,
      default: null,
    },
    // Initial snapshot captured at goal creation for cumulative delta metrics
    baselineValue: {
      type: Number,
      default: null,
    },
    // Soft-delete timestamp preserves GoalEvent/GoalProgress audit records
    deletedAt: {
      type: Date,
      default: null,
    },
  },
  {
    timestamps: true,
  }
);

// User and status (e.g. list active/completed goals on a user's dashboard)
userGoalSchema.index({ userId: 1, status: 1 });

// User and creation date (newest-first goal feeds)
userGoalSchema.index({ userId: 1, createdAt: -1 });

// Active goals and deadline (efficient deadline sweep / expiry checks)
userGoalSchema.index({ status: 1, deadline: 1 });

export default model("UserGoal", userGoalSchema);
