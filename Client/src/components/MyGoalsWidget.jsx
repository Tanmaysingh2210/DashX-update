import { useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { useAuth } from "../context/AuthContext";
import {
  fetchAvailableGoalMetrics,
  fetchGoals,
  getGoalPlatformCacheKey,
} from "../api/goals";
import { ArrowRightIcon, TargetIcon } from "./Icons";
import {
  formatShortDateKey,
  getPlatformMeta,
  isApproachingDeadline,
} from "../utils/goalHelpers";
import "./MyGoalsWidget.css";

const MAX_WIDGET_GOALS = 3;

const MyGoalsWidget = ({ onCreateGoal, onSelectGoal, refreshKey = 0 }) => {
  const { user } = useAuth();
  const cacheKey = getGoalPlatformCacheKey(user);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [activeGoals, setActiveGoals] = useState([]);
  const [hasVerifiablePlatforms, setHasVerifiablePlatforms] = useState(true);
  const [retryNonce, setRetryNonce] = useState(0);

  useEffect(() => {
    let active = true;
    Promise.all([
      fetchGoals({ status: "active" }),
      fetchAvailableGoalMetrics({ cacheKey }).catch(() => null),
    ])
      .then(([goalsList, catalogue]) => {
        if (!active) return;
        setActiveGoals(goalsList);
        if (catalogue?.connectedPlatforms) {
          setHasVerifiablePlatforms(
            catalogue.connectedPlatforms.some((p) => p.verifiable)
          );
        }
        setError(null);
      })
      .catch((err) => {
        if (!active) return;
        setError(err.response?.data?.message || "Couldn't load active goals.");
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
    };
  }, [refreshKey, retryNonce, cacheKey]);

  const prioritizedGoals = useMemo(() => {
    return [...activeGoals]
      .sort(
        (a, b) =>
          (a.deadlineInfo?.daysRemaining ?? 9999) -
          (b.deadlineInfo?.daysRemaining ?? 9999)
      )
      .slice(0, MAX_WIDGET_GOALS);
  }, [activeGoals]);

  return (
    <section className="card my-goals-widget fade-up" aria-label="My active goals">
      <div className="my-goals-widget__header">
        <div className="my-goals-widget__title-row">
          <span className="goal-icon-badge goal-icon-badge--primary">
            <TargetIcon width={16} height={16} />
          </span>
          <div>
            <div className="my-goals-widget__title-line">
              <h2 className="title-lg">My goals</h2>
              {!loading && activeGoals.length > 0 && (
                <span className="pill goal-status-pill--active">{activeGoals.length} active</span>
              )}
            </div>
            <p className="body-md my-goals-widget__sub">
              Verified progress toward your active milestones
            </p>
          </div>
        </div>

        <div className="my-goals-widget__actions">
          <Link to="/goals" className="btn btn--ghost">
            View all{activeGoals.length > MAX_WIDGET_GOALS ? ` (${activeGoals.length})` : ""}{" "}
            <ArrowRightIcon />
          </Link>
          <button
            type="button"
            className="btn btn--secondary my-goals-widget__create-btn"
            onClick={onCreateGoal}
          >
            + Create goal
          </button>
        </div>
      </div>

      {loading ? (
        <div className="my-goals-widget__grid" role="status" aria-label="Loading goals">
          {[0, 1, 2].map((idx) => (
            <div key={idx} className="my-goals-item my-goals-item--skeleton">
              <div className="skeleton-line skeleton-line--sm" />
              <div className="skeleton-line skeleton-line--lg" />
              <div className="skeleton-line skeleton-line--sm" />
            </div>
          ))}
        </div>
      ) : error ? (
        <div className="my-goals-widget__error body-md">
          <span>{error}</span>
          <button
            type="button"
            className="btn btn--secondary"
            onClick={() => {
              setLoading(true);
              setRetryNonce((n) => n + 1);
            }}
          >
            Retry
          </button>
        </div>
      ) : !hasVerifiablePlatforms && activeGoals.length === 0 ? (
        <div className="my-goals-widget__empty">
          <p className="body-md">
            Connect GitHub, LeetCode, or Codeforces to create automatically verified coding goals.
          </p>
          <Link to="/settings" className="btn btn--secondary">
            Connect platforms
          </Link>
        </div>
      ) : prioritizedGoals.length === 0 ? (
        <div className="my-goals-widget__empty">
          <p className="body-md">
            No active goals yet. Try <strong>&ldquo;Solve 30 unique LeetCode problems&rdquo;</strong> or{" "}
            <strong>&ldquo;Be active on GitHub for 20 days&rdquo;</strong>.
          </p>
          <button type="button" className="btn btn--primary" onClick={onCreateGoal}>
            Create your first goal
          </button>
        </div>
      ) : (
        <div className="my-goals-widget__grid">
          {prioritizedGoals.map((goal) => {
            const pInfo = getPlatformMeta(goal.platform);
            const Icon = pInfo.Icon;
            const dueSoon = isApproachingDeadline(goal);
            const recentChange = Number(goal.recentChange || 0);

            return (
              <button
                key={goal._id}
                type="button"
                className={`my-goals-item ${dueSoon ? "my-goals-item--due-soon" : ""}`}
                onClick={() => onSelectGoal?.(goal._id)}
              >
                <div className="my-goals-item__top">
                  <span className="my-goals-item__plat">
                    <span className={`goal-icon-badge goal-icon-badge--${pInfo.accent}`}>
                      <Icon width={15} height={15} />
                    </span>
                    <span className="label-md">{pInfo.name}</span>
                  </span>
                  <div className="my-goals-item__badges">
                    {recentChange > 0 && (
                      <span className="pill pill--success">+{recentChange} recent</span>
                    )}
                    {dueSoon && (
                      <span className="pill goal-due-pill">
                        {goal.deadlineInfo?.daysRemaining}d left
                      </span>
                    )}
                  </div>
                </div>

                <p className="title-lg my-goals-item__title">{goal.title}</p>

                <div className="my-goals-item__progress">
                  <div className="goal-progress__track" aria-hidden="true">
                    <div
                      className={`goal-progress__fill goal-progress__fill--${pInfo.accent}`}
                      style={{ width: `${goal.percentage}%` }}
                    />
                  </div>
                  <div className="my-goals-item__meta body-md">
                    <span className="mono">
                      {goal.currentProgress}/{goal.targetValue} {goal.unit} ({goal.percentage}%)
                    </span>
                    <span>
                      Due {formatShortDateKey(goal.deadlineInfo?.deadlineDateKey)}
                    </span>
                  </div>
                </div>
              </button>
            );
          })}
        </div>
      )}
    </section>
  );
};

export default MyGoalsWidget;
