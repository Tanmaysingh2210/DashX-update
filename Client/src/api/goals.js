import api from "./axios";

/**
 * Goal API helpers backed by DashX's authenticated Axios client.
 */

let cachedCatalogue = null;
let cachedCatalogueKey = null;
let inFlightCataloguePromise = null;
let inFlightCatalogueKey = null;

export const getGoalPlatformCacheKey = (user) => {
  if (!user) return "";
  return [
    user._id || user.id || "",
    user.githubUsername || "",
    user.leetcodeUsername || "",
    user.codeforcesHandle || "",
    user.tryhackmeUsername || "",
    user.tryhackmeUserId || "",
  ].join("|");
};

export const getCachedAvailableGoalMetrics = (cacheKey = "") => {
  if (!cachedCatalogue) return null;
  if (cacheKey && cachedCatalogueKey && cachedCatalogueKey !== cacheKey) {
    return null;
  }
  return cachedCatalogue;
};

export const fetchAvailableGoalMetrics = async ({ cacheKey = "", force = false } = {}) => {
  if (!force) {
    const existing = getCachedAvailableGoalMetrics(cacheKey);
    if (existing) return existing;
    if (inFlightCataloguePromise && inFlightCatalogueKey === cacheKey) {
      return inFlightCataloguePromise;
    }
  }

  const reqPromise = api
    .get("/api/goals/available-metrics")
    .then(({ data }) => {
      const result = {
        metrics: data.metrics || [],
        connectedPlatforms: data.connectedPlatforms || [],
      };
      cachedCatalogue = result;
      cachedCatalogueKey = cacheKey || null;
      return result;
    })
    .finally(() => {
      if (inFlightCataloguePromise === reqPromise) {
        inFlightCataloguePromise = null;
        inFlightCatalogueKey = null;
      }
    });

  inFlightCataloguePromise = reqPromise;
  inFlightCatalogueKey = cacheKey;
  return reqPromise;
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
