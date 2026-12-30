import { useCallback, useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { useAuth } from "../context/AuthContext";
import {
  cancelGoal,
  deleteGoal,
  fetchAvailableGoalMetrics,
  fetchGoals,
  getCachedAvailableGoalMetrics,
  getGoalPlatformCacheKey,
} from "../api/goals";
import GoalCreateModal from "../components/GoalCreateModal";
import GoalDetailsModal from "../components/GoalDetailsModal";
import ErrorToast from "../components/ErrorToast";
import { TargetIcon } from "../components/Icons";
import {
  formatGoalDateKey,
  getPlatformMeta,
  isApproachingDeadline,
} from "../utils/goalHelpers";
import "./Goals.css";

const STATUS_FILTERS = [
  { key: "", label: "All" },
  { key: "active", label: "Active" },
  { key: "completed", label: "Completed" },
  { key: "failed", label: "Failed" },
  { key: "cancelled", label: "Cancelled" },
];

const SECTION_META = [
  { status: "active", heading: "Active Goals", emptyHint: "No active goals right now." },
  { status: "completed", heading: "Completed Goals", emptyHint: "No completed goals yet." },
  { status: "failed", heading: "Failed Goals", emptyHint: "No failed goals." },
  { status: "cancelled", heading: "Cancelled Goals", emptyHint: "No cancelled goals." },
];

const Goals = () => {
  const { user } = useAuth();
  const goalCacheKey = getGoalPlatformCacheKey(user);
  const [goals, setGoals] = useState([]);
  const [knownPlatforms, setKnownPlatforms] = useState([]);
  const [catalogue, setCatalogue] = useState(() =>
    getCachedAvailableGoalMetrics(goalCacheKey)
  );
  const [verifiableCount, setVerifiableCount] = useState(() => {
    const cached = getCachedAvailableGoalMetrics(goalCacheKey);
    return cached?.connectedPlatforms
      ? cached.connectedPlatforms.filter((p) => p.verifiable).length
      : null;
  });
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState(null);
  const [successMsg, setSuccessMsg] = useState(null);

  const [statusFilter, setStatusFilter] = useState("");
  const [platformFilter, setPlatformFilter] = useState("");
  const [isCreateOpen, setIsCreateOpen] = useState(false);
  const [selectedGoalId, setSelectedGoalId] = useState(null);
  const [busyGoalId, setBusyGoalId] = useState(null);

  const refreshGoals = useCallback(async () => {
    setRefreshing(true);
    setError(null);
    try {
      const list = await fetchGoals({
        status: statusFilter,
        platform: platformFilter,
      });
      setGoals(list);
      setKnownPlatforms((prev) =>
        Array.from(new Set([...prev, ...list.map((g) => g.platform)]))
      );
    } catch (err) {
      setError(err.response?.data?.message || "Could not load goals.");
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [statusFilter, platformFilter]);

  useEffect(() => {
    let active = true;
    fetchAvailableGoalMetrics({ cacheKey: goalCacheKey })
      .then((data) => {
        if (!active) return;
        setCatalogue(data);
        if (data?.connectedPlatforms) {
          setVerifiableCount(
            data.connectedPlatforms.filter((p) => p.verifiable).length
          );
        }
      })
      .catch(() => {});

    return () => {
      active = false;
    };
  }, [goalCacheKey]);

  useEffect(() => {
    let active = true;
    fetchGoals({ status: statusFilter, platform: platformFilter })
      .then((list) => {
        if (!active) return;
        setGoals(list);
        setKnownPlatforms((prev) =>
          Array.from(new Set([...prev, ...list.map((g) => g.platform)]))
        );
        setError(null);
      })
      .catch((err) => {
        if (!active) return;
        setError(err.response?.data?.message || "Could not load goals.");
      })
      .finally(() => {
        if (active) {
          setLoading(false);
          setRefreshing(false);
        }
      });

    return () => {
      active = false;
    };
  }, [statusFilter, platformFilter]);

  const handleCloseCreate = useCallback(() => setIsCreateOpen(false), []);
  const handleCloseDetails = useCallback(() => setSelectedGoalId(null), []);
  const handleDismissError = useCallback(() => setError(null), []);
  const handleDetailsUpdated = useCallback(
    (msg) => {
      if (msg) setSuccessMsg(msg);
      refreshGoals();
    },
    [refreshGoals]
  );

  const availablePlatformsInList = knownPlatforms;

  const sections = useMemo(() => {
    const visibleSections = statusFilter
      ? SECTION_META.filter((s) => s.status === statusFilter)
      : SECTION_META;

    return visibleSections
      .map((sec) => ({
        ...sec,
        items: goals.filter((g) => g.status === sec.status),
      }))
      .filter((sec) => (statusFilter ? true : sec.items.length > 0));
  }, [goals, statusFilter]);

  const handleGoalCreated = (createdGoal) => {
    const pName = getPlatformMeta(createdGoal.platform).name;
    setSuccessMsg(
      `Goal "${createdGoal.title}" created. DashX is now verifying ${pName} progress automatically.`
    );
    refreshGoals();
  };

  const handleCancelGoal = async (goalId) => {
    setBusyGoalId(goalId);
    setError(null);
    try {
      await cancelGoal(goalId);
      setSuccessMsg("Goal cancelled. Historical progress and verified records were preserved.");
      await refreshGoals();
    } catch (err) {
      setError(err.response?.data?.message || "Could not cancel goal.");
    } finally {
      setBusyGoalId(null);
    }
  };

  const handleDeleteGoal = async (goalId) => {
    if (!confirm("Remove this goal from your list? Historical activity records will be preserved.")) {
      return;
    }
    setBusyGoalId(goalId);
    setError(null);
    try {
      await deleteGoal(goalId);
      setSuccessMsg("Goal removed. Historical activity records were preserved.");
      await refreshGoals();
    } catch (err) {
      setError(err.response?.data?.message || "Could not delete goal.");
    } finally {
      setBusyGoalId(null);
    }
  };

  const noConnectedPlatforms = verifiableCount === 0;

  return (
    <>
      <div className="page goals-page">
        <div className="goals-page__header">
          <div>
            <h1 className="headline-lg">Custom goals</h1>
            <p className="body-md">
              Measurable engineering milestones verified automatically from your connected platforms.
            </p>
          </div>

          <button
            type="button"
            className="btn btn--primary"
            onClick={() => setIsCreateOpen(true)}
          >
            <TargetIcon width={16} height={16} /> New goal
          </button>
        </div>

        <ErrorToast message={error} onDismiss={handleDismissError} duration={5000} />

        {successMsg && (
          <div className="goal-alert goal-alert--success" role="status">
            <span>{successMsg}</span>
            <button
              type="button"
              className="btn btn--ghost"
              onClick={() => setSuccessMsg(null)}
            >
              Dismiss
            </button>
          </div>
        )}

        {/* Filters */}
        <div className="goals-filters">
          <div className="goals-filter-group" role="tablist" aria-label="Filter goals by status">
            {STATUS_FILTERS.map((tab) => (
              <button
                key={tab.key || "all"}
                type="button"
                role="tab"
                aria-selected={statusFilter === tab.key}
                className={`goals-filter-btn ${statusFilter === tab.key ? "is-active" : ""}`}
                onClick={() => {
                  if (statusFilter !== tab.key) setRefreshing(true);
                  setStatusFilter(tab.key);
                }}
              >
                {tab.label}
              </button>
            ))}
          </div>

          {availablePlatformsInList.length > 0 && (
            <div className="goals-filter-group" aria-label="Filter goals by platform">
              <button
                type="button"
                className={`goals-filter-btn ${platformFilter === "" ? "is-active" : ""}`}
                onClick={() => {
                  if (platformFilter !== "") setRefreshing(true);
                  setPlatformFilter("");
                }}
              >
                All platforms
              </button>
              {availablePlatformsInList.map((plat) => (
                <button
                  key={plat}
                  type="button"
                  className={`goals-filter-btn ${platformFilter === plat ? "is-active" : ""}`}
                  onClick={() => {
                    if (platformFilter !== plat) setRefreshing(true);
                    setPlatformFilter(plat);
                  }}
                >
                  {getPlatformMeta(plat).name}
                </button>
              ))}
            </div>
          )}
        </div>

      {loading ? (
        <div className="goals-grid" role="status" aria-label="Loading goals">
          {[0, 1, 2, 3].map((i) => (
            <div key={i} className="card goal-card-skeleton" aria-hidden="true">
              <div className="goal-card-skeleton__top">
                <div className="goal-card-skeleton__platform">
                  <div className="skeleton-icon" />
                  <div className="goal-card-skeleton__meta">
                    <div className="skeleton-line" style={{ height: 12, width: 72 }} />
                    <div className="skeleton-line" style={{ height: 12, width: 120 }} />
                  </div>
                </div>
                <div className="skeleton-pill" />
              </div>
              <div className="skeleton-line" style={{ height: 22, width: "68%" }} />
              <div className="goal-card-skeleton__progress">
                <div className="skeleton-line" style={{ height: 14, width: "42%" }} />
                <div className="skeleton-block" style={{ height: 8, borderRadius: 9999 }} />
                <div className="skeleton-line" style={{ height: 12, width: "58%" }} />
              </div>
              <div className="goal-card-skeleton__actions">
                <div className="skeleton-line" style={{ height: 34, width: 108 }} />
                <div className="skeleton-line" style={{ height: 34, width: 84 }} />
              </div>
            </div>
          ))}
        </div>
      ) : error && goals.length === 0 ? (
        <div className="card goals-empty">
          <p className="title-lg">Couldn&apos;t load your goals</p>
          <p className="body-md">{error}</p>
          <button type="button" className="btn btn--secondary" onClick={refreshGoals}>
            Retry
          </button>
        </div>
      ) : noConnectedPlatforms && goals.length === 0 ? (
        <div className="card goals-empty">
          <span className="goal-icon-badge goal-icon-badge--primary">
            <TargetIcon />
          </span>
          <h2 className="headline-md">Connect a platform first</h2>
          <p className="body-md goals-empty__copy">
            Custom goals verify progress directly from your synced developer accounts. Connect
            GitHub, LeetCode, or Codeforces in Settings before creating a goal.
          </p>
          <Link to="/settings" className="btn btn--primary">
            Go to Settings
          </Link>
        </div>
      ) : goals.length === 0 ? (
        <div className="card goals-empty">
          <span className="goal-icon-badge goal-icon-badge--primary">
            <TargetIcon />
          </span>
          <h2 className="headline-md">
            {statusFilter || platformFilter ? "No matching goals" : "Turn consistency into measurable targets"}
          </h2>
          <p className="body-md goals-empty__copy">
            {statusFilter || platformFilter
              ? "Try clearing your filters or create a new goal."
              : "Custom goals automatically track your verified coding activity across connected platforms—no manual check-ins required."}
          </p>
          {!statusFilter && !platformFilter && (
            <div className="goals-empty__examples">
              <span className="pill goal-pill--muted">Solve 30 unique LeetCode problems</span>
              <span className="pill goal-pill--muted">Be active on GitHub for 20 days</span>
              <span className="pill goal-pill--muted">Solve 15 unique Codeforces problems</span>
            </div>
          )}
          <button
            type="button"
            className="btn btn--primary"
            onClick={() => setIsCreateOpen(true)}
          >
            Create goal
          </button>
        </div>
      ) : (
        <div className={`goals-sections ${refreshing ? "is-refreshing" : ""}`}>
          {sections.map((section) => (
            <section key={section.status} className="goals-section">
              <div className="goals-section__header">
                <h2 className="headline-md">{section.heading}</h2>
                <span className="pill goal-pill--muted">{section.items.length}</span>
              </div>

              {section.items.length === 0 ? (
                <p className="body-md">{section.emptyHint}</p>
              ) : (
                <div className="goals-grid">
                  {section.items.map((goal) => {
                    const pInfo = getPlatformMeta(goal.platform);
                    const Icon = pInfo.Icon;
                    const isBusy = busyGoalId === goal._id;
                    const dueSoon = isApproachingDeadline(goal);

                    return (
                      <article
                        key={goal._id}
                        className={`card card--interactive goal-card ${dueSoon ? "goal-card--due-soon" : ""}`}
                      >
                        <div className="goal-card__top">
                          <div className="goal-card__platform">
                            <span className={`goal-icon-badge goal-icon-badge--${pInfo.accent}`}>
                              <Icon />
                            </span>
                            <div>
                              <span className="label-md">{pInfo.name}</span>
                              <p className="body-md goal-card__metric">{goal.metricDisplayName}</p>
                            </div>
                          </div>
                          <div className="goal-card__pills">
                            {dueSoon && (
                              <span className="pill goal-due-pill">
                                Due in {goal.deadlineInfo?.daysRemaining}d
                              </span>
                            )}
                            <span className={`pill goal-status-pill goal-status-pill--${goal.status}`}>
                              {goal.status}
                            </span>
                          </div>
                        </div>

                        <h3 className="title-lg goal-card__title">{goal.title}</h3>

                        <div className="goal-card__progress">
                          <div className="goal-card__progress-row">
                            <span className="mono">
                              {goal.currentProgress} / {goal.targetValue} {goal.unit}
                            </span>
                            <span className="title-lg">{goal.percentage}% progress</span>
                          </div>
                          <div className="goal-progress__track" aria-hidden="true">
                            <div
                              className={`goal-progress__fill goal-progress__fill--${pInfo.accent}`}
                              style={{ width: `${goal.percentage}%` }}
                            />
                          </div>
                          <div className="goal-card__progress-meta body-md">
                            <span>
                              {goal.remainingTarget} {goal.unit} remaining
                            </span>
                            <span>
                              Deadline: {formatGoalDateKey(goal.deadlineInfo?.deadlineDateKey)}
                              {goal.status === "active" && !goal.deadlineInfo?.isExpired
                                ? ` · ${goal.deadlineInfo?.daysRemaining ?? 0}d left`
                                : ""}
                            </span>
                          </div>
                        </div>

                        <div className="goal-card__actions">
                          <button
                            type="button"
                            className="btn btn--secondary goal-card__details-btn"
                            onClick={() => setSelectedGoalId(goal._id)}
                          >
                            View details
                          </button>
                          <div className="goal-card__action-right">
                            {goal.status === "active" && (
                              <button
                                type="button"
                                className="btn btn--secondary"
                                disabled={isBusy}
                                onClick={() => handleCancelGoal(goal._id)}
                              >
                                Cancel
                              </button>
                            )}
                            <button
                              type="button"
                              className="btn btn--ghost"
                              disabled={isBusy}
                              onClick={() => handleDeleteGoal(goal._id)}
                            >
                              Delete
                            </button>
                          </div>
                        </div>
                      </article>
                    );
                  })}
                </div>
              )}
            </section>
          ))}
        </div>
      )}

      </div>

      <GoalCreateModal
        isOpen={isCreateOpen}
        onClose={handleCloseCreate}
        onCreated={handleGoalCreated}
        initialCatalogue={catalogue}
      />

      <GoalDetailsModal
        goalId={selectedGoalId}
        onClose={handleCloseDetails}
        onUpdated={handleDetailsUpdated}
      />
    </>
  );
};

export default Goals;
