import { useState, useEffect, useRef, useMemo } from "react";
import { CodeforcesIcon } from "./CodeforcesIcon";
import { LeetCodeIcon, TrendIcon } from "./Icons";
import "./CodeforcesRatingGraph.css";

const CF_COLOR = "#38bdf8";
const LC_COLOR = "#ffb867";

const formatPointDate = (unixSeconds) =>
  new Date(unixSeconds * 1000).toLocaleDateString(undefined, {
    year: "numeric",
    month: "short",
    day: "numeric",
  });

/**
 * Unified Contest Rating Progression Graph (Codeforces + LeetCode).
 * Renders Codeforces as a solid cyan line with circle markers and
 * LeetCode as a dashed amber line with diamond markers on shared axes.
 */
const CodeforcesRatingGraph = ({
  ratingHistory = [],
  handle,
  leetcodeHistory = [],
  leetcodeUsername,
}) => {
  const wrapRef = useRef(null);
  const [tooltip, setTooltip] = useState(null);
  const [seriesFilter, setSeriesFilter] = useState("all");
  const [dimensions, setDimensions] = useState({ width: 600, height: 240 });

  const cfSeries = useMemo(
    () =>
      (ratingHistory || []).map((entry) => {
        const change =
          entry.oldRating != null ? entry.newRating - entry.oldRating : null;
        return {
          platform: "codeforces",
          label: "Codeforces",
          time: entry.ratingUpdateTimeSeconds,
          rating: entry.newRating,
          change,
          rank: entry.rank ?? null,
          contest: entry.contestName,
          date: formatPointDate(entry.ratingUpdateTimeSeconds),
          meta: null,
        };
      }),
    [ratingHistory]
  );

  const lcSeries = useMemo(() => {
    const list = leetcodeHistory || [];
    return list.map((entry, idx) => {
      const prev = idx > 0 ? list[idx - 1].rating : null;
      const change = prev != null ? entry.rating - prev : null;
      return {
        platform: "leetcode",
        label: "LeetCode",
        time: entry.startTimeSeconds,
        rating: entry.rating,
        change,
        rank: entry.ranking ?? null,
        contest: entry.contestTitle,
        date: formatPointDate(entry.startTimeSeconds),
        meta:
          entry.problemsSolved != null && entry.totalProblems != null
            ? `${entry.problemsSolved}/${entry.totalProblems} solved`
            : null,
      };
    });
  }, [leetcodeHistory]);

  const hasCf = cfSeries.length > 0;
  const hasLc = lcSeries.length > 0;
  const hasData = hasCf || hasLc;

  useEffect(() => {
    if (!hasData) return;
    const el = wrapRef.current;
    if (!el) return;
    const observer = new ResizeObserver((entries) => {
      for (const entry of entries) {
        const nextWidth = Math.round(entry.contentRect.width);
        if (!nextWidth) continue;
        setDimensions((prev) =>
          prev.width === nextWidth ? prev : { width: nextWidth, height: 240 }
        );
      }
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, [hasData]);

  const activeFilter =
    (seriesFilter === "codeforces" && !hasCf) ||
    (seriesFilter === "leetcode" && !hasLc)
      ? "all"
      : seriesFilter;

  const showCf = hasCf && (activeFilter === "all" || activeFilter === "codeforces");
  const showLc = hasLc && (activeFilter === "all" || activeFilter === "leetcode");

  const visiblePoints = useMemo(() => {
    const combined = [];
    if (showCf) combined.push(...cfSeries);
    if (showLc) combined.push(...lcSeries);
    return combined;
  }, [showCf, showLc, cfSeries, lcSeries]);

  if (!hasCf && !hasLc) {
    return (
      <div className="cf-graph cf-graph--empty">
        <TrendIcon width={32} height={32} style={{ opacity: 0.35 }} />
        <p className="body-md">No contest rating history yet.</p>
      </div>
    );
  }

  const { width, height } = dimensions;
  const PADDING = { top: 20, right: 24, bottom: 40, left: 48 };
  const plotW = Math.max(100, width - PADDING.left - PADDING.right);
  const plotH = height - PADDING.top - PADDING.bottom;

  const allRatings = visiblePoints.map((p) => p.rating);
  const minRating = Math.max(0, Math.min(...allRatings) - 100);
  const maxRating = Math.max(...allRatings) + 100;
  const ratingRange = maxRating - minRating || 1;

  const toY = (r) =>
    PADDING.top + plotH - ((r - minRating) / ratingRange) * plotH;

  // Map each series across the full plot width so Codeforces & LeetCode overlap directly
  // regardless of calendar date gaps between platforms.
  const buildGeometry = (series) => {
    const len = series.length;
    const pts = series.map((p, i) => ({
      ...p,
      x:
        len === 1
          ? PADDING.left + plotW * 0.5
          : PADDING.left + (i / (len - 1)) * plotW,
      y: toY(p.rating),
    }));
    const lineD = pts
      .map((p, i) => `${i === 0 ? "M" : "L"} ${p.x.toFixed(1)} ${p.y.toFixed(1)}`)
      .join(" ");
    const baseY = (PADDING.top + plotH).toFixed(1);
    const fillD =
      pts.length > 1
        ? `${lineD} L ${pts[pts.length - 1].x.toFixed(1)} ${baseY} L ${pts[0].x.toFixed(1)} ${baseY} Z`
        : "";
    return { pts, lineD, fillD };
  };

  const cfGeo = showCf ? buildGeometry(cfSeries) : { pts: [], lineD: "", fillD: "" };
  const lcGeo = showLc ? buildGeometry(lcSeries) : { pts: [], lineD: "", fillD: "" };
  const plottedPoints = [...cfGeo.pts, ...lcGeo.pts];

  const yTicks = Array.from({ length: 5 }, (_, i) => {
    const r = Math.round(minRating + (ratingRange * i) / 4);
    return { r, y: toY(r) };
  });

  const handleMouseMove = (e) => {
    const el = wrapRef.current;
    if (!el || plottedPoints.length === 0) return;
    const rect = el.getBoundingClientRect();
    const mx = e.clientX - rect.left;
    const my = e.clientY - rect.top;

    let closest = null;
    let minDist = Infinity;
    for (const p of plottedPoints) {
      const dist = Math.hypot(p.x - mx, p.y - my);
      if (dist < minDist) {
        minDist = dist;
        closest = p;
      }
    }

    if (closest && minDist < 55) {
      setTooltip(closest);
    } else {
      setTooltip(null);
    }
  };

  const cfPeak = hasCf ? Math.max(...cfSeries.map((p) => p.rating)) : null;
  const cfCurrent = hasCf ? cfSeries[cfSeries.length - 1].rating : null;
  const lcPeak = hasLc ? Math.max(...lcSeries.map((p) => p.rating)) : null;
  const lcCurrent = hasLc ? lcSeries[lcSeries.length - 1].rating : null;

  return (
    <div className="cf-graph">
      <div className="cf-graph__header">
        <div className="cf-graph__title-group">
          <div className="cf-graph__title-row">
            <TrendIcon width={16} height={16} />
            <span className="label-md">Contest rating progression</span>
            {handle && (
              <a
                href={`https://codeforces.com/profile/${handle}`}
                target="_blank"
                rel="noopener noreferrer"
                className="cf-graph__handle-link cf-graph__handle-link--cf"
              >
                CF @{handle}
              </a>
            )}
            {leetcodeUsername && (
              <a
                href={`https://leetcode.com/u/${leetcodeUsername}`}
                target="_blank"
                rel="noopener noreferrer"
                className="cf-graph__handle-link cf-graph__handle-link--lc"
              >
                LC @{leetcodeUsername}
              </a>
            )}
          </div>

          <div className="cf-graph__legend">
            {hasCf && (
              <span className="label-md cf-graph__series-summary">
                <span className="cf-graph__swatch cf-graph__swatch--cf" />
                CF: {cfSeries.length} contest{cfSeries.length !== 1 ? "s" : ""} · Peak{" "}
                <strong>{cfPeak}</strong> · Current <strong>{cfCurrent}</strong>
              </span>
            )}
            {hasLc && (
              <span className="label-md cf-graph__series-summary">
                <span className="cf-graph__swatch cf-graph__swatch--lc" />
                LC: {lcSeries.length} contest{lcSeries.length !== 1 ? "s" : ""} · Peak{" "}
                <strong>{lcPeak}</strong> · Current <strong>{lcCurrent}</strong>
              </span>
            )}
          </div>
        </div>

        {hasCf && hasLc && (
          <div className="cf-graph__controls">
            <div className="cf-graph__filters" role="group" aria-label="Filter rating plot">
              <button
                type="button"
                className={`cf-graph__filter-btn ${activeFilter === "all" ? "active" : ""}`}
                onClick={() => setSeriesFilter("all")}
              >
                Both
              </button>
              <button
                type="button"
                className={`cf-graph__filter-btn ${activeFilter === "codeforces" ? "active" : ""}`}
                onClick={() => setSeriesFilter("codeforces")}
              >
                <CodeforcesIcon width={12} height={12} /> Codeforces
              </button>
              <button
                type="button"
                className={`cf-graph__filter-btn ${activeFilter === "leetcode" ? "active" : ""}`}
                onClick={() => setSeriesFilter("leetcode")}
              >
                <LeetCodeIcon width={12} height={12} /> LeetCode
              </button>
            </div>
          </div>
        )}
      </div>

      <div className="cf-graph__svg-wrap" ref={wrapRef}>
        <svg
          width="100%"
          height={height}
          viewBox={`0 0 ${width} ${height}`}
          onMouseMove={handleMouseMove}
          onMouseLeave={() => setTooltip(null)}
          style={{ display: "block" }}
        >
          <defs>
            <linearGradient id="cf-fill-gradient" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor={CF_COLOR} stopOpacity="0.24" />
              <stop offset="100%" stopColor={CF_COLOR} stopOpacity="0.01" />
            </linearGradient>
            <linearGradient id="lc-fill-gradient" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor={LC_COLOR} stopOpacity="0.2" />
              <stop offset="100%" stopColor={LC_COLOR} stopOpacity="0.01" />
            </linearGradient>
          </defs>

          {/* Y-axis grid lines + labels */}
          {yTicks.map(({ r, y }, idx) => (
            <g key={`${r}-${idx}`}>
              <line
                x1={PADDING.left}
                y1={y}
                x2={PADDING.left + plotW}
                y2={y}
                stroke="rgba(192,132,252,0.08)"
                strokeWidth="1"
              />
              <text
                x={PADDING.left - 6}
                y={y}
                textAnchor="end"
                dominantBaseline="middle"
                fontSize="10"
                fill="var(--color-outline)"
              >
                {r}
              </text>
            </g>
          ))}

          {/* LeetCode plot: dashed amber line + diamond markers */}
          {showLc && (
            <g>
              {lcGeo.fillD && <path d={lcGeo.fillD} fill="url(#lc-fill-gradient)" />}
              <path
                d={lcGeo.lineD}
                fill="none"
                stroke={LC_COLOR}
                strokeWidth="2.2"
                strokeDasharray="6 4"
                strokeLinejoin="round"
                strokeLinecap="round"
              />
              {lcGeo.pts.map((p, i) => {
                const isActive =
                  tooltip?.platform === "leetcode" &&
                  tooltip?.contest === p.contest &&
                  tooltip?.time === p.time;
                const size = isActive ? 5 : 3.5;
                return (
                  <polygon
                    key={`lc-${i}`}
                    points={`${p.x},${p.y - size} ${p.x + size},${p.y} ${p.x},${p.y + size} ${p.x - size},${p.y}`}
                    fill={isActive ? LC_COLOR : "var(--color-surface-low)"}
                    stroke={LC_COLOR}
                    strokeWidth="1.6"
                    style={{ cursor: "pointer" }}
                  />
                );
              })}
            </g>
          )}

          {/* Codeforces plot: solid cyan line + circular markers */}
          {showCf && (
            <g>
              {cfGeo.fillD && <path d={cfGeo.fillD} fill="url(#cf-fill-gradient)" />}
              <path
                d={cfGeo.lineD}
                fill="none"
                stroke={CF_COLOR}
                strokeWidth="2.2"
                strokeLinejoin="round"
                strokeLinecap="round"
              />
              {cfGeo.pts.map((p, i) => {
                const isActive =
                  tooltip?.platform === "codeforces" &&
                  tooltip?.contest === p.contest &&
                  tooltip?.time === p.time;
                return (
                  <circle
                    key={`cf-${i}`}
                    cx={p.x}
                    cy={p.y}
                    r={isActive ? 5 : 3.5}
                    fill={isActive ? CF_COLOR : "var(--color-surface-low)"}
                    stroke={CF_COLOR}
                    strokeWidth="1.6"
                    style={{ cursor: "pointer" }}
                  />
                );
              })}
            </g>
          )}

          {/* Hover vertical line */}
          {tooltip && (
            <line
              x1={tooltip.x}
              y1={PADDING.top}
              x2={tooltip.x}
              y2={PADDING.top + plotH}
              stroke={tooltip.platform === "leetcode" ? LC_COLOR : CF_COLOR}
              strokeWidth="1"
              strokeDasharray="4,3"
              opacity="0.55"
            />
          )}
        </svg>

        {tooltip && (
          <div
            className="cf-graph__tooltip"
            style={{
              left: `${Math.min(tooltip.x + 12, Math.max(8, dimensions.width - 250))}px`,
              top: `${Math.max(tooltip.y - 68, 4)}px`,
            }}
          >
            <span
              className={`cf-graph__tooltip-platform ${
                tooltip.platform === "leetcode"
                  ? "cf-graph__tooltip-platform--lc"
                  : "cf-graph__tooltip-platform--cf"
              }`}
            >
              {tooltip.label}
            </span>
            <p className="cf-graph__tooltip-contest">{tooltip.contest}</p>
            <p className="label-md">{tooltip.date}</p>
            {tooltip.rank != null && (
              <div className="cf-graph__tooltip-row">
                <span className="body-md">Rank</span>
                <span className="title-lg">#{tooltip.rank}</span>
              </div>
            )}
            <div className="cf-graph__tooltip-row">
              <span className="body-md">Rating</span>
              <span className="title-lg">
                {tooltip.rating}
                {tooltip.change != null && (
                  <span
                    className="cf-graph__tooltip-change"
                    style={{
                      color:
                        tooltip.change >= 0
                          ? "var(--color-secondary)"
                          : "var(--color-danger)",
                    }}
                  >
                    {" "}
                    ({tooltip.change >= 0 ? "+" : ""}
                    {tooltip.change})
                  </span>
                )}
              </span>
            </div>
            {tooltip.meta && (
              <div className="cf-graph__tooltip-row">
                <span className="body-md">Solved</span>
                <span className="label-md">{tooltip.meta}</span>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
};

export default CodeforcesRatingGraph;
