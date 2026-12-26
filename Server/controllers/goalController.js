import {
  cancelGoalForUser,
  createGoalForUser,
  deleteGoalForUser,
  getGoalDetailsForUser,
  listAvailableMetrics,
  listConnectedPlatformsSummary,
  listGoalsForUser,
  reconcileUserGoals,
  updateGoalForUser,
} from "../services/goalService.js";
import {
  listUserNotifications,
  markAllNotificationsRead,
  markNotificationRead,
} from "../services/goalNotificationService.js";

/**
 * GET /api/goals/available-metrics
 */
export const getAvailableMetrics = async (req, res, next) => {
  try {
    const metrics = listAvailableMetrics(req.user);
    const connectedPlatforms = listConnectedPlatformsSummary(req.user);
    return res.status(200).json({
      success: true,
      metrics,
      connectedPlatforms,
    });
  } catch (err) {
    return next(err);
  }
};

/**
 * POST /api/goals
 */
export const createGoal = async (req, res, next) => {
  try {
    const goal = await createGoalForUser(req.user, req.body);
    return res.status(201).json({
      success: true,
      goal,
    });
  } catch (err) {
    return next(err);
  }
};

/**
 * GET /api/goals?status=&platform=
 */
export const getGoals = async (req, res, next) => {
  try {
    const goals = await listGoalsForUser(req.user, {
      status: req.query.status,
      platform: req.query.platform,
    });
    return res.status(200).json({
      success: true,
      goals,
    });
  } catch (err) {
    return next(err);
  }
};

/**
 * GET /api/goals/:goalId
 */
export const getGoalById = async (req, res, next) => {
  try {
    const details = await getGoalDetailsForUser(req.user, req.params.goalId);
    return res.status(200).json({
      success: true,
      ...details,
    });
  } catch (err) {
    return next(err);
  }
};

/**
 * PATCH /api/goals/:goalId
 */
export const updateGoal = async (req, res, next) => {
  try {
    const goal = await updateGoalForUser(req.user, req.params.goalId, req.body);
    return res.status(200).json({
      success: true,
      goal,
    });
  } catch (err) {
    return next(err);
  }
};

/**
 * PATCH /api/goals/:goalId/cancel
 */
export const cancelGoal = async (req, res, next) => {
  try {
    const goal = await cancelGoalForUser(req.user, req.params.goalId);
    return res.status(200).json({
      success: true,
      goal,
    });
  } catch (err) {
    return next(err);
  }
};

/**
 * DELETE /api/goals/:goalId
 */
export const deleteGoal = async (req, res, next) => {
  try {
    const result = await deleteGoalForUser(req.user, req.params.goalId);
    return res.status(200).json({
      success: true,
      ...result,
    });
  } catch (err) {
    return next(err);
  }
};

/**
 * POST /api/goals/reconcile
 */
export const reconcileGoals = async (req, res, next) => {
  try {
    const summary = await reconcileUserGoals(req.user);
    return res.status(200).json({
      success: true,
      ...summary,
    });
  } catch (err) {
    return next(err);
  }
};

/**
 * GET /api/goals/notifications
 */
export const getGoalNotifications = async (req, res, next) => {
  try {
    const result = await listUserNotifications(req.user._id, {
      limit: req.query.limit,
    });
    return res.status(200).json({
      success: true,
      ...result,
    });
  } catch (err) {
    return next(err);
  }
};

/**
 * PATCH /api/goals/notifications/read-all
 */
export const readAllGoalNotifications = async (req, res, next) => {
  try {
    const result = await markAllNotificationsRead(req.user._id);
    return res.status(200).json({
      success: true,
      ...result,
    });
  } catch (err) {
    return next(err);
  }
};

/**
 * PATCH /api/goals/notifications/:notificationId/read
 */
export const readOneGoalNotification = async (req, res, next) => {
  try {
    const notification = await markNotificationRead(
      req.user._id,
      req.params.notificationId
    );
    return res.status(200).json({
      success: true,
      notification,
    });
  } catch (err) {
    return next(err);
  }
};
