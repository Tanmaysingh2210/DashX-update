import { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { useAuth } from "../context/AuthContext";
import {
  GitHubIcon,
  LeetCodeIcon,
  TryHackMeIcon,
  ArrowRightIcon,
} from "../components/Icons";
import { CodeforcesIcon } from "../components/CodeforcesIcon";
import {
  ACTIVE_DAY_INDICES,
  DEFAULT_SELECTED_DAY_ID,
  DEMO_DAYS,
  DEMO_WEEKS,
  FILTER_OPTIONS,
  PLATFORM_META,
  getDemoSummary,
} from "../utils/homeDemoData";
import { trackEvent } from "../utils/analyticsHelper";
import "../components/StatCard.css";
import "./Home.css";

const Home3DMatrix = lazy(() => import("../components/Home3DMatrix"));

const PLATFORM_SPECS = [
  {
    id: "github",
    filterId: "gh",
    name: "GitHub",
    protocol: "GraphQL API",
    accent: "secondary",
    icon: <GitHubIcon width={18} height={18} />,
    tracks: "Daily commits, PRs, public repository count & OAuth sign-in",
  },
  {
    id: "leetcode",
    filterId: "lc",
    name: "LeetCode",
    protocol: "GraphQL API",
    accent: "tertiary",
    icon: <LeetCodeIcon width={18} height={18} />,
    tracks: "Submission calendar, Easy/Med/Hard solved & contest rating curve",
  },
  {
    id: "codeforces",
    filterId: "cf",
    name: "Codeforces",
    protocol: "Official REST API",
    accent: "info",
    icon: <CodeforcesIcon width={18} height={18} />,
    tracks: "Daily submissions, unique solved problems, rating/rank & contest graph",
  },
  {
    id: "tryhackme",
    filterId: "thm",
    name: "TryHackMe",
    protocol: "Public REST API",
    accent: "danger",
    icon: <TryHackMeIcon width={18} height={18} />,
    tracks: "Yearly lab events, completed rooms, rank tier & level progress",
  },
];

const Home = () => {
  const { isAuthenticated, loading, loginWithGitHub } = useAuth();
  const navigate = useNavigate();

  const [activeFilter, setActiveFilter] = useState("all");
  const [selectedDayId, setSelectedDayId] = useState(DEFAULT_SELECTED_DAY_ID);

  const stageRef = useRef(null);
  const cardRef = useRef(null);
  const drag3DRef = useRef(false);

  const handleDragStateChange = useCallback((dragging) => {
    drag3DRef.current = dragging;
  }, []);

  const handleGitHubLogin = () => {
    trackEvent("login_attempt", { provider: "github" });
    loginWithGitHub();
  };

  useEffect(() => {
    if (!loading && isAuthenticated) {
      navigate("/dashboard", { replace: true });
    }
  }, [loading, isAuthenticated, navigate]);

  // Subtle damped CSS perspective tilt around the preview chassis (pauses during WebGL drag)
  useEffect(() => {
    const stage = stageRef.current;
    const card = cardRef.current;
    if (!stage || !card) return undefined;

    const reduced = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    const coarse = window.matchMedia?.("(pointer: coarse)").matches;
    if (reduced || coarse) return undefined;

    let targetRx = 1.6;
    let targetRy = -2.2;
    let currentRx = 1.6;
    let currentRy = -2.2;
    let rafId = 0;

    const onMove = (e) => {
      if (drag3DRef.current) return;
      const rect = stage.getBoundingClientRect();
      const nx = ((e.clientX - rect.left) / rect.width - 0.5) * 2;
      const ny = ((e.clientY - rect.top) / rect.height - 0.5) * 2;
      targetRy = nx * 3.0;
      targetRx = -ny * 2.2;
    };

    const onLeave = () => {
      targetRx = 1.6;
      targetRy = -2.2;
    };

    const tick = () => {
      if (drag3DRef.current) {
        targetRx = 0;
        targetRy = 0;
      }
      currentRx += (targetRx - currentRx) * 0.08;
      currentRy += (targetRy - currentRy) * 0.08;
      card.style.setProperty("--tilt-x", `${currentRx.toFixed(2)}deg`);
      card.style.setProperty("--tilt-y", `${currentRy.toFixed(2)}deg`);
      rafId = requestAnimationFrame(tick);
    };

    stage.addEventListener("pointermove", onMove);
    stage.addEventListener("pointerleave", onLeave);
    rafId = requestAnimationFrame(tick);

    return () => {
      cancelAnimationFrame(rafId);
      stage.removeEventListener("pointermove", onMove);
      stage.removeEventListener("pointerleave", onLeave);
    };
  }, []);

  const handleCardSpotlight = (e) => {
    const rect = e.currentTarget.getBoundingClientRect();
    e.currentTarget.style.setProperty("--mx", `${e.clientX - rect.left}px`);
    e.currentTarget.style.setProperty("--my", `${e.clientY - rect.top}px`);
  };

  const summary = useMemo(() => getDemoSummary(activeFilter), [activeFilter]);
  const selectedDay = DEMO_DAYS[selectedDayId] || DEMO_DAYS[DEFAULT_SELECTED_DAY_ID];

  const filteredActiveDays = useMemo(() => {
    if (activeFilter === "all") return ACTIVE_DAY_INDICES;
    return DEMO_DAYS.filter((d) => d[activeFilter] > 0).map((d) => d.id);
  }, [activeFilter]);

  const activeDayPos = filteredActiveDays.indexOf(selectedDay.id);

  const stepActiveDay = (direction) => {
    if (filteredActiveDays.length === 0) return;
    if (activeDayPos === -1) {
      setSelectedDayId(
        direction > 0
          ? filteredActiveDays[0]
          : filteredActiveDays[filteredActiveDays.length - 1]
      );
      return;
    }
    const nextIdx =
      (activeDayPos + direction + filteredActiveDays.length) % filteredActiveDays.length;
    setSelectedDayId(filteredActiveDays[nextIdx]);
  };

  const getFallbackCellClass = (day) => {
    const value = activeFilter === "all" ? day.total : day[activeFilter];
    if (value <= 0) return "home-preview__cell home-preview__cell--empty";

    const maxRef = activeFilter === "all" ? 18 : 10;
    const level = Math.min(4, Math.max(1, Math.ceil((value / maxRef) * 4)));
    if (activeFilter !== "all") {
      const map = { gh: "github", lc: "leetcode", cf: "codeforces", thm: "tryhackme" };
      return `home-preview__cell home-preview__cell--${map[activeFilter]}-${level}`;
    }
    if (day.activeCount >= 2) return `home-preview__cell home-preview__cell--combined-${level}`;
    const map = { gh: "github", lc: "leetcode", cf: "codeforces", thm: "tryhackme" };
    return `home-preview__cell home-preview__cell--${map[day.dominant] || "combined"}-${level}`;
  };

  // WebGL unavailable fallback using identical sample data & click inspection
  const gridFallback = (
    <div className="home-preview__heatmap-scroll">
      <div className="home-preview__grid home-preview__grid--16">
        {DEMO_WEEKS.map((week, wi) => (
          <div key={wi} className="home-preview__col">
            {week.map((day) => (
              <button
                key={day.id}
                type="button"
                aria-label={`${day.dateLabel}: ${day.total} total activities`}
                onClick={() => setSelectedDayId(day.id)}
                className={`${getFallbackCellClass(day)} ${
                  selectedDayId === day.id ? "is-selected" : ""
                }`}
              />
            ))}
          </div>
        ))}
      </div>
    </div>
  );

  return (
    <main className="home">
      {/* ═══════════════════════════════════════
          HERO — PRODUCT STORY + 3D DEMO STAGE
      ═══════════════════════════════════════ */}
      <section className="home__hero page">
        <div className="home__hero-copy">
          <p className="home__kicker mono">
            GITHUB · LEETCODE · CODEFORCES · TRYHACKME
          </p>

          <h1 className="home__headline">
            One honest record of your daily engineering work.
          </h1>

          <p className="home__subtitle">
            Building apps on GitHub, solving DSA on LeetCode, competing on Codeforces,
            or completing TryHackMe rooms—DashX unifies every platform into one streak,
            heatmap, and shareable developer profile.
          </p>

          <div className="home__cta-row">
            <button
              type="button"
              className="btn btn--primary home__cta-primary"
              onClick={handleGitHubLogin}
            >
              <GitHubIcon width={18} height={18} />
              Continue with GitHub
              <ArrowRightIcon />
            </button>

            <a href="#platforms" className="btn btn--secondary home__cta-secondary">
              Explore integrations
            </a>
          </div>

          <p className="home__auth-note">
            Uses GitHub OAuth for sign-in only. Connect LeetCode, Codeforces, or TryHackMe anytime from Settings.
          </p>
        </div>

        {/* Right: Interactive 3D Activity Landscape showcase */}
        <div
          id="preview"
          ref={stageRef}
          className="home__hero-stage"
          aria-label="Interactive 3D developer activity landscape demo"
        >
          <div ref={cardRef} className="home-preview home-preview--3d">
            <div className="home-preview__float-chip mono" aria-hidden="true">
              <span className="home-preview__float-dot" />
              LIVE DEMO
            </div>

            <div className="home-preview__topbar">
              <div className="home-preview__user">
                <span className="home-preview__dot" />
                <span className="mono home-preview__url">SAMPLE DEVELOPER PROFILE</span>
              </div>
              <span className="pill pill--success pill--dot home-preview__sync-pill">
                SAMPLE DATA
              </span>
            </div>

            <div className="home-preview__intro">
              <div className="home-preview__intro-copy">
                <span className="label-md home-preview__landscape-title">3D ACTIVITY LANDSCAPE</span>
                <p className="home-preview__landscape-sub">
                  Explore how your engineering activity comes together across multiple platforms.
                </p>
              </div>
            </div>

            {/* Interactive Platform Filters */}
            <div className="home-preview__tabs" role="tablist" aria-label="Filter 3D activity by platform">
              {FILTER_OPTIONS.map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  role="tab"
                  aria-selected={activeFilter === opt.id}
                  className={`home-preview__tab ${activeFilter === opt.id ? "is-active" : ""}`}
                  onClick={() => setActiveFilter(opt.id)}
                >
                  {opt.id !== "all" && (
                    <span className={`home-preview__tab-dot home-preview__tab-dot--${opt.accent}`} />
                  )}
                  {opt.label}
                </button>
              ))}
            </div>

            {/* Sample Summary Metrics synchronized with selected filter */}
            <div className="home-preview__summary-strip">
              <div className="home-preview__metric">
                <span className="home-preview__metric-label">Active days</span>
                <strong className="home-preview__metric-val">{summary.activeDays}</strong>
              </div>
              <div className="home-preview__metric">
                <span className="home-preview__metric-label">Longest streak</span>
                <strong className="home-preview__metric-val">{summary.longestStreak}d</strong>
              </div>
              <div className="home-preview__metric">
                <span className="home-preview__metric-label">Current streak</span>
                <strong className="home-preview__metric-val">{summary.currentStreak}d</strong>
              </div>
              <div className="home-preview__metric">
                <span className="home-preview__metric-label">Platforms</span>
                <strong className="home-preview__metric-val">{summary.connectedPlatforms}</strong>
              </div>
            </div>

            {/* 3D WebGL Developer Metropolis */}
            <div className="home-preview__landscape-box">
              <Suspense fallback={gridFallback}>
                <Home3DMatrix
                  activeFilter={activeFilter}
                  selectedDayId={selectedDayId}
                  onSelectDay={setSelectedDayId}
                  onDragStateChange={handleDragStateChange}
                  fallback={gridFallback}
                />
              </Suspense>

              {/* Dynamic Platform Legend synced with filter */}
              <div className="home-preview__legend-bar">
                <div className="home-preview__legend">
                  {["gh", "lc", "cf", "thm"].map((key) => {
                    const meta = PLATFORM_META[key];
                    const dimmed = activeFilter !== "all" && activeFilter !== key;
                    return (
                      <button
                        key={key}
                        type="button"
                        className={`home-preview__legend-item ${dimmed ? "is-dimmed" : ""}`}
                        onClick={() =>
                          setActiveFilter((prev) => (prev === key ? "all" : key))
                        }
                      >
                        <i className="dot" style={{ backgroundColor: meta.color }} />
                        <span>{meta.name}</span>
                      </button>
                    );
                  })}
                  {activeFilter === "all" && (
                    <span className="home-preview__legend-multi">
                      <i className="dot dot--combined" />
                      Multi-platform
                    </span>
                  )}
                </div>
                <span className="mono home-preview__axis-note">Downtown + 4 Districts</span>
              </div>
            </div>

            {/* Selected-Day Detail Panel + Active Day Stepper */}
            <div className="home-preview__inspector">
              <div className="home-preview__inspector-head">
                <div>
                  <span className="home-preview__inspector-date">{selectedDay.dateLabel}</span>
                  <span className="mono home-preview__inspector-total">
                    {selectedDay.total} activities
                  </span>
                </div>
                <div className="home-preview__inspector-nav">
                  <button
                    type="button"
                    className="home-preview__step-btn"
                    onClick={() => stepActiveDay(-1)}
                    aria-label="Previous active day"
                  >
                    ← Prev
                  </button>
                  <button
                    type="button"
                    className="home-preview__step-btn"
                    onClick={() => stepActiveDay(1)}
                    aria-label="Next active day"
                  >
                    Next →
                  </button>
                </div>
              </div>

              <div className="home-preview__inspector-pills mono">
                {["gh", "lc", "cf", "thm"].map((key) => {
                  const meta = PLATFORM_META[key];
                  const val = selectedDay[key];
                  return (
                    <span
                      key={key}
                      className={`home-preview__plat-chip ${val === 0 ? "is-zero" : ""}`}
                    >
                      <i style={{ backgroundColor: meta.color }} />
                      {meta.short}: {val}
                    </span>
                  );
                })}
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* ═══════════════════════════════════════
          SUPPORTED PLATFORMS — SIGNAL MATRIX
      ═══════════════════════════════════════ */}
      <section id="platforms" className="home__section page">
        <div className="home__section-header">
          <div>
            <p className="label-md">Connected integrations</p>
            <h2 className="headline-md home__section-title">
              Four platforms normalized into one UTC timeline
            </h2>
          </div>
          <p className="body-md home__section-sub">
            Click any platform below to filter its signal in the 3D Activity Landscape above. Every integration is cached in MongoDB so your real dashboard loads instantly.
          </p>
        </div>

        <div className="home__platforms-grid">
          {PLATFORM_SPECS.map((p) => {
            const isSelected = activeFilter === p.filterId;
            return (
              <button
                key={p.id}
                type="button"
                className={`home-platform home-platform--${p.accent} ${isSelected ? "is-selected" : ""}`}
                onMouseMove={handleCardSpotlight}
                onClick={() =>
                  setActiveFilter((prev) => (prev === p.filterId ? "all" : p.filterId))
                }
              >
                <div className="home-platform__head">
                  <span className={`stat-card__icon stat-card__icon--${p.accent}`}>{p.icon}</span>
                  <div className="home-platform__title-wrap">
                    <h3 className="home-platform__name">{p.name}</h3>
                    <span className="mono home-platform__proto">{p.protocol}</span>
                  </div>
                </div>
                <p className="body-md home-platform__desc">{p.tracks}</p>
              </button>
            );
          })}
        </div>
      </section>

      {/* ═══════════════════════════════════════
          ASYMMETRIC PROOF & ARCHITECTURE
      ═══════════════════════════════════════ */}
      <section className="home__section page home__split">
        <div className="home-contrast card" onMouseMove={handleCardSpotlight}>
          <p className="label-md">Unified engineering activity</p>
          <h2 className="headline-md home-contrast__title">
            Shipping software shouldn&apos;t break your coding streak.
          </h2>
          <p className="body-md">
            Developers switch modes constantly—shipping features on GitHub for two weeks,
            solving LeetCode or Codeforces problems before interviews, or practicing labs on
            TryHackMe. Individual profiles make those transitions look like inactivity.
          </p>

          <div className="home-contrast__rows">
            <div className="home-contrast__row">
              <span className="mono home-contrast__tag home-contrast__tag--muted">Separate profiles</span>
              <p className="body-md">4 disconnected tabs, split streaks, and zero context between project weeks and contest prep.</p>
            </div>
            <div className="home-contrast__row home-contrast__row--highlight">
              <span className="mono home-contrast__tag home-contrast__tag--brand">DashX timeline</span>
              <p className="body-md">One UTC-normalized daily matrix preserving each platform&apos;s own metrics alongside a combined 30-day consistency score.</p>
            </div>
          </div>
        </div>

        <div className="home-capabilities">
          <div className="card home-capability home-capability--wide" onMouseMove={handleCardSpotlight}>
            <div className="home-capability__meta">
              <span className="label-md">Shareable developer profiles</span>
              <span className="mono home-capability__badge">/u/:username</span>
            </div>
            <h3 className="title-lg home-capability__title">
              One public profile for resumes, portfolios, and recruiters
            </h3>
            <p className="body-md">
              Share your unified 2D heatmap, difficulty breakdown, Codeforces &amp; LeetCode ratings, and
              per-platform links—complete with server-rendered OpenGraph cards and a 1-click privacy toggle.
            </p>
          </div>

          <div className="home-capabilities__pair">
            <div className="card home-capability" onMouseMove={handleCardSpotlight}>
              <span className="label-md">Consistency &amp; streaks</span>
              <h3 className="title-lg home-capability__title">Distinct solved vs attempts</h3>
              <p className="body-md">
                Multiple accepted Codeforces submissions for the same problem count once toward unique
                solved problems, while LeetCode attempts stay clearly labeled.
              </p>
            </div>

            <div className="card home-capability" onMouseMove={handleCardSpotlight}>
              <span className="label-md">Sync reliability</span>
              <h3 className="title-lg home-capability__title">Cached &amp; rate-limited</h3>
              <p className="body-md">
                Incremental hourly syncs and centralized API queuing keep Codeforces, LeetCode,
                GitHub, and TryHackMe fresh without wiping cached history on upstream errors.
              </p>
            </div>
          </div>
        </div>
      </section>

      {/* ═══════════════════════════════════════
          MINIMAL FOOTER CTA
      ═══════════════════════════════════════ */}
      <footer className="home__footer page">
        <div className="home__footer-inner">
          <div>
            <span className="home__footer-brand">DashX</span>
            <span className="body-md home__footer-note">
              Built for developers tracking consistency across GitHub, LeetCode, Codeforces &amp; TryHackMe.
            </span>
          </div>
          <div className="home__footer-actions">
            <a href="#preview" className="btn btn--ghost">
              Back to 3D landscape ↑
            </a>
            <button type="button" className="btn btn--primary" onClick={handleGitHubLogin}>
              Continue with GitHub
            </button>
          </div>
        </div>
      </footer>
    </main>
  );
};

export default Home;
