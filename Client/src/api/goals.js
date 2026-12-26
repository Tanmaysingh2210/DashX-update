import api from "./axios";

/**
 * Goal API helpers backed by DashX's authenticated Axios client.
 */

export const fetchAvailableGoalMetrics = async () => {
  const { data } = await api.get("/api/goals/available-metrics");
  return {
    metrics: data.metrics || [],
    connectedPlatforms: data.connectedPlatforms || [],
  };
};

export const fetchGoals = async (filters = {}) => {
  const params = {};
  if (filters.status) params.status = filters.status;
  if (filters.platform) params.platform = filters.platform;
  const { data } = await api.get("/api/goals", { params });
  return data.goals || [];
};

export const fetchGoalById = async (goalId) => {
  const { data } = await api.get(`/api/goals/${goalId}`);
  return data;
};

export const createGoal = async (payload) => {
  const { data } = await api.post("/api/goals", payload);
  return data.goal;
};

export const cancelGoal = async (goalId) => {
  const { data } = await api.patch(`/api/goals/${goalId}/cancel`);
  return data.goal;
};

export const deleteGoal = async (goalId) => {
  const { data } = await api.delete(`/api/goals/${goalId}`);
  return data;
};

export const fetchGoalNotifications = async (limit = 20) => {
  const { data } = await api.get("/api/goals/notifications", { params: { limit } });
  return {
    notifications: data.notifications || [],
    unreadCount: data.unreadCount || 0,
  };
};

export const markGoalNotificationRead = async (notificationId) => {
  const { data } = await api.patch(`/api/goals/notifications/${notificationId}/read`);
  return data.notification;
};

export const markAllGoalNotificationsRead = async () => {
  const { data } = await api.patch("/api/goals/notifications/read-all");
  return data;
};
