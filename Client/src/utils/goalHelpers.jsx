import {
  GitHubIcon,
  LeetCodeIcon,
  TargetIcon,
  TryHackMeIcon,
} from "../components/Icons";
import { CodeforcesIcon } from "../components/CodeforcesIcon";

export const PLATFORM_META = {
  github: { name: "GitHub", accent: "secondary", Icon: GitHubIcon },
  leetcode: { name: "LeetCode", accent: "tertiary", Icon: LeetCodeIcon },
  codeforces: { name: "Codeforces", accent: "primary", Icon: CodeforcesIcon },
  tryhackme: { name: "TryHackMe", accent: "danger", Icon: TryHackMeIcon },
};

export const getPlatformMeta = (platform) =>
  PLATFORM_META[platform] || {
    name: platform || "Platform",
    accent: "primary",
    Icon: TargetIcon,
  };

export const formatGoalDateKey = (dateKey, includeYear = true) => {
  if (!dateKey || typeof dateKey !== "string") return "—";
  const parts = dateKey.split("-").map(Number);
  if (parts.length !== 3 || parts.some(Number.isNaN)) return dateKey;
  const [y, m, d] = parts;
  return new Date(Date.UTC(y, m - 1, d)).toLocaleDateString("en-US", {
    month: "long",
    day: "numeric",
    ...(includeYear && { year: "numeric" }),
    timeZone: "UTC",
  });
};

export const formatShortDateKey = (dateKey) => {
  if (!dateKey || typeof dateKey !== "string") return "—";
  const parts = dateKey.split("-").map(Number);
  if (parts.length !== 3 || parts.some(Number.isNaN)) return dateKey;
  const [y, m, d] = parts;
  return new Date(Date.UTC(y, m - 1, d)).toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    timeZone: "UTC",
  });
};

export const isApproachingDeadline = (goal) => {
  if (!goal || goal.status !== "active" || goal.deadlineInfo?.isExpired) return false;
  const days = goal.deadlineInfo?.daysRemaining;
  return typeof days === "number" && days <= 5;
};

export const formatEventSourceLabel = (event) => {
  const meta = event?.metadata || {};
  if (meta.problemKey) return `Problem ${meta.problemKey}`;
  if (meta.contestId) return `Contest #${meta.contestId}`;
  if (meta.contestTitle) return meta.contestTitle;
  if (meta.utcDate) return `UTC day ${meta.utcDate}`;
  if (meta.streakLength) return `${meta.streakLength}-day streak`;
  if (meta.source === "platformStats" && meta.total != null) return `Account total: ${meta.total}`;
  if (meta.source === "rating" && meta.value != null) return `Rating ${meta.value}`;
  return event?.sourceEventId || "Verified event";
};
