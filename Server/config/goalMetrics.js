/**
 * Central Custom Goal Metric Catalogue for DashX.
 *
 * Keeps metric definitions, platform eligibility, target bounds, and calculation
 * modes decoupled from Mongoose schemas and goal orchestration logic.
 * Only metrics with `supported: true` can be used in active user goals.
 */

export const GOAL_PLATFORMS = Object.freeze([
  "github",
  "leetcode",
  "codeforces",
  "tryhackme",
]);

export const GOAL_STATUSES = Object.freeze([
  "active",
  "completed",
  "failed",
  "cancelled",
]);

const CATALOGUE_ENTRIES = [
  // ── GitHub (verified via githubService.js) ──────────────────────────────────
  {
    key: "github_active_days",
    platform: "github",
    displayName: "GitHub Active Days",
    description: "Days with at least 1 recorded GitHub contribution before the deadline.",
    countingRule: "Counts each UTC calendar day with at least 1 contribution on your GitHub contribution calendar.",
    limitations: "Evaluated on UTC day boundaries across public GitHub activity (commits, PRs, issues, reviews combined).",
    previewPhrase: "be active on GitHub for {target} {unit}",
    unit: "days",
    minTarget: 1,
    maxTarget: 365,
    calculationMode: "activity_active_days",
    dataSource: "Activity.githubCount",
    supportStatus: "supported",
    supported: true,
    requiresBaseline: false,
    supportsBackdatedStart: true,
  },
  {
    key: "github_contributions",
    platform: "github",
    displayName: "GitHub Contributions",
    description: "Total GitHub contributions (commits, PRs, issues, reviews combined) in the goal window.",
    countingRule: "Sums every contribution recorded in your GitHub contribution calendar between your start date and deadline.",
    limitations: "Combines commits, pull requests, issues, and reviews into a single daily count on UTC dates.",
    previewPhrase: "log {target} GitHub {unit}",
    unit: "contributions",
    minTarget: 1,
    maxTarget: 10000,
    calculationMode: "activity_sum",
    dataSource: "Activity.githubCount",
    supportStatus: "supported",
    supported: true,
    requiresBaseline: false,
    supportsBackdatedStart: true,
  },
  {
    key: "github_streak",
    platform: "github",
    displayName: "GitHub Consistency Streak",
    description: "Consecutive calendar days with GitHub contributions inside the goal window.",
    countingRule: "Tracks your longest unbroken run of consecutive UTC days with at least 1 GitHub contribution.",
    limitations: "Missing a single UTC day resets the active streak inside the goal window.",
    previewPhrase: "maintain a {target}-day GitHub streak",
    unit: "days",
    minTarget: 2,
    maxTarget: 365,
    calculationMode: "activity_streak",
    dataSource: "Activity.githubCount",
    supportStatus: "supported",
    supported: true,
    requiresBaseline: false,
    supportsBackdatedStart: true,
  },
  {
    key: "github_public_repos_delta",
    platform: "github",
    displayName: "New Public Repositories",
    description: "Net increase in public GitHub repositories created after goal start.",
    countingRule: "Measures net new public GitHub repositories added above your baseline snapshot at goal creation.",
    limitations: "Starts from your current repository count today and cannot be backdated; deleting a repo lowers net gain.",
    previewPhrase: "create {target} new public GitHub {unit}",
    unit: "repos",
    minTarget: 1,
    maxTarget: 500,
    calculationMode: "stats_delta",
    dataSource: "User.platformStats.github.publicRepos",
    supportStatus: "supported",
    supported: true,
    requiresBaseline: true,
    supportsBackdatedStart: false,
  },

  // ── LeetCode (verified via leetcodeService.js) ──────────────────────────────
  {
    key: "leetcode_unique_solved_delta",
    platform: "leetcode",
    displayName: "LeetCode Problems Solved",
    description: "Net increase in unique accepted LeetCode problems solved from goal start.",
    countingRule: "Unique accepted LeetCode problems — each problem is counted once, even if you submit it multiple times.",
    limitations: "Measures new unique solves from your current baseline forward; past dates before today cannot be tracked.",
    previewPhrase: "solve {target} unique LeetCode {unit}",
    unit: "problems",
    minTarget: 1,
    maxTarget: 3000,
    calculationMode: "stats_delta",
    dataSource: "User.platformStats.leetcode.totalSolved",
    supportStatus: "supported",
    supported: true,
    requiresBaseline: true,
    supportsBackdatedStart: false,
  },
  {
    key: "leetcode_easy_solved_delta",
    platform: "leetcode",
    displayName: "LeetCode Easy Problems",
    description: "Net increase in unique Easy LeetCode problems solved from goal start.",
    countingRule: "Unique accepted Easy LeetCode problems — each Easy problem is counted once above your start baseline.",
    limitations: "Tracks forward progress from today onward; earlier solves cannot be attributed retroactively.",
    previewPhrase: "solve {target} unique Easy LeetCode {unit}",
    unit: "problems",
    minTarget: 1,
    maxTarget: 1000,
    calculationMode: "stats_delta",
    dataSource: "User.platformStats.leetcode.easy",
    supportStatus: "supported",
    supported: true,
    requiresBaseline: true,
    supportsBackdatedStart: false,
  },
  {
    key: "leetcode_medium_solved_delta",
    platform: "leetcode",
    displayName: "LeetCode Medium Problems",
    description: "Net increase in unique Medium LeetCode problems solved from goal start.",
    countingRule: "Unique accepted Medium LeetCode problems — each Medium problem is counted once above your start baseline.",
    limitations: "Tracks forward progress from today onward; earlier solves cannot be attributed retroactively.",
    previewPhrase: "solve {target} unique Medium LeetCode {unit}",
    unit: "problems",
    minTarget: 1,
    maxTarget: 2000,
    calculationMode: "stats_delta",
    dataSource: "User.platformStats.leetcode.medium",
    supportStatus: "supported",
    supported: true,
    requiresBaseline: true,
    supportsBackdatedStart: false,
  },
  {
    key: "leetcode_hard_solved_delta",
    platform: "leetcode",
    displayName: "LeetCode Hard Problems",
    description: "Net increase in unique Hard LeetCode problems solved from goal start.",
    countingRule: "Unique accepted Hard LeetCode problems — each Hard problem is counted once above your start baseline.",
    limitations: "Tracks forward progress from today onward; earlier solves cannot be attributed retroactively.",
    previewPhrase: "solve {target} unique Hard LeetCode {unit}",
    unit: "problems",
    minTarget: 1,
    maxTarget: 1000,
    calculationMode: "stats_delta",
    dataSource: "User.platformStats.leetcode.hard",
    supportStatus: "supported",
    supported: true,
    requiresBaseline: true,
    supportsBackdatedStart: false,
  },
  {
    key: "leetcode_active_days",
    platform: "leetcode",
    displayName: "LeetCode Active Days",
    description: "Days with at least 1 LeetCode submission attempt in the goal window.",
    countingRule: "Counts each UTC day where your LeetCode submission calendar records at least 1 submission attempt.",
    limitations: "Includes failed/wrong-answer attempts as active practice days, matching LeetCode's public calendar.",
    previewPhrase: "practice on LeetCode for {target} active {unit}",
    unit: "days",
    minTarget: 1,
    maxTarget: 365,
    calculationMode: "activity_active_days",
    dataSource: "Activity.leetcodeCount",
    supportStatus: "supported",
    supported: true,
    requiresBaseline: false,
    supportsBackdatedStart: true,
  },
  {
    key: "leetcode_submissions",
    platform: "leetcode",
    displayName: "LeetCode Submission Attempts",
    description: "Total LeetCode submission attempts (includes non-accepted attempts).",
    countingRule: "Sums every submission recorded on LeetCode's public submission calendar inside your date range.",
    limitations: "Counts total submission attempts (including Wrong Answer / TLE), not unique problems solved.",
    previewPhrase: "make {target} LeetCode {unit}",
    unit: "submissions",
    minTarget: 1,
    maxTarget: 10000,
    calculationMode: "activity_sum",
    dataSource: "Activity.leetcodeCount",
    supportStatus: "supported",
    supported: true,
    requiresBaseline: false,
    supportsBackdatedStart: true,
  },
  {
    key: "leetcode_contest_rating_target",
    platform: "leetcode",
    displayName: "LeetCode Contest Rating Target",
    description: "Reach or exceed a target LeetCode contest rating before the deadline.",
    countingRule: "Tracks your official LeetCode contest rating from rated contest standings against your target threshold.",
    limitations: "Updates only after LeetCode finalizes ratings for attended rated contests.",
    previewPhrase: "reach a LeetCode contest rating of {target}",
    unit: "rating",
    minTarget: 1200,
    maxTarget: 4000,
    calculationMode: "stats_threshold",
    dataSource: "User.platformStats.leetcode.rating",
    supportStatus: "supported",
    supported: true,
    requiresBaseline: false,
    supportsBackdatedStart: false,
  },
  {
    key: "leetcode_contests_attended",
    platform: "leetcode",
    displayName: "LeetCode Contests Attended",
    description: "Rated LeetCode contests attended within the goal window.",
    countingRule: "Counts attended rated LeetCode contests whose start time falls between your start date and deadline.",
    limitations: "Only rated contests visible in LeetCode's contest ranking history are counted.",
    previewPhrase: "compete in {target} rated LeetCode {unit}",
    unit: "contests",
    minTarget: 1,
    maxTarget: 100,
    calculationMode: "contest_history_count",
    dataSource: "User.leetcodeRatingHistory",
    supportStatus: "supported",
    supported: true,
    requiresBaseline: false,
    supportsBackdatedStart: true,
  },

  // ── Codeforces (verified via codeforcesService.js) ──────────────────────────
  {
    key: "codeforces_unique_solved_delta",
    platform: "codeforces",
    displayName: "Codeforces Unique Problems Solved",
    description: "Net increase in distinct Codeforces problems solved (verdict OK) from goal start.",
    countingRule: "Unique Codeforces problems with an OK verdict — multiple submissions or re-solving the same problem count once.",
    limitations: "Measures new distinct solves from your goal creation baseline forward; cannot be backdated.",
    previewPhrase: "solve {target} unique Codeforces {unit}",
    unit: "problems",
    minTarget: 1,
    maxTarget: 5000,
    calculationMode: "stats_delta",
    dataSource: "User.platformStats.codeforces.uniqueSolved",
    supportStatus: "supported",
    supported: true,
    requiresBaseline: true,
    supportsBackdatedStart: false,
  },
  {
    key: "codeforces_active_days",
    platform: "codeforces",
    displayName: "Codeforces Active Days",
    description: "Days with at least 1 Codeforces submission in the goal window.",
    countingRule: "Counts each UTC calendar day with at least 1 submission returned by the Codeforces status API.",
    limitations: "Any Codeforces submission on a day counts as active regardless of verdict.",
    previewPhrase: "be active on Codeforces for {target} {unit}",
    unit: "days",
    minTarget: 1,
    maxTarget: 365,
    calculationMode: "activity_active_days",
    dataSource: "Activity.codeforcesCount",
    supportStatus: "supported",
    supported: true,
    requiresBaseline: false,
    supportsBackdatedStart: true,
  },
  {
    key: "codeforces_submissions",
    platform: "codeforces",
    displayName: "Codeforces Submissions",
    description: "Total Codeforces submissions (all verdicts) logged in the goal window.",
    countingRule: "Sums every Codeforces submission recorded between your start date and deadline.",
    limitations: "Counts all submissions across all verdicts, not uniquely solved problems.",
    previewPhrase: "make {target} Codeforces {unit}",
    unit: "submissions",
    minTarget: 1,
    maxTarget: 10000,
    calculationMode: "activity_sum",
    dataSource: "Activity.codeforcesCount",
    supportStatus: "supported",
    supported: true,
    requiresBaseline: false,
    supportsBackdatedStart: true,
  },
  {
    key: "codeforces_rating_target",
    platform: "codeforces",
    displayName: "Codeforces Rating Target",
    description: "Reach or exceed a target Codeforces rating before the deadline.",
    countingRule: "Tracks your official Codeforces rating from user.info against your target rating.",
    limitations: "Updates only after rated Codeforces contests finish and standings finalize.",
    previewPhrase: "reach a Codeforces rating of {target}",
    unit: "rating",
    minTarget: 1,
    maxTarget: 4500,
    calculationMode: "stats_threshold",
    dataSource: "User.platformStats.codeforces.rating",
    supportStatus: "supported",
    supported: true,
    requiresBaseline: false,
    supportsBackdatedStart: false,
  },
  {
    key: "codeforces_contests_attended",
    platform: "codeforces",
    displayName: "Codeforces Rated Contests",
    description: "Rated Codeforces contests participated in within the goal window.",
    countingRule: "Counts rated Codeforces contests in user.rating history inside your goal window.",
    limitations: "Unrated rounds or virtual participations without rating updates are excluded.",
    previewPhrase: "compete in {target} rated Codeforces {unit}",
    unit: "contests",
    minTarget: 1,
    maxTarget: 100,
    calculationMode: "contest_history_count",
    dataSource: "CodeforcesProfile.ratingHistory",
    supportStatus: "supported",
    supported: true,
    requiresBaseline: false,
    supportsBackdatedStart: true,
  },

  // ── TryHackMe (disabled until reliable verification exists) ─────────────────
  {
    key: "tryhackme_rooms_completed",
    platform: "tryhackme",
    displayName: "TryHackMe Rooms Completed",
    description: "Requires reliable non-cooldown room-completion verification before enabling.",
    countingRule: "Unavailable until reliable TryHackMe room completion verification is implemented.",
    limitations: "TryHackMe's public API is rate-limited and lacks dated room-completion history.",
    previewPhrase: "complete {target} TryHackMe {unit}",
    unit: "rooms",
    minTarget: 1,
    maxTarget: 1000,
    calculationMode: "stats_delta",
    dataSource: "User.platformStats.tryhackme.roomsCompleted",
    supportStatus: "requires_integration",
    supported: false,
    requiresBaseline: true,
    supportsBackdatedStart: false,
  },
];

