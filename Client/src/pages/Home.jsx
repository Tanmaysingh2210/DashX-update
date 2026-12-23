import { useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import { useAuth } from "../context/AuthContext";
import {
  GitHubIcon,
  LeetCodeIcon,
  TryHackMeIcon,
  FlameIcon,
  TrendIcon,
  ArrowRightIcon,
} from "../components/Icons";
import { CodeforcesIcon } from "../components/CodeforcesIcon";
import { trackEvent } from "../utils/analyticsHelper";
import "../components/StatCard.css";
import "./Home.css";

// Deterministic 22-week activity sample matching DashX's real semantic platform colors
const SAMPLE_WEEKS = Array.from({ length: 22 }, (_, wi) =>
  Array.from({ length: 7 }, (_, di) => {
    const seed = (wi * 17 + di * 11 + (wi % 3) * 5) % 23;
    const activeGh = seed < 9 || (wi >= 2 && wi <= 8 && di !== 0 && seed % 2 === 0);
    const activeLc = seed % 5 === 0 || (wi >= 9 && wi <= 16 && di >= 1 && di <= 5 && seed % 3 !== 0);
    const activeCf = (wi >= 14 && (di === 2 || di === 5)) || seed === 19;
    const activeThm = (wi >= 11 && wi <= 19 && di === 6 && seed % 2 === 1) || seed === 13;

    const count =
      (activeGh ? ((seed % 3) + 1) : 0) +
      (activeLc ? ((seed % 2) + 1) : 0) +
      (activeCf ? 2 : 0) +
      (activeThm ? 2 : 0);

    return {
      gh: activeGh,
      lc: activeLc,
      cf: activeCf,
      thm: activeThm,
      level: count === 0 ? 0 : Math.min(4, Math.ceil(count / 2)),
    };
  })
);

const PREVIEW_TABS = [
  { id: "all", label: "All platforms", accent: "primary" },
  { id: "gh", label: "GitHub", accent: "secondary" },
  { id: "lc", label: "LeetCode", accent: "tertiary" },
  { id: "cf", label: "Codeforces", accent: "info" },
  { id: "thm", label: "TryHackMe", accent: "danger" },
];

const PREVIEW_METRICS = {
  all: {
    streak: "19 days",
    streakSub: "Best: 42 days",
    primaryLabel: "Total activity (12m)",
    primaryValue: "1,084",
    primarySub: "Across 4 platforms",
    consistency: "87%",
    consistencySub: "26 of last 30 days",
  },
  gh: {
    streak: "14 days",
    streakSub: "Active commits",
    primaryLabel: "GitHub contributions",
    primaryValue: "512",
    primarySub: "18 public repositories",
    consistency: "70%",
    consistencySub: "Project build weeks",
  },
  lc: {
    streak: "11 days",
    streakSub: "Rating: 1,685",
    primaryLabel: "LeetCode attempts",
    primaryValue: "386",
    primarySub: "194 solved (64E / 102M / 28H)",
    consistency: "63%",
    consistencySub: "11 rated contests",
  },
  cf: {
    streak: "5 days",
    streakSub: "Rating: 1,248 (pupil)",
    primaryLabel: "Codeforces submissions",
    primaryValue: "74",
    primarySub: "31 unique problems solved",
    consistency: "37%",
    consistencySub: "Div. 2 & Div. 3 contests",
  },
  thm: {
    streak: "7 days",
    streakSub: "Top 18% · Level 6",
    primaryLabel: "TryHackMe events",
    primaryValue: "112",
    primarySub: "14 rooms completed",
    consistency: "47%",
    consistencySub: "1,420 total points",
  },
};

const PLATFORM_SPECS = [
  {
    id: "github",
    name: "GitHub",
    protocol: "GraphQL API",
    accent: "secondary",
    icon: <GitHubIcon width={18} height={18} />,
    tracks: "Daily commits, PRs, public repository count & OAuth sign-in",
  },
  {
    id: "leetcode",
    name: "LeetCode",
    protocol: "GraphQL API",
    accent: "tertiary",
    icon: <LeetCodeIcon width={18} height={18} />,
    tracks: "Submission calendar, Easy/Med/Hard solved & contest rating curve",
  },
  {
    id: "codeforces",
    name: "Codeforces",
    protocol: "Official REST API",
    accent: "info",
    icon: <CodeforcesIcon width={18} height={18} />,
    tracks: "Daily submissions, unique solved problems, rating/rank & contest graph",
  },
  {
    id: "tryhackme",
    name: "TryHackMe",
    protocol: "Public REST API",
    accent: "danger",
    icon: <TryHackMeIcon width={18} height={18} />,
    tracks: "Yearly lab events, completed rooms, rank tier & level progress",
  },
];

// Overlapping sample contest series mirroring the real Dashboard rating plot
const SAMPLE_LC_CURVE = [1510, 1545, 1530, 1588, 1620, 1605, 1652, 1685];
const SAMPLE_CF_CURVE = [842, 965, 1080, 1175, 1248];

const Home = () => {
  const { isAuthenticated, loading, loginWithGitHub } = useAuth();
  const navigate = useNavigate();
  const [activeTab, setActiveTab] = useState("all");

  const handleGitHubLogin = () => {
    trackEvent("login_attempt", { provider: "github" });
    loginWithGitHub();
  };

  useEffect(() => {
    if (!loading && isAuthenticated) {
      navigate("/dashboard", { replace: true });
    }
  }, [loading, isAuthenticated, navigate]);

  const metrics = PREVIEW_METRICS[activeTab];

  const getCellClass = (cell) => {
    if (activeTab !== "all") {
      if (!cell[activeTab]) return "home-preview__cell home-preview__cell--empty";
      const map = { gh: "github", lc: "leetcode", cf: "codeforces", thm: "tryhackme" };
      return `home-preview__cell home-preview__cell--${map[activeTab]}-${cell.level}`;
    }

    const activeCount =
      (cell.gh ? 1 : 0) + (cell.lc ? 1 : 0) + (cell.cf ? 1 : 0) + (cell.thm ? 1 : 0);
    if (activeCount === 0) return "home-preview__cell home-preview__cell--empty";
    if (activeCount >= 2) return `home-preview__cell home-preview__cell--combined-${cell.level}`;
    if (cell.gh) return `home-preview__cell home-preview__cell--github-${cell.level}`;
    if (cell.lc) return `home-preview__cell home-preview__cell--leetcode-${cell.level}`;
    if (cell.cf) return `home-preview__cell home-preview__cell--codeforces-${cell.level}`;
    return `home-preview__cell home-preview__cell--tryhackme-${cell.level}`;
  };

  const curveGeometry = useMemo(() => {
    const w = 440;
    const h = 84;
    const padX = 8;
    const padY = 10;
    const minR = 750;
    const maxR = 1750;
    const toY = (r) => padY + (h - padY * 2) - ((r - minR) / (maxR - minR)) * (h - padY * 2);
    const toPoints = (arr) =>
      arr.map((r, i) => ({
        x: padX + (i / (arr.length - 1)) * (w - padX * 2),
        y: toY(r),
      }));
    const toPath = (pts) =>
      pts.map((p, i) => `${i === 0 ? "M" : "L"} ${p.x.toFixed(1)} ${p.y.toFixed(1)}`).join(" ");

    const lcPts = toPoints(SAMPLE_LC_CURVE);
    const cfPts = toPoints(SAMPLE_CF_CURVE);
    return { w, h, lcPts, cfPts, lcPath: toPath(lcPts), cfPath: toPath(cfPts) };
  }, []);

  return (
    <main className="home">
      {/* ═══════════════════════════════════════
          HERO — ASYMMETRIC SPLIT WORKSPACE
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
            Building apps on GitHub, grinding DSA on LeetCode, competing on Codeforces,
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

        {/* Right: authentic interactive product preview */}
        <div
          id="preview"
          className="home__hero-preview"
          aria-label="Interactive DashX dashboard preview with sample data"
        >
          <div className="home-preview">
            <div className="home-preview__topbar">
              <div className="home-preview__user">
                <span className="home-preview__dot" />
                <span className="mono home-preview__url">dashx.aalsicoders.in/u/alex-dev</span>
              </div>
              <span className="pill pill--success pill--dot home-preview__sync-pill">
                Sample data
              </span>
            </div>

            <div className="home-preview__tabs" role="tablist" aria-label="Filter preview by platform">
              {PREVIEW_TABS.map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  role="tab"
                  aria-selected={activeTab === tab.id}
                  className={`home-preview__tab ${activeTab === tab.id ? "is-active" : ""}`}
                  onClick={() => setActiveTab(tab.id)}
                >
                  {tab.id !== "all" && (
                    <span className={`home-preview__tab-dot home-preview__tab-dot--${tab.accent}`} />
                  )}
                  {tab.label}
                </button>
              ))}
            </div>

            <div className="home-preview__kpis">
              <div className="home-preview__kpi">
                <span className="label-md">Current streak</span>
                <div className="home-preview__kpi-val">
                  <FlameIcon width={16} height={16} className="home-preview__kpi-icon--warn" />
                  <span>{metrics.streak}</span>
                </div>
                <span className="home-preview__kpi-sub">{metrics.streakSub}</span>
              </div>

              <div className="home-preview__kpi">
                <span className="label-md">{metrics.primaryLabel}</span>
                <div className="home-preview__kpi-val">
                  <span>{metrics.primaryValue}</span>
                </div>
                <span className="home-preview__kpi-sub">{metrics.primarySub}</span>
              </div>

              <div className="home-preview__kpi">
                <span className="label-md">30d consistency</span>
                <div className="home-preview__kpi-val">
                  <TrendIcon width={16} height={16} className="home-preview__kpi-icon--brand" />
                  <span>{metrics.consistency}</span>
                </div>
                <span className="home-preview__kpi-sub">{metrics.consistencySub}</span>
              </div>
            </div>

            <div className="home-preview__heatmap-box">
              <div className="home-preview__box-head">
                <span className="home-preview__box-title">Unified UTC activity</span>
                <div className="home-preview__legend">
                  <span><i className="dot dot--github" /> GH</span>
                  <span><i className="dot dot--leetcode" /> LC</span>
                  <span><i className="dot dot--codeforces" /> CF</span>
                  <span><i className="dot dot--tryhackme" /> THM</span>
                  <span><i className="dot dot--combined" /> Multi</span>
                </div>
              </div>

              <div className="home-preview__heatmap-scroll">
                <div className="home-preview__grid">
                  {SAMPLE_WEEKS.map((week, wi) => (
                    <div key={wi} className="home-preview__col">
                      {week.map((cell, di) => (
                        <span key={di} className={getCellClass(cell)} />
                      ))}
                    </div>
                  ))}
                </div>
              </div>
            </div>

            <div className="home-preview__rating-box">
              <div className="home-preview__box-head">
                <span className="home-preview__box-title">Contest rating progression</span>
                <div className="home-preview__curve-meta mono">
                  <span className="home-preview__curve-cf">── CF 1248</span>
                  <span className="home-preview__curve-lc">- - LC 1685</span>
                </div>
              </div>

              <svg
                className="home-preview__svg"
                viewBox={`0 0 ${curveGeometry.w} ${curveGeometry.h}`}
                role="img"
                aria-label="Sample Codeforces and LeetCode overlapping rating curves"
              >
                <line x1="0" y1="22" x2={curveGeometry.w} y2="22" className="home-preview__gridline" />
                <line x1="0" y1="48" x2={curveGeometry.w} y2="48" className="home-preview__gridline" />
                <line x1="0" y1="74" x2={curveGeometry.w} y2="74" className="home-preview__gridline" />

                {(activeTab === "all" || activeTab === "lc") && (
                  <g>
                    <path
                      d={curveGeometry.lcPath}
                      fill="none"
                      stroke="#ffb867"
                      strokeWidth="2"
                      strokeDasharray="5 4"
                      strokeLinecap="round"
                    />
                    {curveGeometry.lcPts.map((p, i) => (
                      <polygon
                        key={`lc-${i}`}
                        points={`${p.x},${p.y - 3} ${p.x + 3},${p.y} ${p.x},${p.y + 3} ${p.x - 3},${p.y}`}
                        fill="#110e21"
                        stroke="#ffb867"
                        strokeWidth="1.5"
                      />
                    ))}
                  </g>
                )}

                {(activeTab === "all" || activeTab === "cf") && (
                  <g>
                    <path
                      d={curveGeometry.cfPath}
                      fill="none"
                      stroke="#38bdf8"
                      strokeWidth="2"
                      strokeLinecap="round"
                    />
                    {curveGeometry.cfPts.map((p, i) => (
                      <circle
                        key={`cf-${i}`}
                        cx={p.x}
                        cy={p.y}
                        r="3"
                        fill="#110e21"
                        stroke="#38bdf8"
                        strokeWidth="1.5"
                      />
                    ))}
                  </g>
                )}
              </svg>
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
            Connect any combination after signing in. Every platform is cached in MongoDB so dashboards load instantly without rate-limit delays.
          </p>
        </div>

        <div className="home__platforms-grid">
          {PLATFORM_SPECS.map((p) => (
            <article key={p.id} className={`home-platform home-platform--${p.accent}`}>
              <div className="home-platform__head">
                <span className={`stat-card__icon stat-card__icon--${p.accent}`}>{p.icon}</span>
                <div>
                  <h3 className="home-platform__name">{p.name}</h3>
                  <span className="mono home-platform__proto">{p.protocol}</span>
                </div>
              </div>
              <p className="body-md home-platform__desc">{p.tracks}</p>
            </article>
          ))}
        </div>
      </section>

      {/* ═══════════════════════════════════════
          ASYMMETRIC PROOF & ARCHITECTURE
      ═══════════════════════════════════════ */}
      <section className="home__section page home__split">
        <div className="home-contrast card">
          <p className="label-md">The fragmentation problem</p>
          <h2 className="headline-md home-contrast__title">
            Shipping software shouldn't break your coding streak.
          </h2>
          <p className="body-md">
            Developers switch modes constantly—shipping features on GitHub for two weeks,
            then focusing on LeetCode or Codeforces before interviews, or practicing labs on
            TryHackMe. Individual profiles make those transitions look like inactivity.
          </p>

          <div className="home-contrast__rows">
            <div className="home-contrast__row">
              <span className="mono home-contrast__tag home-contrast__tag--muted">Separate profiles</span>
              <p className="body-md">4 disconnected tabs, split streaks, and zero context between project weeks and contest prep.</p>
            </div>
            <div className="home-contrast__row home-contrast__row--highlight">
              <span className="mono home-contrast__tag home-contrast__tag--brand">DashX timeline</span>
              <p className="body-md">One UTC-normalized daily matrix preserving each platform's own metrics alongside a combined 30-day consistency score.</p>
            </div>
          </div>
        </div>

        <div className="home-capabilities">
          <div className="card home-capability home-capability--wide">
            <div className="home-capability__meta">
              <span className="label-md">Shareable proof of work</span>
              <span className="mono home-capability__badge">/u/:username</span>
            </div>
            <h3 className="title-lg home-capability__title">
              One public profile for resumes, portfolios, and recruiters
            </h3>
            <p className="body-md">
              Share your unified heatmap, difficulty breakdown, Codeforces &amp; LeetCode ratings, and
              per-platform links—complete with server-rendered OpenGraph cards and a 1-click privacy toggle.
            </p>
          </div>

          <div className="home-capabilities__pair">
            <div className="card home-capability">
              <span className="label-md">Honest metrics</span>
              <h3 className="title-lg home-capability__title">Distinct solved vs attempts</h3>
              <p className="body-md">
                Multiple accepted Codeforces submissions for the same problem count once toward unique
                solved problems, while LeetCode attempts stay clearly labeled.
              </p>
            </div>

            <div className="card home-capability">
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
              Interactive preview ↑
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
