import { useEffect, useMemo, useRef, useState } from "react";
import { cancelGoal, deleteGoal, fetchGoalById } from "../api/goals";
import {
  formatEventSourceLabel,
  formatGoalDateKey,
  formatShortDateKey,
  getPlatformMeta,
} from "../utils/goalHelpers";
import { CalendarIcon, ClockIcon, TargetIcon } from "./Icons";
import "./GoalDetailsModal.css";

const GoalDetailsModal = ({ goalId, onClose, onUpdated }) => {
  if (!goalId) return null;
  return <GoalDetailsContent key={goalId} goalId={goalId} onClose={onClose} onUpdated={onUpdated} />;
};

const GoalDetailsContent = ({ goalId, onClose, onUpdated }) => {
  const dialogRef = useRef(null);
  const onCloseRef = useRef(onClose);
  const busyRef = useRef(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [details, setDetails] = useState(null);
  const [busy, setBusy] = useState(false);
  const [hoveredIdx, setHoveredIdx] = useState(null);
  const [reloadNonce, setReloadNonce] = useState(0);

  useEffect(() => {
    let active = true;
    fetchGoalById(goalId)
      .then((data) => {
        if (!active) return;
        setDetails(data);
        setError(null);
      })
      .catch((err) => {
        if (!active) return;
        setError(err.response?.data?.message || "Failed to load goal details.");
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [goalId, reloadNonce]);

  useEffect(() => {
    onCloseRef.current = onClose;
    busyRef.current = busy;
  }, [onClose, busy]);

  useEffect(() => {
    dialogRef.current?.focus();
    const onKeyDown = (e) => {
      if (e.key === "Escape" && !busyRef.current) onCloseRef.current();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  const handleCancel = async () => {
    setBusy(true);
    setError(null);
    try {
      await cancelGoal(goalId);
      onUpdated?.("Goal cancelled.");
      onClose();
    } catch (err) {
      setError(err.response?.data?.message || "Failed to cancel goal.");
    } finally {
      setBusy(false);
    }
  };

  const handleDelete = async () => {
    if (!confirm("Remove this goal? Verified historical records remain preserved.")) return;
    setBusy(true);
    setError(null);
    try {
      await deleteGoal(goalId);
      onUpdated?.("Goal deleted. Historical activity records remain preserved.");
      onClose();
    } catch (err) {
      setError(err.response?.data?.message || "Failed to delete goal.");
    } finally {
      setBusy(false);
    }
  };

  const goal = details?.goal;
  const progress = details?.progress;
  const history = useMemo(() => details?.progressHistory || [], [details]);
  const recentEvents = useMemo(() => details?.recentEvents || [], [details]);
  const pMeta = getPlatformMeta(goal?.platform);
  const Icon = pMeta.Icon || TargetIcon;

  return (
    <div
      className="goal-modal-backdrop"
      onClick={() => !busy && onClose()}
      role="presentation"
    >
      <div
        ref={dialogRef}
        className="goal-details-modal card"
        role="dialog"
        aria-modal="true"
        aria-labelledby="goal-details-title"
        tabIndex={-1}
        onClick={(e) => e.stopPropagation()}
      >
        {loading ? (
          <div className="goal-details__skeleton" role="status" aria-label="Loading goal details">
            <div className="skeleton-line skeleton-line--lg" />
            <div className="skeleton-line skeleton-line--sm" />
            <div className="skeleton-block" />
            <div className="skeleton-block skeleton-block--chart" />
          </div>
        ) : error && !goal ? (
          <div className="goal-alert goal-alert--error" role="alert">
            <span>{error}</span>
            <div className="goal-details__retry-actions">
              <button
                type="button"
                className="btn btn--secondary"
                onClick={() => {
                  setLoading(true);
                  setReloadNonce((n) => n + 1);
                }}
              >
                Retry
              </button>
              <button type="button" className="btn btn--ghost" onClick={onClose}>
                Close
              </button>
            </div>
          </div>
        ) : goal ? (
          <>
            <div className="goal-modal__header">
              <div className="goal-modal__title-wrap">
                <span className={`goal-icon-badge goal-icon-badge--${pMeta.accent}`}>
                  <Icon />
                </span>
                <div>
                  <div className="goal-details__eyebrow">
                    <span className="label-md">{pMeta.name}</span>
                    <span className="body-md">·</span>
                    <span className="body-md">{goal.metricDisplayName}</span>
                  </div>
                  <h2 id="goal-details-title" className="headline-md">
                    {goal.title}
                  </h2>
                </div>
              </div>
              <div className="goal-details__head-right">
                <span className={`pill goal-status-pill goal-status-pill--${goal.status}`}>
                  {goal.status}
                </span>
                <button
                  type="button"
                  className="goal-modal__close"
                  onClick={onClose}
                  disabled={busy}
                  aria-label="Close goal details"
                >
                  ✕
                </button>
              </div>
            </div>

            <div className="goal-details__body">
              {error && (
                <div className="goal-alert goal-alert--error" role="alert">
                  {error}
                </div>
              )}

              {/* Result / Outcome Notice */}
              {goal.status === "completed" && (
                <div className="goal-outcome-banner goal-outcome-banner--completed">
                  <strong>Goal achieved</strong>
                  <span>
                    Target met
                    {goal.completedAt
                      ? ` on ${new Date(goal.completedAt).toLocaleDateString("en-US", {
                          month: "short",
                          day: "numeric",
                          year: "numeric",
                        })}`
                      : ""}
                    . Final verified progress ({goal.currentProgress} {goal.unit}) is preserved.
                  </span>
                </div>
              )}
              {goal.status === "failed" && (
                <div className="goal-outcome-banner goal-outcome-banner--failed">
                  <strong>Deadline missed</strong>
                  <span>
                    Ended on {formatGoalDateKey(goal.deadlineInfo?.deadlineDateKey)} with{" "}
                    {goal.currentProgress} / {goal.targetValue} {goal.unit} verified.
                  </span>
                </div>
              )}
              {goal.status === "cancelled" && (
                <div className="goal-outcome-banner goal-outcome-banner--cancelled">
                  <strong>Goal cancelled</strong>
                  <span>
                    Tracking stopped at {goal.currentProgress} / {goal.targetValue} {goal.unit}.
                    Existing verified history is preserved.
                  </span>
                </div>
              )}

              {/* Progress Overview */}
              <div className="goal-details__summary">
                <div className="goal-card__progress-row">
                  <span className="title-lg mono">
                    {goal.currentProgress} / {goal.targetValue} {goal.unit}
                  </span>
                  <span className="headline-md">{goal.percentage}%</span>
                </div>
                <div className="goal-progress__track" aria-hidden="true">
                  <div
                    className={`goal-progress__fill goal-progress__fill--${pMeta.accent}`}
                    style={{ width: `${goal.percentage}%` }}
                  />
                </div>
                <div className="goal-details__stats-grid">
                  <div className="goal-stat-chip">
                    <span className="label-md">Remaining</span>
                    <span className="mono">{goal.remainingTarget} {goal.unit}</span>
                  </div>
                  <div className="goal-stat-chip">
                    <span className="label-md">Start date</span>
                    <span className="mono">
                      <CalendarIcon width={13} height={13} />{" "}
                      {formatShortDateKey(goal.deadlineInfo?.startDateKey)}
                    </span>
                  </div>
                  <div className="goal-stat-chip">
                    <span className="label-md">Deadline</span>
                    <span className="mono">
                      <ClockIcon width={13} height={13} />{" "}
                      {formatShortDateKey(goal.deadlineInfo?.deadlineDateKey)} (
                      {goal.status === "active"
                        ? `${goal.deadlineInfo?.daysRemaining ?? 0}d left`
                        : goal.status}
                      )
                    </span>
                  </div>
                  <div className="goal-stat-chip">
                    <span className="label-md">Verified events</span>
                    <span className="mono">{progress?.eventsCount ?? 0} ({goal.timezone})</span>
                  </div>
                </div>
              </div>

              {/* Description & Metric Rules */}
              {(goal.metricDescription || goal.countingRule) && (
                <div className="goal-info-box">
                  {goal.metricDescription && (
                    <div className="goal-info-box__row">
                      <span className="label-md">Description</span>
                      <p className="body-md">{goal.metricDescription}</p>
                    </div>
                  )}
                  {goal.countingRule && (
                    <div className="goal-info-box__row">
                      <span className="label-md">Verified counting rule</span>
                      <p className="body-md">{goal.countingRule}</p>
                    </div>
                  )}
                  {goal.limitations && (
                    <div className="goal-info-box__row">
                      <span className="label-md">Limitations</span>
                      <p className="body-md">{goal.limitations}</p>
                    </div>
                  )}
                </div>
              )}

              {/* Daily Progress Chart */}
              <div className="goal-details__section">
                <h3 className="title-lg">Progress history</h3>
                {history.length > 0 ? (
                  <>
                    <GoalProgressChart
                      history={history}
                      targetValue={goal.targetValue}
                      unit={goal.unit}
                      hoveredIdx={hoveredIdx}
                      onHover={setHoveredIdx}
                    />
                    <ul className="goal-history-list">
                      {[...history].reverse().slice(0, 8).map((snap) => (
                        <li key={snap.date} className="goal-history-item">
                          <span className="mono">{formatShortDateKey(snap.date)}</span>
                          <span className="body-md">
                            {snap.progressValue} / {snap.targetValue} {goal.unit}
                          </span>
                          <span className="pill goal-pill--accent">{snap.percentage}%</span>
                        </li>
                      ))}
                    </ul>
                  </>
                ) : (
                  <p className="body-md goal-details__muted">
                    No daily snapshots recorded yet. Progress updates automatically when synced platform activity qualifies.
                  </p>
                )}
              </div>

              {/* Recent Verified Contributions */}
              <div className="goal-details__section">
                <h3 className="title-lg">Recent verified contributions</h3>
                {recentEvents.length > 0 ? (
                  <ul className="goal-history-list">
                    {recentEvents.map((ev) => (
                      <li key={ev._id || ev.sourceEventId} className="goal-history-item">
                        <span className="mono">{formatShortDateKey(ev.eventDate)}</span>
                        <span className="body-md">{formatEventSourceLabel(ev)}</span>
                        <span className="pill pill--success">
                          +{ev.contribution} {goal.unit}
                        </span>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="body-md goal-details__muted">
                    No verified contribution events logged yet.
                  </p>
                )}
              </div>
            </div>

            <div className="goal-modal__footer">
              <button
                type="button"
                className="btn btn--ghost"
                disabled={busy}
                onClick={handleDelete}
              >
                Delete goal
              </button>
              <div className="goal-details__footer-right">
                {goal.status === "active" && (
                  <button
                    type="button"
                    className="btn btn--secondary"
                    disabled={busy}
                    onClick={handleCancel}
                  >
                    Cancel goal
                  </button>
                )}
                <button
                  type="button"
                  className="btn btn--primary"
                  disabled={busy}
                  onClick={onClose}
                >
                  Done
                </button>
              </div>
            </div>
          </>
        ) : null}
      </div>
    </div>
  );
};

const GoalProgressChart = ({ history, targetValue, unit, hoveredIdx, onHover }) => {
  const width = 560;
  const height = 160;
  const padL = 36;
  const padR = 14;
  const padT = 16;
  const padB = 26;
  const innerW = width - padL - padR;
  const innerH = height - padT - padB;

  const maxY = Math.max(targetValue || 1, ...history.map((h) => h.progressValue || 0));

  const coords = history.map((pt, i) => {
    const x =
      history.length === 1
        ? padL + innerW / 2
        : padL + (i / (history.length - 1)) * innerW;
    const y = padT + innerH - ((pt.progressValue || 0) / maxY) * innerH;
    return { x, y, pt };
  });

  const targetY = padT + innerH - ((targetValue || 0) / maxY) * innerH;
  const linePath = coords
    .map((c, idx) => `${idx === 0 ? "M" : "L"}${c.x.toFixed(1)},${c.y.toFixed(1)}`)
    .join(" ");
  const areaPath =
    coords.length > 1
      ? `${linePath} L${coords[coords.length - 1].x.toFixed(1)},${padT + innerH} L${coords[0].x.toFixed(1)},${padT + innerH} Z`
      : "";

  const activePoint = hoveredIdx != null ? coords[hoveredIdx] : coords[coords.length - 1];

  return (
    <div className="goal-chart-wrap">
      {activePoint && (
        <div className="goal-chart-caption body-md">
          <span className="mono">{formatShortDateKey(activePoint.pt.date)}:</span>{" "}
          <strong>
            {activePoint.pt.progressValue} / {targetValue} {unit}
          </strong>{" "}
          ({activePoint.pt.percentage}%)
        </div>
      )}
      <svg
        viewBox={`0 0 ${width} ${height}`}
        className="goal-chart-svg"
        role="img"
        aria-label="Daily goal progress chart"
      >
        <line
          x1={padL}
          y1={targetY}
          x2={width - padR}
          y2={targetY}
          stroke="rgba(123, 219, 128, 0.45)"
          strokeDasharray="4 4"
          strokeWidth="1"
        />
        <text x={padL - 6} y={targetY + 3} textAnchor="end" className="goal-chart-label">
          {targetValue}
        </text>
        <text x={padL - 6} y={padT + innerH + 3} textAnchor="end" className="goal-chart-label">
          0
        </text>
        {areaPath && <path d={areaPath} fill="rgba(192, 132, 252, 0.14)" />}
        {coords.length > 1 && (
          <path
            d={linePath}
            fill="none"
            stroke="var(--color-primary)"
            strokeWidth="2.2"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        )}
        {coords.map((c, idx) => (
          <g key={c.pt.date}>
            <circle
              cx={c.x}
              cy={c.y}
              r={hoveredIdx === idx ? 5 : 3.5}
              fill="var(--color-primary)"
              stroke="var(--color-surface)"
              strokeWidth="1.5"
              onMouseEnter={() => onHover(idx)}
              onMouseLeave={() => onHover(null)}
              style={{ cursor: "pointer" }}
            />
          </g>
        ))}
        {coords.length >= 1 && (
          <>
            <text x={coords[0].x} y={height - 6} textAnchor="middle" className="goal-chart-label">
              {formatShortDateKey(coords[0].pt.date)}
            </text>
            {coords.length > 1 && (
              <text
                x={coords[coords.length - 1].x}
                y={height - 6}
                textAnchor="middle"
                className="goal-chart-label"
              >
                {formatShortDateKey(coords[coords.length - 1].pt.date)}
              </text>
            )}
          </>
        )}
      </svg>
    </div>
  );
};

export default GoalDetailsModal;
