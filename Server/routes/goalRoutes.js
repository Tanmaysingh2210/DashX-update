import express from "express";
import { verifyToken } from "../middleware/verifyToken.js";
import {
  cancelGoal,
  createGoal,
  deleteGoal,
  getAvailableMetrics,
  getGoalById,
  getGoals,
  updateGoal,
} from "../controllers/goalController.js";

const router = express.Router();

// All Custom Goal endpoints require an authenticated user
router.use(verifyToken);

// Must come before /:goalId so "available-metrics" is never treated as a goalId
router.get("/available-metrics", getAvailableMetrics);

router.post("/", createGoal);
router.get("/", getGoals);
router.get("/:goalId", getGoalById);
router.patch("/:goalId", updateGoal);
router.patch("/:goalId/cancel", cancelGoal);
router.delete("/:goalId", deleteGoal);

export default router;
