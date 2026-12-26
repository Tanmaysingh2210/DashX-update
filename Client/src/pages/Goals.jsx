import { useCallback, useEffect, useMemo, useState } from "react";
import { cancelGoal, deleteGoal, fetchGoals } from "../api/goals";
import GoalCreateModal from "../components/GoalCreateModal";
import Loader from "../components/Loader";
import ErrorToast from "../components/ErrorToast";
import {
  GitHubIcon,
  LeetCodeIcon,
  TargetIcon,
  TryHackMeIcon,
} from "../components/Icons";
import { CodeforcesIcon } from "../components/CodeforcesIcon";
import "./Goals.css";

const STATUS_FILTERS = [
  { key: "", label: "All" },
  { key: "active", label: "Active" },
  { key: "completed", label: "Completed" },
  { key: "failed", label: "Failed" },
  { key: "cancelled", label: "Cancelled" },
];

const PLATFORM_INFO = {
  github: { name: "GitHub", accent: "secondary", Icon: GitHubIcon },
  leetcode: { name: "LeetCode", accent: "tertiary", Icon: LeetCodeIcon },
  codeforces: { name: "Codeforces", accent: "primary", Icon: CodeforcesIcon },
  tryhackme: { name: "TryHackMe", accent: "danger", Icon: TryHackMeIcon },
};

const Goals = () => {
  const [goals, setGoals] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [successMsg, setSuccessMsg] = useState(null);

  const [statusFilter, setStatusFilter] = useState("");
  const [platformFilter, setPlatformFilter] = useState("");
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [busyGoalId, setBusyGoalId] = useState(null);

  const loadGoals = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const list = await fetchGoals({
        status: statusFilter,
        platform: platformFilter,
      });
      setGoals(list);
    } catch (err) {
      setError(err.response?.data?.message || "Could not load goals.");
    } finally {
      setLoading(false);
    }
  }, [statusFilter, platformFilter]);

  useEffect(() => {
    let active = true;
    fetchGoals({
      status: statusFilter,
      platform: platformFilter,
    })
      .then((list) => {
        if (!active) return;
        setGoals(list);
        setError(null);
      })
      .catch((err) => {
        if (!active) return;
        setError(err.response?.data?.message || "Could not load goals.");
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [statusFilter, platformFilter]);

  const availablePlatformsInList = useMemo(() => {
    return Array.from(new Set(goals.map((g) => g.platform)));
  }, [goals]);

  const handleGoalCreated = (createdGoal) => {
    setSuccessMsg(
      `Goal "${createdGoal.title}" created. DashX will automatically track verified ${PLATFORM_INFO[createdGoal.platform]?.name || createdGoal.platform} progress.`
    );
    loadGoals();
  };

  const handleCancelGoal = async (goalId) => {
    setBusyGoalId(goalId);
    setError(null);
    try {
      await cancelGoal(goalId);
      setSuccessMsg("Goal cancelled.");
      await loadGoals();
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
      await loadGoals();
    } catch (err) {
      setError(err.response?.data?.message || "Could not delete goal.");
    } finally {
      setBusyGoalId(null);
    }
  };

  return (
    <div className="page goals-page fade-in">
      <div className="goals-page__header">
        <div>
          <h1 className="headline-lg">Custom goals</h1>
          <p className="body-md">
            Set measurable coding targets backed automatically by your connected platforms.
          </p>
        </div>

        <button
          type="button"
          className="btn btn--primary"
          onClick={() => setIsModalOpen(true)}
        >
          <TargetIcon width={16} height={16} /> New goal
        </button>
      </div>

      <ErrorToast message={error} onDismiss={() => setError(null)} duration={5000} />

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
                if (statusFilter !== tab.key) setLoading(true);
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
                if (platformFilter !== "") setLoading(true);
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
                  if (platformFilter !== plat) setLoading(true);
                  setPlatformFilter(plat);
                }}
              >
                {PLATFORM_INFO[plat]?.name || plat}
              </button>
            ))}
          </div>
        )}
      </div>

      {loading ? (
        <Loader label="Loading your goals..." />
      ) : goals.length === 0 ? (
        <div className="card goals-empty">
          <span className="goal-icon-badge goal-icon-badge--primary">
            <TargetIcon />
          </span>
          <h2 className="headline-md">No goals found</h2>
          <p className="body-md">
            Create your first verified goal to track problems solved, active coding days, or rating milestones.
          </p>
          <button
            type="button"
            className="btn btn--primary"
            onClick={() => setIsModalOpen(true)}
          >
            Create a goal
          </button>
        </div>
      ) : (
        <div className="goals-grid">
          {goals.map((goal) => {
            const pInfo = PLATFORM_INFO[goal.platform] || {
              name: goal.platform,
              accent: "primary",
              Icon: TargetIcon,
            };
            const Icon = pInfo.Icon;
            const isBusy = busyGoalId === goal._id;

            return (
              <article key={goal._id} className="card goal-card">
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
                  <span className={`pill goal-status-pill goal-status-pill--${goal.status}`}>
                    {goal.status}
                  </span>
                </div>

                <h3 className="title-lg goal-card__title">{goal.title}</h3>

                <div className="goal-card__progress">
                  <div className="goal-card__progress-row">
                    <span className="mono">
                      {goal.currentProgress} / {goal.targetValue} {goal.unit}
                    </span>
                    <span className="title-lg">{goal.percentage}%</span>
                  </div>
                  <div className="goal-progress__track" aria-hidden="true">
                    <div
                      className={`goal-progress__fill goal-progress__fill--${pInfo.accent}`}
                      style={{ width: `${goal.percentage}%` }}
                    />
                  </div>
                  <div className="goal-card__progress-meta body-md">
                    <span>{goal.remainingTarget} {goal.unit} remaining</span>
                    <span>
                      {goal.deadlineInfo?.isExpired
                        ? `Ended ${goal.deadlineInfo.deadlineDateKey}`
                        : `${goal.deadlineInfo?.daysRemaining ?? 0}d left (${goal.deadlineInfo?.deadlineDateKey})`}
                    </span>
                  </div>
                </div>

                <div className="goal-card__actions">
                  {goal.status === "active" && (
                    <button
                      type="button"
                      className="btn btn--secondary"
                      disabled={isBusy}
                      onClick={() => handleCancelGoal(goal._id)}
                    >
                      Cancel goal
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
              </article>
            );
          })}
        </div>
      )}

      <GoalCreateModal
        isOpen={isModalOpen}
        onClose={() => setIsModalOpen(false)}
        onCreated={handleGoalCreated}
      />
    </div>
  );
};

export default Goals;
