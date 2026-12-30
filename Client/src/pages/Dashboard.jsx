import { useEffect, useMemo, useState } from "react";
import { useAuth } from "../context/AuthContext";
import { useActivity } from "../context/ActivityContext";
import Heatmap from "../components/Heatmap";
import StatCard from "../components/StatCard";
import Loader from "../components/Loader";
import ErrorToast from "../components/ErrorToast";
import { trackEvent, trackPageView } from "../utils/analyticsHelper";
import {
  FlameIcon,
  GitHubIcon,
  LeetCodeIcon,
  TrendIcon,
  RefreshIcon,
  CommitIcon,
  ClockIcon,
  TargetIcon,
} from "../components/Icons";
import GoalCreateModal from "../components/GoalCreateModal";
import GoalDetailsModal from "../components/GoalDetailsModal";
import MyGoalsWidget from "../components/MyGoalsWidget";
import {
  fetchAvailableGoalMetrics,
  getGoalPlatformCacheKey,
} from "../api/goals";
import "./Dashboard.css";
import { ShareIcon } from "../assets/Icons";
import ConnectPlatformsBanner from "../components/ConnectPlatformsBanner";
import { CodeforcesIcon } from "../components/CodeforcesIcon";
import CodeforcesRatingGraph from "../components/CodeforcesRatingGraph";
import api from "../api/axios";

const DAY_NAMES = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const MONTH_NAMES = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];



const formatRelative = (dateStr) => {
  if (!dateStr) return "Never";
  const date = new Date(dateStr);
  const diffMs = Date.now() - date.getTime();
  const diffHrs = Math.floor(diffMs / (1000 * 60 * 60));
  if (diffHrs < 1) return "Just now";
  if (diffHrs < 24) return `${diffHrs}h ago`;
  const diffDays = Math.floor(diffHrs / 24);
  return `${diffDays}d ago`;
};

/**
 * Formats a YYYY-MM-DD date string into a relative "Xd ago" label.
 * Uses UTC parsing to avoid timezone shift issues.
 */
const formatDateRelative = (dateStr) => {
  if (!dateStr) return null;
  const [y, m, d] = dateStr.split("-").map(Number);
  const dateUTC = new Date(Date.UTC(y, m - 1, d));
  const now = new Date();
  const todayLocal = new Date(Date.UTC(now.getFullYear(), now.getMonth(), now.getDate()));
  const diffMs = todayLocal.getTime() - dateUTC.getTime();
  const diffDays = Math.round(diffMs / (1000 * 60 * 60 * 24));
  if (diffDays < 0) {
    return dateUTC.toLocaleDateString(undefined, { month: "short", day: "numeric", timeZone: "UTC" });
  }
  if (diffDays === 0) return "Today";
  if (diffDays === 1) return "Yesterday";
  return `${diffDays}d ago`;
};

/** Sync progress steps shown during initial setup sync */
const SYNC_STEPS = [
  "Connecting to GitHub…",
  "Fetching contribution history…",
  "Scanning connected platforms…",
  "Merging activity data…",
  "Calculating streaks…",
];

