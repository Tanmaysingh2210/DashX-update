/**
 * Deterministic fictional sample dataset exclusively for the DashX landing-page
 * 3D Activity Landscape demo. Never used for authenticated users or 2D heatmaps.
 */

export const WEEK_COUNT = 16;
export const DAYS_PER_WEEK = 7;

export const PLATFORM_META = {
  gh: { id: "gh", name: "GitHub", color: "#7bdb80", short: "GH" },
  lc: { id: "lc", name: "LeetCode", color: "#ffb867", short: "LC" },
  cf: { id: "cf", name: "Codeforces", color: "#38bdf8", short: "CF" },
  thm: { id: "thm", name: "TryHackMe", color: "#e05252", short: "THM" },
};

export const FILTER_OPTIONS = [
  { id: "all", label: "All Platforms", accent: "primary" },
  { id: "gh", label: "GitHub", accent: "secondary" },
  { id: "lc", label: "LeetCode", accent: "tertiary" },
  { id: "cf", label: "Codeforces", accent: "info" },
  { id: "thm", label: "TryHackMe", accent: "danger" },
];

const MONTH_NAMES = [
  "January", "February", "March", "April", "May", "June",
  "July", "August", "September", "October", "November", "December",
];
const MONTH_SHORT = [
  "Jan", "Feb", "Mar", "Apr", "May", "Jun",
  "Jul", "Aug", "Sep", "Oct", "Nov", "Dec",
];
const DAY_SHORT = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

// End on Sunday Dec 20, 2026 so 16 complete Mon–Sun weeks align cleanly
const END_UTC_MS = Date.UTC(2026, 11, 20);
const DAY_MS = 86_400_000;

function formatDates(weekIndex, dayIndex) {
  const daysFromEnd = (WEEK_COUNT - 1 - weekIndex) * 7 + (6 - dayIndex);
  const d = new Date(END_UTC_MS - daysFromEnd * DAY_MS);
  const y = d.getUTCFullYear();
  const m = d.getUTCMonth();
  const day = d.getUTCDate();
  return {
    dateISO: `${y}-${String(m + 1).padStart(2, "0")}-${String(day).padStart(2, "0")}`,
    dateLabel: `${MONTH_NAMES[m]} ${day}, ${y}`,
    shortDate: `${MONTH_SHORT[m]} ${day}`,
  };
}

// Structured weekly developer rhythm (build sprints, DSA prep, contest nights, security labs)
function buildDayActivity(wi, di) {
  const id = wi * DAYS_PER_WEEK + di;
  const phase = Math.floor(wi / 4); // 4 distinct 4-week sprints across the timeline

  // Planned realistic rest days (~18% of days) so the skyline breathes naturally
  const isPlannedRest =
    (wi === 1 && di === 6) ||
    (wi === 3 && (di === 5 || di === 6)) ||
    (wi === 5 && di === 3) ||
    (wi === 6 && di === 6) ||
    (wi === 8 && di === 0) ||
    (wi === 10 && di === 6) ||
    (wi === 12 && di === 3) ||
    (wi >= 2 && wi <= 9 && di === 6 && wi % 2 === 1);

  if (isPlannedRest) {
    return { gh: 0, lc: 0, cf: 0, thm: 0 };
  }

  let gh = 0;
  let lc = 0;
  let cf = 0;
  let thm = 0;

  // GitHub: strongest Mon–Fri during shipping sprints (weeks 0–3, 8–11, 13–15)
  if (di <= 4) {
    const sprintBoost = phase === 0 || phase === 2 || wi >= 13 ? 3 : 1;
    const wave = ((wi * 3 + di * 2) % 4) + 1;
    if (phase !== 1 || di % 2 === 0) {
      gh = sprintBoost + wave + (wi === 15 && di >= 2 ? 2 : 0);
    }
  } else if (wi === 4 || wi === 11 || wi === 14) {
    gh = 3 + (wi % 3);
  }

  // LeetCode: consistent daily DSA habits, peaking in sprint 2 (weeks 4–7) & sprint 4
  if (di !== 6 || wi >= 11) {
    const prepBoost = phase === 1 || wi >= 12 ? 3 : 0;
    const dsaPattern = (wi * 5 + di * 3) % 5;
    if (dsaPattern !== 0 || wi >= 12) {
      lc = 2 + (dsaPattern % 4) + prepBoost;
    }
  }

  // Codeforces: concentrated contest peaks on Tue/Thu/Sat evenings
  const isContestNight = di === 1 || di === 5 || (wi % 3 === 0 && di === 3);
  if (isContestNight && wi >= 2) {
    cf = 2 + ((wi + di) % 4) + (wi >= 12 ? 1 : 0);
  }

  // TryHackMe: focused evening & weekend security labs (weeks 7–15)
  if ((di === 2 || di === 4 || di === 6) && (wi >= 7 || wi % 4 === 2)) {
    thm = 1 + ((wi * 2 + di) % 4);
  }

  // Featured showcase peaks so the skyline has unmistakable landmark towers
  if (wi === 15 && di === 4) {
    // Dec 18, 2026 showcase peak
    gh = 7;
    lc = 6;
    cf = 3;
    thm = 2;
  } else if (wi === 7 && di === 5) {
    gh = 2;
    lc = 7;
    cf = 5;
    thm = 0;
  } else if (wi === 11 && di === 2) {
    gh = 6;
    lc = 3;
    cf = 0;
    thm = 4;
  }

  return { gh, lc, cf, thm, id };
}

