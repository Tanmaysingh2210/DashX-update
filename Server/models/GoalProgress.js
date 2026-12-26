import { Schema, model, Types } from "mongoose";
import { isValidDateKey } from "../utils/goalTimezone.js";

const goalProgressSchema = new Schema(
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
    // Calendar date "YYYY-MM-DD" evaluated in the owning goal's IANA timezone
    date: {
      type: String,
      required: true,
      validate: {
        validator: isValidDateKey,
        message: (props) =>
          `date "${props.value}" must be a valid YYYY-MM-DD calendar date.`,
      },
    },
    progressValue: {
      type: Number,
      required: true,
      min: [0, "progressValue cannot be negative."],
      validate: {
        validator: Number.isFinite,
        message: "progressValue must be a finite number.",
      },
    },
    targetValue: {
      type: Number,
      required: true,
      min: [1, "targetValue must be at least 1."],
      validate: {
        validator: Number.isFinite,
        message: "targetValue must be a finite number.",
      },
    },
    percentage: {
      type: Number,
      required: true,
      min: [0, "percentage cannot be negative."],
      max: [100, "percentage cannot exceed 100."],
      validate: {
        validator: Number.isFinite,
        message: "percentage must be a finite number.",
      },
    },
  },
  {
    timestamps: { createdAt: true, updatedAt: false },
  }
);

// One daily progress snapshot per goal
goalProgressSchema.index({ goalId: 1, date: 1 }, { unique: true });

// User-scoped historical progress queries for charts
goalProgressSchema.index({ userId: 1, goalId: 1, date: 1 });

export default model("GoalProgress", goalProgressSchema);
