import { Schema, model, Types } from "mongoose";
import { GOAL_PLATFORMS, getGoalMetric } from "../config/goalMetrics.js";
import { isValidDateKey } from "../utils/goalTimezone.js";

const MAX_METADATA_KEYS = 12;
const MAX_METADATA_BYTES = 1024;
const FORBIDDEN_RAW_RESPONSE_KEYS = new Set([
  "submissionCalendar",
  "ratingHistory",
  "submissions",
  "rawResponse",
  "sourceCode",
  "html",
  "weeks",
]);

const validateCompactMetadata = (value) => {
  if (value === undefined || value === null) return true;
  if (typeof value !== "object" || Array.isArray(value)) return false;

  const keys = Object.keys(value);
  if (keys.length > MAX_METADATA_KEYS) return false;
  for (const key of keys) {
    if (FORBIDDEN_RAW_RESPONSE_KEYS.has(key)) return false;
    if (Array.isArray(value[key]) && value[key].length > 10) return false;
  }

  try {
    return JSON.stringify(value).length <= MAX_METADATA_BYTES;
  } catch {
    return false;
  }
};

const goalEventSchema = new Schema(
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
    platform: {
      type: String,
      required: true,
      enum: {
        values: GOAL_PLATFORMS,
        message: "Unsupported goal event platform: {VALUE}.",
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
          `Event metric "${props.value}" is invalid or does not match platform.`,
      },
    },
    sourceEventId: {
      type: String,
      required: true,
      trim: true,
      minlength: [1, "sourceEventId cannot be empty."],
      maxlength: [200, "sourceEventId cannot exceed 200 characters."],
    },
    // Calendar date "YYYY-MM-DD" evaluated in the owning goal's IANA timezone
    eventDate: {
      type: String,
      required: true,
      validate: {
        validator: isValidDateKey,
        message: (props) =>
          `eventDate "${props.value}" must be a valid YYYY-MM-DD calendar date.`,
      },
    },
    contribution: {
      type: Number,
      required: true,
      min: [0, "contribution cannot be negative."],
      validate: {
        validator: Number.isFinite,
        message: "contribution must be a finite number.",
      },
    },
    metadata: {
      type: Schema.Types.Mixed,
      default: {},
      validate: {
        validator: validateCompactMetadata,
        message:
          "metadata must be a compact plain object (<= 1KB) without raw platform payloads.",
      },
    },
  },
  {
    timestamps: { createdAt: true, updatedAt: false },
  }
);

// Guarantees the same verified source event can never be counted twice for the same goal
goalEventSchema.index({ goalId: 1, sourceEventId: 1 }, { unique: true });

// Supports user-isolated progress rebuilds and chronological goal event lookups
goalEventSchema.index({ userId: 1, goalId: 1, eventDate: 1 });

export default model("GoalEvent", goalEventSchema);