export const DEMO_DAYS = [];
export const DEMO_WEEKS = Array.from({ length: WEEK_COUNT }, (_, wi) =>
  Array.from({ length: DAYS_PER_WEEK }, (_, di) => {
    const id = wi * DAYS_PER_WEEK + di;
    const counts = buildDayActivity(wi, di);
    const total = counts.gh + counts.lc + counts.cf + counts.thm;
    const dates = formatDates(wi, di);

    const activePlatforms = ["gh", "lc", "cf", "thm"].filter((k) => counts[k] > 0);
    let dominant = "empty";
    if (activePlatforms.length >= 2) {
      dominant = "combined";
    } else if (activePlatforms.length === 1) {
      dominant = activePlatforms[0];
    }

    const entry = {
      id,
      weekIndex: wi,
      dayIndex: di,
      dayName: DAY_SHORT[di],
      ...dates,
      gh: counts.gh,
      lc: counts.lc,
      cf: counts.cf,
      thm: counts.thm,
      total,
      activeCount: activePlatforms.length,
      dominant,
    };

    DEMO_DAYS.push(entry);
    return entry;
  })
);

export const ACTIVE_DAY_INDICES = DEMO_DAYS
  .filter((d) => d.total > 0)
  .map((d) => d.id);

export const DEFAULT_SELECTED_DAY_ID =
  DEMO_DAYS.find((d) => d.dateISO === "2026-12-18")?.id ??
  ACTIVE_DAY_INDICES[ACTIVE_DAY_INDICES.length - 1];

export function getDemoSummary(filter = "all") {
  let activeDays = 0;
  let totalActivities = 0;
  let longestStreak = 0;
  let running = 0;
  const connected = new Set();

  for (let i = 0; i < DEMO_DAYS.length; i += 1) {
    const day = DEMO_DAYS[i];
    if (day.gh > 0) connected.add("gh");
    if (day.lc > 0) connected.add("lc");
    if (day.cf > 0) connected.add("cf");
    if (day.thm > 0) connected.add("thm");

    const val = filter === "all" ? day.total : day[filter];
    totalActivities += val;
    if (val > 0) {
      activeDays += 1;
      running += 1;
      if (running > longestStreak) longestStreak = running;
    } else {
      running = 0;
    }
  }

  // Current streak up to the end of the timeline
  let currentStreak = 0;
  for (let i = DEMO_DAYS.length - 1; i >= 0; i -= 1) {
    const val = filter === "all" ? DEMO_DAYS[i].total : DEMO_DAYS[i][filter];
    if (val > 0) currentStreak += 1;
    else break;
  }

  return {
    activeDays,
    totalActivities,
    longestStreak,
    currentStreak,
    connectedPlatforms: filter === "all" ? connected.size : 1,
  };
}

export const DEMO_LC_CURVE = [1510, 1545, 1530, 1588, 1620, 1605, 1652, 1685];
export const DEMO_CF_CURVE = [842, 965, 1080, 1175, 1248];