const Dashboard = () => {
  const [copied, setCopied] = useState(false);
  const [goalModalOpen, setGoalModalOpen] = useState(false);
  const [selectedGoalId, setSelectedGoalId] = useState(null);
  const [goalsRefreshKey, setGoalsRefreshKey] = useState(0);
  const { user, refreshUser } = useAuth();
  const { days, stats, platformStats, loading, syncing, error, clearError, loadAll, sync } = useActivity();
  const [cfRatingHistory, setCfRatingHistory] = useState([]);
  const [lcRatingHistory, setLcRatingHistory] = useState([]);

  // ── initial sync state ──
  const [initialSyncing, setInitialSyncing] = useState(false);
  const [syncStepIndex, setSyncStepIndex] = useState(0);
  const [syncFailed, setSyncFailed] = useState(false);

  useEffect(() => {
    trackPageView();
  }, []);

  const goalCacheKey = getGoalPlatformCacheKey(user);

  useEffect(() => {
    if (!goalCacheKey) return;
    fetchAvailableGoalMetrics({ cacheKey: goalCacheKey }).catch(() => {});
  }, [goalCacheKey]);

  useEffect(() => {
    if (user?.codeforcesHandle) {
      api.get("/api/codeforces/rating-history")
        .then((res) => {
          if (res.data?.success) setCfRatingHistory(res.data.ratingHistory || []);
        })
        .catch(() => {});
    } else {
      setCfRatingHistory([]);
    }
  }, [user?.codeforcesHandle, stats?.lastSynced]);

  useEffect(() => {
    if (user?.leetcodeUsername) {
      api.get("/activity/leetcode-rating-history")
        .then((res) => {
          if (res.data?.success) setLcRatingHistory(res.data.ratingHistory || []);
        })
        .catch(() => {});
    } else {
      setLcRatingHistory([]);
    }
  }, [user?.leetcodeUsername, stats?.lastSynced]);

  useEffect(() => {
    // If the user has synced data, just load normally
    if (user?.lastSynced) {
      setInitialSyncing(false);
      loadAll();
      return;
    }

    // No lastSynced — user hasn't synced yet.
    // If syncStatus is "syncing", show the loader and poll.
    // If syncStatus is "done" (race: sync finished before we mounted), load data.
    // Otherwise, just load whatever's there (empty state).

    if (user?.syncStatus !== "syncing") {
      setInitialSyncing(false);
      // Either "done", "idle", "failed", or undefined — just load data
      if (user?.syncStatus === "done") refreshUser(); // update lastSynced in user state
      loadAll();
      return;
    }

    // ── Active sync — show loading screen and poll ──
    setInitialSyncing(true);
    setSyncFailed(false);
    setSyncStepIndex(0);

    let step = 0;
    let cancelled = false;

    const stepTimer = setInterval(() => {
      step = Math.min(step + 1, SYNC_STEPS.length - 1);
      setSyncStepIndex(step);
    }, 4000);

    const startTime = Date.now();

    const poll = async () => {
      if (cancelled) return;

      // 2-minute safety timeout
      if (Date.now() - startTime > 120_000) {
        clearInterval(stepTimer);
        setInitialSyncing(false);
        setSyncFailed(true);
        return;
      }

      try {
        const freshUser = await refreshUser();
        if (freshUser?.lastSynced) {
          // Sync completed!

          //for analytics tracking
          if (!sessionStorage.getItem("initial_sync_tracked")) {
            trackEvent("initial_sync_completed");
            sessionStorage.setItem("initial_sync_tracked", "true");
          }

          clearInterval(stepTimer);
          await loadAll();
          setInitialSyncing(false);
          return;
        }
        if (freshUser?.syncStatus === "failed") {
          if (!sessionStorage.getItem("initial_sync_failed")) {
            trackEvent("initial_sync_failed");
            sessionStorage.setItem("initial_sync_failed", "true");
          }

          clearInterval(stepTimer);
          setInitialSyncing(false);
          setSyncFailed(true);
          return;
        }
      } catch {
        // keep polling
      }

      if (!cancelled) setTimeout(poll, 3000);
    };

    // First poll immediately, then every 3s
    poll();

    return () => {
      cancelled = true;
      clearInterval(stepTimer);
    };
  }, [user?.lastSynced, user?.syncStatus]); // eslint-disable-line react-hooks/exhaustive-deps

  // ── derived insights computed client-side from the raw days array ──
  const insights = useMemo(() => {
    if (!days.length) return null;

    const githubTotal = days.reduce((s, d) => s + d.githubCount, 0);
    const leetcodeTotal = days.reduce((s, d) => s + d.leetcodeCount, 0);

    // ── weekday + month bucketing ──
    // BUG FIX: new Date("YYYY-MM-DD") parses as UTC midnight, but .getDay()/.getMonth()
    // uses LOCAL timezone. In IST (UTC+5:30) a Monday date becomes Sunday night UTC.
    // Fix: parse the date string directly without Date() to avoid timezone shift.
    const weekdayTotals = new Array(7).fill(0);
    const monthTotals = {};

    days.forEach((d) => {
      // parse "YYYY-MM-DD" directly — no Date() constructor, no timezone shift
      const [year, month, day] = d.date.split("-").map(Number);

      // weekday via UTC date — getUTCDay() is timezone-safe
      const utcDate = new Date(Date.UTC(year, month - 1, day));
      const weekday = utcDate.getUTCDay(); // 0=Sun, 1=Mon ... 6=Sat
      weekdayTotals[weekday] += d.totalCount;

      // month key: "2024-7" (month is 0-indexed to match MONTH_NAMES)
      const monthKey = `${year}-${month - 1}`;
      monthTotals[monthKey] = (monthTotals[monthKey] || 0) + d.totalCount;
    });

    const mostActiveDay = DAY_NAMES[weekdayTotals.indexOf(Math.max(...weekdayTotals))];

    // peak month — find the month key with the highest total
    let peakMonth = "—";
    let peakValue = -1;
    Object.entries(monthTotals).forEach(([key, value]) => {
      if (value > peakValue) {
        peakValue = value;
        const [, monthIndex] = key.split("-");
        peakMonth = MONTH_NAMES[Number(monthIndex)]; // monthIndex is already 0-based
      }
    });

    // ── consistency: % of actual last 30 CALENDAR days that had activity ──
    // BUG FIX: `days` only contains active docs (no zeros stored anymore).
    // days.slice(-30) gives last 30 ACTIVE days, not last 30 calendar days.
    // Fix: build a Set of active dates, then check the last 30 calendar days.
    const activeDateSet = new Set(days.map((d) => d.date));

    const today = new Date();
    let activeIn30 = 0;
    for (let i = 0; i < 30; i++) {
      const d = new Date(Date.UTC(
        today.getUTCFullYear(),
        today.getUTCMonth(),
        today.getUTCDate() - i
      ));
      const dateStr = d.toISOString().split("T")[0];
      if (activeDateSet.has(dateStr)) activeIn30++;
    }
    const consistency = Math.round((activeIn30 / 30) * 100);

    // ── active days in last 30 calendar days (same fix) ──
    const activeDaysIn30 = activeIn30; // reuse from above

    // ── daily average: total contributions ÷ 30 calendar days ──
    // BUG FIX: was dividing by activeDays.length (always = days.length since no zeros).
    // "Daily average" should mean per calendar day, not per active day.
    const last30Total = days
      .filter((d) => {
        const cutoff = new Date(Date.UTC(
          today.getUTCFullYear(),
          today.getUTCMonth(),
          today.getUTCDate() - 29
        )).toISOString().split("T")[0];
        return d.date >= cutoff;
      })
      .reduce((s, d) => s + d.totalCount, 0);

    const avgPerDay = (last30Total / 30).toFixed(1);

    // last active date per platform
    const lastGithub = [...days].reverse().find((d) => d.githubCount > 0);
    const lastLeetcode = [...days].reverse().find((d) => d.leetcodeCount > 0);

    // last 7 days totals — use calendar days not slice
    const sevenDaysAgo = new Date(Date.UTC(
      today.getUTCFullYear(),
      today.getUTCMonth(),
      today.getUTCDate() - 6
    )).toISOString().split("T")[0];

    const last7Days = days.filter((d) => d.date >= sevenDaysAgo);
    const githubWeekly = last7Days.reduce((s, d) => s + d.githubCount, 0);
    const leetcodeWeekly = last7Days.reduce((s, d) => s + d.leetcodeCount, 0);

    const tryhackmeTotal = days.reduce((s, d) => s + (d.tryhackmeCount || 0), 0);
    const tryhackmeWeekly = last7Days.reduce((s, d) => s + (d.tryhackmeCount || 0), 0);
    const lastTryhackme = [...days].reverse().find((d) => (d.tryhackmeCount || 0) > 0);

    const codeforcesTotal = days.reduce((s, d) => s + (d.codeforcesCount || 0), 0);
    const codeforcesWeekly = last7Days.reduce((s, d) => s + (d.codeforcesCount || 0), 0);
    const lastCodeforces = [...days].reverse().find((d) => (d.codeforcesCount || 0) > 0);

    return {
      githubTotal,
      leetcodeTotal,
      tryhackmeTotal,
      codeforcesTotal,
      mostActiveDay,
      peakMonth,
      avgPerDay,
      activeDaysIn30,
      lastGithub,
      lastLeetcode,
      lastTryhackme,
      lastCodeforces,
      githubWeekly,
      leetcodeWeekly,
      tryhackmeWeekly,
      codeforcesWeekly,
      consistency,
    };
  }, [days]);

  const handleShare = () => {
    const url = `${window.location.origin}/u/${user?.githubUsername}`;
    navigator.clipboard.writeText(url);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  const handleSync = async () => {
    await sync();
    setGoalsRefreshKey((k) => k + 1);
  };

  return (
    <>
      <div className="page dashboard fade-in">
      <div className="dashboard__header">
        <div>
          <h1 className="headline-lg">Welcome back, {user?.githubUsername}</h1>
          <p className="body-md">
            Last synced {stats?.lastSynced ? formatRelative(stats.lastSynced) : "never"}
          </p>
        </div>
        <div className="dashboard__header-actions">
          <button
            className="btn btn--primary"
            onClick={() => setGoalModalOpen(true)}
            type="button"
          >
            <TargetIcon width={16} height={16} />
            New goal
          </button>
          <button
            className="btn btn--secondary"
            onClick={handleShare}
            title={`Copy link: /u/${user?.githubUsername}`}
            type="button"
          >
            <ShareIcon />
            {copied ? "Copied!" : "Share profile"}
          </button>
          <button className="btn btn--secondary" onClick={handleSync} disabled={syncing}>
            <RefreshIcon className={syncing ? "icon-spin" : ""} />
            {syncing ? "Syncing..." : "Sync now"}
          </button>
        </div>
      </div>

      {!initialSyncing && (
        <ErrorToast
          message={error}
          onDismiss={clearError}
          duration={5000}
        />
      )}

      {initialSyncing ? (
        <div className="dashboard__initial-sync fade-in">
          <div className="card dashboard__sync-card">
            <div className="dashboard__sync-spinner" />
            <h2 className="headline-md">Setting up your dashboard</h2>
            <p className="body-md">
              We're pulling your contribution history from all connected
              platforms. This usually takes 15–30 seconds.
            </p>

            {/* progress bar */}
            <div className="dashboard__sync-progress">
              <div
                className="dashboard__sync-progress-fill"
                style={{
                  width: `${Math.round(
                    ((syncStepIndex + 1) / SYNC_STEPS.length) * 100
                  )}%`,
                }}
              />
            </div>

            <div className="dashboard__sync-steps">
              {SYNC_STEPS.map((step, i) => (
                <div
                  key={step}
                  className={`dashboard__sync-step ${i < syncStepIndex
                    ? "done"
                    : i === syncStepIndex
                      ? "active"
                      : ""
                    }`}
                >
                  <span className="dashboard__sync-step-icon">
                    {i < syncStepIndex ? (
                      <span className="dashboard__sync-step-check">
                        <svg viewBox="0 0 16 16">
                          <polyline points="3.5 8.5 6.5 11.5 12.5 4.5" />
                        </svg>
                      </span>
                    ) : (
                      <span className="dashboard__sync-step-dot" />
                    )}
                  </span>
                  <span className="body-md">{step}</span>
                </div>
              ))}
            </div>
          </div>
        </div>
      ) : syncFailed ? (
        <div className="dashboard__initial-sync fade-in">
          <div className="card dashboard__sync-card dashboard__sync-card--failed">
            <h2 className="headline-md">Sync failed</h2>
            <p className="body-md">
              Something went wrong during the initial sync. You can try syncing manually.
            </p>
            <button className="btn btn--primary" onClick={handleSync} disabled={syncing}>
              <RefreshIcon className={syncing ? "icon-spin" : ""} />
              {syncing ? "Syncing..." : "Try again"}
            </button>
          </div>
        </div>
      ) : loading && !stats ? (
        <Loader label="Loading your activity..." />
      ) : (
        <>
          <ConnectPlatformsBanner />
          <div className="grid dashboard__stats">
            <StatCard
              label="Combined current streak"
              value={stats?.currentStreak ?? 0}
              unit="days"
              sub={stats?.longestStreak ? `Best is ${stats.longestStreak} days` : undefined}
              icon={<FlameIcon />}
              accent="tertiary"
              delay={0}
            />
            <StatCard
              label="GitHub contributions"
              value={insights?.githubTotal ?? 0}
              sub={insights ? `${insights.githubWeekly} this week` : undefined}
              icon={<GitHubIcon />}
              accent="secondary"
              subTone="success"
              delay={60}
            />
            {user?.leetcodeUsername && (
              <StatCard
                label="LeetCode attempts"
                value={insights?.leetcodeTotal ?? 0}
                sub={insights ? `${insights.leetcodeWeekly} this week (incl. failed)` : undefined}
                icon={<LeetCodeIcon />}
                accent="tertiary"
                subTone="warning"
                delay={120}
              />
            )}
            {user?.leetcodeUsername && (
              <StatCard
                label="LeetCode rating"
                value={platformStats?.leetcode?.rating ?? "Unrated"}
                sub={
                  platformStats?.leetcode?.maxRating
                    ? `Peak: ${platformStats.leetcode.maxRating}${
                        platformStats.leetcode.topPercentage != null
                          ? ` (Top ${platformStats.leetcode.topPercentage}%)`
                          : ""
                      }`
                    : `${platformStats?.leetcode?.totalSolved ?? 0} problems solved`
                }
                icon={<LeetCodeIcon />}
                accent="tertiary"
                subTone="warning"
                delay={135}
              />
            )}
            {user?.tryhackmeUsername && (
              <StatCard
                label="TryHackMe events"
                value={insights?.tryhackmeTotal ?? 0}
                sub={insights ? `${insights.tryhackmeWeekly} this week` : undefined}
                icon={<TryHackMeIcon />}
                accent="danger"
                subTone="danger"
                delay={150}
              />
            )}
            {user?.codeforcesHandle && (
              <StatCard
                label="Codeforces submissions"
                value={insights?.codeforcesTotal ?? 0}
                sub={insights ? `${insights.codeforcesWeekly} this week` : undefined}
                icon={<CodeforcesIcon />}
                accent="info"
                subTone="info"
                delay={155}
              />
            )}
            {user?.codeforcesHandle && (
              <StatCard
                label="Codeforces rating"
                value={platformStats?.codeforces?.rating ?? "Unrated"}
                sub={
                  platformStats?.codeforces?.maxRating
                    ? `Peak: ${platformStats.codeforces.maxRating} (${platformStats.codeforces.rank || "unrated"})`
                    : `${platformStats?.codeforces?.uniqueSolved ?? 0} problems solved`
                }
                icon={<CodeforcesIcon />}
                accent="info"
                subTone="info"
                delay={165}
              />
            )}
            <StatCard
              label="Consistency score"
              value={`${insights?.consistency ?? 0}%`}
              sub={insights ? `${insights.activeDaysIn30} active days in last 30` : "Active days in last 30"}
              icon={<TrendIcon />}
              accent="primary"
              subTone="primary"
              delay={180}
            />
          </div>

          <MyGoalsWidget
            onCreateGoal={() => setGoalModalOpen(true)}
            onSelectGoal={(gid) => setSelectedGoalId(gid)}
            refreshKey={goalsRefreshKey}
          />

          <div className="card dashboard__heatmap-card fade-up" style={{ animationDelay: "240ms" }}>
            <div className="dashboard__heatmap-header">
              <h2 className="title-lg">Unified activity heatmap</h2>
              <div className="dashboard__heatmap-legend">
                <span><span className="dot dot--github" /> GitHub</span>
                {user?.leetcodeUsername && (
                  <span><span className="dot dot--leetcode" /> LeetCode</span>
                )}
                {user?.tryhackmeUsername && (
                  <span><span className="dot dot--tryhackme" /> TryHackMe</span>
                )}
                {user?.codeforcesHandle && (
                  <span><span className="dot dot--codeforces" /> Codeforces</span>
                )}
                {((user?.leetcodeUsername ? 1 : 0) + (user?.tryhackmeUsername ? 1 : 0) + (user?.codeforcesHandle ? 1 : 0) >= 1) && (
                  <span><span className="dot dot--combined" /> Combined</span>
                )}
              </div>
            </div>

            <Heatmap
              days={days}
              connectedPlatforms={{
                github: true,
                leetcode: !!user?.leetcodeUsername,
                tryhackme: !!user?.tryhackmeUsername,
                codeforces: !!user?.codeforcesHandle,
              }}
            />

            {insights && (
              <div className="dashboard__heatmap-stats">
                <HeatmapStat icon={<FlameIcon />} label="Best streak" value={`${stats?.longestStreak ?? 0} days`} />
                <HeatmapStat icon={<ClockIcon />} label="Most active" value={insights.mostActiveDay} />
                <HeatmapStat icon={<TrendIcon />} label="Peak month" value={insights.peakMonth} />
                <HeatmapStat icon={<CommitIcon />} label="Daily avg (30d)" value={insights.avgPerDay} />
              </div>
            )}
          </div>

          {(user?.codeforcesHandle || user?.leetcodeUsername) && (
            <div className="card fade-up" style={{ animationDelay: "280ms" }}>
              <CodeforcesRatingGraph
                ratingHistory={cfRatingHistory}
                handle={user.codeforcesHandle}
                leetcodeHistory={lcRatingHistory}
                leetcodeUsername={user.leetcodeUsername}
              />
            </div>
          )}

          <div className={`dashboard__panels ${(user?.leetcodeUsername ? 1 : 0) + (user?.tryhackmeUsername ? 1 : 0) + (user?.codeforcesHandle ? 1 : 0) >= 3 ? 'dashboard__panels--four' : (user?.leetcodeUsername ? 1 : 0) + (user?.tryhackmeUsername ? 1 : 0) + (user?.codeforcesHandle ? 1 : 0) === 2 ? 'dashboard__panels--three' : ''}`}>
            <ActivityPanel
              title="GitHub activity"
              accent="secondary"
              icon={<GitHubIcon />}
              rows={[
                { label: "Contributions this week", value: insights?.githubWeekly ?? 0 },
                { label: "Last 12 months", value: insights?.githubTotal ?? 0 },
                { label: "Public repos", value: platformStats?.github?.publicRepos ?? "—" },
                { label: "Username", value: `@${user?.githubUsername}`, mono: true },
              ]}
              lastActive={insights?.lastGithub?.date}
              delay={300}
            />
            {user?.leetcodeUsername && (
              <ActivityPanel
                title="LeetCode activity"
                accent="tertiary"
                icon={<LeetCodeIcon />}
                rows={[
                  { label: "Attempts this week", value: insights?.leetcodeWeekly ?? 0 },
                  { label: "Last 12 months (incl. failed)", value: insights?.leetcodeTotal ?? 0 },
                  { label: "Problems solved", value: platformStats?.leetcode?.totalSolved ?? "—" },
                  {
                    label: "Difficulty",
                    value: platformStats?.leetcode
                      ? <DifficultyBadges easy={platformStats.leetcode.easy} medium={platformStats.leetcode.medium} hard={platformStats.leetcode.hard} />
                      : "—",
                  },
                  {
                    label: "Contest rating",
                    value: platformStats?.leetcode?.rating ?? "Unrated",
                  },
                  { label: "Username", value: `${user?.leetcodeUsername}`, mono: true },
                ]}
                lastActive={insights?.lastLeetcode?.date}
                delay={360}
              />
            )}
            {user?.tryhackmeUsername && (
              <ActivityPanel
                title="TryHackMe activity"
                accent="danger"
                icon={<TryHackMeIcon />}
                rows={[
                  { label: "Events this week", value: insights?.tryhackmeWeekly ?? 0 },
                  { label: "Last 12 months", value: insights?.tryhackmeTotal ?? 0 },
                  { label: "Rooms completed", value: platformStats?.tryhackme?.roomsCompleted ?? "—" },
                  { label: "Username", value: user.tryhackmeUsername, mono: true },
                ]}
                lastActive={insights?.lastTryhackme?.date}
                delay={420}
              />
            )}
            {user?.codeforcesHandle && (
              <ActivityPanel
                title="Codeforces activity"
                accent="primary"
                icon={<CodeforcesIcon />}
                rows={[
                  { label: "Submissions this week", value: insights?.codeforcesWeekly ?? 0 },
                  { label: "Last 12 months", value: insights?.codeforcesTotal ?? 0 },
                  { label: "Problems solved", value: platformStats?.codeforces?.uniqueSolved ?? "—" },
                  {
                    label: "Rating / Rank",
                    value: platformStats?.codeforces?.rating
                      ? `${platformStats.codeforces.rating} (${platformStats.codeforces.rank || "unrated"})`
                      : "Unrated",
                  },
                  { label: "Handle", value: user.codeforcesHandle, mono: true },
                ]}
                lastActive={insights?.lastCodeforces?.date}
                delay={480}
              />
            )}
          </div>
        </>
      )}

      </div>

      <GoalCreateModal
        isOpen={goalModalOpen}
        onClose={() => setGoalModalOpen(false)}
        onCreated={() => setGoalsRefreshKey((k) => k + 1)}
      />

      <GoalDetailsModal
        goalId={selectedGoalId}
        onClose={() => setSelectedGoalId(null)}
        onUpdated={() => setGoalsRefreshKey((k) => k + 1)}
      />
    </>
  );
};

const HeatmapStat = ({ icon, label, value }) => (
  <div className="heatmap-stat">
    <div className="heatmap-stat__icon">{icon}</div>
    <div>
      <p className="label-md">{label}</p>
      <p className="title-lg">{value}</p>
    </div>
  </div>
);

const ActivityPanel = ({ title, icon, accent, rows, lastActive, delay }) => (
  <div className={`card activity-panel activity-panel--${accent} fade-up`} style={{ animationDelay: `${delay}ms` }}>
    <div className="activity-panel__header">
      <div className={`stat-card__icon stat-card__icon--${accent}`}>{icon}</div>
      <h3 className="title-lg">{title}</h3>
    </div>

    <div className="activity-panel__rows">
      {rows.map((row) => (
        <div className="activity-panel__row" key={row.label}>
          <span className="body-md activity-panel__row-label">{row.label}</span>
          <span className={row.mono ? "mono" : "title-lg"}>{row.value}</span>
        </div>
      ))}
    </div>

    <div className="activity-panel__footer">
      <span className={`dot dot--${accent === "secondary" ? "github" : accent === "danger" ? "tryhackme" : "leetcode"}`} />
      <span className="label-md activity-panel__last-active">
        Last active: {lastActive ? formatDateRelative(lastActive) : "—"}
      </span>
    </div>
  </div>
);

const DifficultyBadges = ({ easy, medium, hard }) => (
  <div className="difficulty-badges">
    <span className="difficulty-badge difficulty-badge--easy">{easy} Easy</span>
    <span className="difficulty-badge difficulty-badge--medium">{medium} Med</span>
    <span className="difficulty-badge difficulty-badge--hard">{hard} Hard</span>
  </div>
);

const TryHackMeIcon = () => (
  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8">
    <path d="M12 2L2 7l10 5 10-5-10-5z" strokeLinecap="round" strokeLinejoin="round" />
    <path d="M2 17l10 5 10-5" strokeLinecap="round" strokeLinejoin="round" />
    <path d="M2 12l10 5 10-5" strokeLinecap="round" strokeLinejoin="round" />
  </svg>
);

export default Dashboard;