export const GOAL_METRICS = Object.freeze(
  Object.fromEntries(
    CATALOGUE_ENTRIES.map((entry) => [entry.key, Object.freeze(entry)])
  )
);

export const SUPPORTED_GOAL_METRIC_KEYS = Object.freeze(
  CATALOGUE_ENTRIES.filter((entry) => entry.supported).map((entry) => entry.key)
);

export const getGoalMetric = (metricKey) =>
  typeof metricKey === "string" ? GOAL_METRICS[metricKey] ?? null : null;

export const isSupportedGoalMetric = (metricKey) => {
  const def = getGoalMetric(metricKey);
  return Boolean(def && def.supported);
};

export const isUserConnectedToPlatform = (user, platform) => {
  if (!user) return false;
  switch (platform) {
    case "github":
      return Boolean(user.githubUsername);
    case "leetcode":
      return Boolean(user.leetcodeUsername);
    case "codeforces":
      return Boolean(user.codeforcesHandle);
    case "tryhackme":
      return Boolean(user.tryhackmeUsername && user.tryhackmeUserId);
    default:
      return false;
  }
};

export const getAvailableMetricsForUser = (user) =>
  CATALOGUE_ENTRIES.filter(
    (entry) => entry.supported && isUserConnectedToPlatform(user, entry.platform)
  );

export const validateGoalMetricTarget = (platform, metricKey, targetValue) => {
  const def = getGoalMetric(metricKey);
  if (!def || !def.supported) {
    return { valid: false, reason: `Unsupported goal metric "${metricKey}".` };
  }
  if (def.platform !== platform) {
    return {
      valid: false,
      reason: `Metric "${metricKey}" belongs to platform "${def.platform}", not "${platform}".`,
    };
  }
  if (!Number.isInteger(targetValue)) {
    return { valid: false, reason: "targetValue must be a whole integer." };
  }
  if (targetValue < def.minTarget || targetValue > def.maxTarget) {
    return {
      valid: false,
      reason: `targetValue for "${metricKey}" must be between ${def.minTarget} and ${def.maxTarget}.`,
    };
  }
  return { valid: true, metric: def };
};
