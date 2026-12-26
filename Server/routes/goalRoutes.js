import express from "express";
import { verifyToken } from "../middleware/verifyToken.js";
import {
  cancelGoal,
  createGoal,
  deleteGoal,
  getAvailableMetrics,
  getGoalById,
  getGoalNotifications,
  getGoals,
  readAllGoalNotifications,
  readOneGoalNotification,
  reconcileGoals,
  updateGoal,
} from "../controllers/goalController.js";

const router = express.Router();

// All Custom Goal endpoints require an authenticated user
router.use(verifyToken);

// Must come before /:goalId so static routes are never treated as a goalId
router.get("/available-metrics", getAvailableMetrics);
router.get("/notifications", getGoalNotifications);
router.patch("/notifications/read-all", readAllGoalNotifications);
router.patch("/notifications/:notificationId/read", readOneGoalNotification);
router.post("/reconcile", reconcileGoals);

router.post("/", createGoal);
router.get("/", getGoals);
router.get("/:goalId", getGoalById);
router.patch("/:goalId", updateGoal);
router.patch("/:goalId/cancel", cancelGoal);
router.delete("/:goalId", deleteGoal);

export default router;
