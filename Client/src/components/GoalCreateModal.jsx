import { useEffect, useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { useAuth } from "../context/AuthContext";
import {
  createGoal,
  fetchAvailableGoalMetrics,
  getCachedAvailableGoalMetrics,
  getGoalPlatformCacheKey,
} from "../api/goals";
import {
  ArrowRightIcon,
  CalendarIcon,
  GitHubIcon,
  LeetCodeIcon,
  TargetIcon,
  TryHackMeIcon,
} from "./Icons";
import { CodeforcesIcon } from "./CodeforcesIcon";
import "./GoalCreateModal.css";

const STEPS = [
  { id: 1, label: "Platform" },
  { id: 2, label: "Metric" },
  { id: 3, label: "Target" },
  { id: 4, label: "Dates" },
  { id: 5, label: "Review" },
];

const PLATFORM_META = {
  github: { name: "GitHub", accent: "secondary", Icon: GitHubIcon },
  leetcode: { name: "LeetCode", accent: "tertiary", Icon: LeetCodeIcon },
  codeforces: { name: "Codeforces", accent: "primary", Icon: CodeforcesIcon },
  tryhackme: { name: "TryHackMe", accent: "danger", Icon: TryHackMeIcon },
};

const COMMON_TIMEZONES = [
  "UTC",
  "Asia/Kolkata",
  "America/New_York",
  "America/Los_Angeles",
  "America/Chicago",
  "Europe/London",
  "Europe/Berlin",
  "Asia/Singapore",
  "Asia/Tokyo",
  "Australia/Sydney",
];

const formatDateInTz = (date, timeZone) => {
  try {
    return new Intl.DateTimeFormat("en-CA", {
      timeZone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).format(date);
  } catch {
    return date.toISOString().split("T")[0];
  }
};

const addDaysToDateKey = (dateKey, days) => {
  const [y, m, d] = dateKey.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + days));
  return dt.toISOString().split("T")[0];
};

const formatReadableDate = (dateKey) => {
  if (!dateKey) return "—";
  const [y, m, d] = dateKey.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d)).toLocaleDateString("en-US", {
    month: "long",
    day: "numeric",
    year: "numeric",
    timeZone: "UTC",
  });
};

const buildDefaultTitle = (metric, targetValue) => {
  if (!metric) return "";
  const val = Number(targetValue);
  const displayTarget = Number.isFinite(val) && val > 0 ? val : metric.suggestedRange?.min || 1;
  if (metric.previewPhrase) {
    const phrase = metric.previewPhrase
      .replace("{target}", String(displayTarget))
      .replace("{unit}", metric.unit || "");
    return phrase.charAt(0).toUpperCase() + phrase.slice(1);
  }
  return `${metric.displayName}: ${displayTarget} ${metric.unit || ""}`.trim();
};

const buildPreviewSentence = (metric, targetValue, startDate, deadline) => {
  if (!metric) return "";
  const phrase = metric.previewPhrase
    ? metric.previewPhrase
        .replace("{target}", String(targetValue))
        .replace("{unit}", metric.unit || "")
    : `reach ${targetValue} ${metric.unit || ""} on ${metric.displayName}`;

  return `I want to ${phrase} between ${formatReadableDate(startDate)} and ${formatReadableDate(deadline)}.`;
};

const GoalCreateModal = ({ isOpen, onClose, onCreated, initialCatalogue = null }) => {
  if (!isOpen) return null;
  return (
    <GoalCreateModalContent
      onClose={onClose}
      onCreated={onCreated}
      initialCatalogue={initialCatalogue}
    />
  );
};

const GoalCreateModalContent = ({ onClose, onCreated, initialCatalogue = null }) => {
  const { user } = useAuth();
  const navigate = useNavigate();
  const dialogRef = useRef(null);
  const onCloseRef = useRef(onClose);
  const cacheKey = getGoalPlatformCacheKey(user);
  const resolvedInitialCatalogue =
    initialCatalogue?.metrics && initialCatalogue?.connectedPlatforms
      ? initialCatalogue
      : getCachedAvailableGoalMetrics(cacheKey);
  const hasInitialCatalogue = Boolean(resolvedInitialCatalogue);

  const detectedTimezone = useMemo(() => {
    const saved = user?.timezone;
    if (saved) return saved;
    try {
      return Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
    } catch {
      return "UTC";
    }
  }, [user?.timezone]);

  const timezoneOptions = useMemo(() => {
    return Array.from(new Set([detectedTimezone, ...COMMON_TIMEZONES]));
  }, [detectedTimezone]);

  const [step, setStep] = useState(1);
  const [loadingCatalogue, setLoadingCatalogue] = useState(!hasInitialCatalogue);
  const [catalogueError, setCatalogueError] = useState(null);
  const [metrics, setMetrics] = useState(() => resolvedInitialCatalogue?.metrics || []);
  const [connectedPlatforms, setConnectedPlatforms] = useState(
    () => resolvedInitialCatalogue?.connectedPlatforms || []
  );

  // Form state initialized cleanly on modal mount
  const [selectedPlatform, setSelectedPlatform] = useState("");
  const [selectedMetricKey, setSelectedMetricKey] = useState("");
  const [targetValue, setTargetValue] = useState("");
  const [title, setTitle] = useState("");
  const [titleTouched, setTitleTouched] = useState(false);
  const [timezone, setTimezone] = useState(detectedTimezone);
  const [startDate, setStartDate] = useState(() => formatDateInTz(new Date(), detectedTimezone));
  const [deadline, setDeadline] = useState(() =>
    addDaysToDateKey(formatDateInTz(new Date(), detectedTimezone), 30)
  );

  const [stepError, setStepError] = useState(null);
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState(null);
  const submittingRef = useRef(false);

  const loadCatalogue = async () => {
    setLoadingCatalogue(true);
    setCatalogueError(null);
    try {
      const data = await fetchAvailableGoalMetrics({ cacheKey, force: true });
      setMetrics(data.metrics);
      setConnectedPlatforms(data.connectedPlatforms);
    } catch (err) {
      setCatalogueError(
        err.response?.data?.message || "Failed to load available goal metrics."
      );
    } finally {
      setLoadingCatalogue(false);
    }
  };

  useEffect(() => {
    if (hasInitialCatalogue) return;
    let active = true;
    fetchAvailableGoalMetrics({ cacheKey })
      .then((data) => {
        if (!active) return;
        setMetrics(data.metrics);
        setConnectedPlatforms(data.connectedPlatforms);
        setCatalogueError(null);
      })
      .catch((err) => {
        if (!active) return;
        setCatalogueError(
          err.response?.data?.message || "Failed to load available goal metrics."
        );
      })
      .finally(() => {
        if (active) setLoadingCatalogue(false);
      });
    return () => {
      active = false;
    };
  }, [hasInitialCatalogue, cacheKey]);

  useEffect(() => {
    onCloseRef.current = onClose;
    submittingRef.current = submitting;
  }, [onClose, submitting]);

  useEffect(() => {
    dialogRef.current?.focus();

    const onKeyDown = (e) => {
      if (e.key === "Escape" && !submittingRef.current) {
        onCloseRef.current();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  const verifiablePlatforms = useMemo(
    () => connectedPlatforms.filter((p) => p.verifiable),
    [connectedPlatforms]
  );

  const platformMetrics = useMemo(
    () => metrics.filter((m) => m.platform === selectedPlatform),
    [metrics, selectedPlatform]
  );

  const selectedMetric = useMemo(
    () => platformMetrics.find((m) => m.key === selectedMetricKey) || null,
    [platformMetrics, selectedMetricKey]
  );

  const todayKey = useMemo(() => formatDateInTz(new Date(), timezone), [timezone]);

  const suggestedPresets = useMemo(() => {
    if (!selectedMetric?.suggestedRange) return [];
    const { min, max } = selectedMetric.suggestedRange;
    const candidates =
      selectedMetric.unit === "days"
        ? [7, 14, 21, 30, 60]
        : selectedMetric.unit === "rating"
          ? [1200, 1400, 1600, 1900]
          : selectedMetric.unit === "contests"
            ? [1, 3, 5, 10]
            : [5, 15, 30, 50, 100];
    return candidates.filter((v) => v >= min && v <= max).slice(0, 4);
  }, [selectedMetric]);

  const handleSelectPlatform = (platformKey) => {
    setSelectedPlatform(platformKey);
    setSelectedMetricKey("");
    setTargetValue("");
    setTitle("");
    setTitleTouched(false);
    setStepError(null);
  };

  const handleSelectMetric = (metricObj) => {
    setSelectedMetricKey(metricObj.key);
    const defaultVal =
      metricObj.unit === "days"
        ? Math.min(20, metricObj.suggestedRange.max)
        : metricObj.unit === "rating"
          ? Math.max(metricObj.suggestedRange.min, 1400)
          : Math.min(15, metricObj.suggestedRange.max);
    setTargetValue(String(defaultVal));
    if (!titleTouched) {
      setTitle(buildDefaultTitle(metricObj, defaultVal));
    }
    setStepError(null);
  };

  const handleTargetChange = (nextVal) => {
    setTargetValue(nextVal);
    if (!titleTouched && selectedMetric) {
      setTitle(buildDefaultTitle(selectedMetric, nextVal));
    }
    setStepError(null);
  };

  const validateCurrentStep = () => {
    if (step === 1) {
      if (!selectedPlatform) {
        return "Select a connected platform to continue.";
      }
      return null;
    }

    if (step === 2) {
      if (!selectedMetric) {
        return "Select a measurable metric to continue.";
      }
      return null;
    }

    if (step === 3) {
      const num = Number(targetValue);
      const min = selectedMetric?.suggestedRange?.min ?? 1;
      const max = selectedMetric?.suggestedRange?.max ?? 10000;
      if (!targetValue || !Number.isInteger(num) || num < min || num > max) {
        return `Enter a whole number between ${min} and ${max} ${selectedMetric?.unit || ""}.`.trim();
      }
      const trimmedTitle = title.trim();
      if (trimmedTitle.length < 2 || trimmedTitle.length > 120) {
        return "Goal title must be between 2 and 120 characters.";
      }
      return null;
    }

    if (step === 4) {
      if (!startDate) return "Choose a start date.";
      if (!deadline) return "Choose a deadline.";
      if (selectedMetric && !selectedMetric.supportsBackdatedStart && startDate < todayKey) {
        return "Snapshot-based metrics track forward from today and cannot start before today.";
      }
      if (deadline < startDate) {
        return "Deadline cannot be before the start date.";
      }
      if (deadline < todayKey) {
        return "Deadline must be today or a future date.";
      }
      return null;
    }

    return null;
  };

  const handleNext = () => {
    const err = validateCurrentStep();
    if (err) {
      setStepError(err);
      return;
    }
    setStepError(null);

    if (step === 2 && selectedMetric && !selectedMetric.supportsBackdatedStart && startDate < todayKey) {
      setStartDate(todayKey);
    }

    setStep((s) => Math.min(5, s + 1));
  };

  const handleBack = () => {
    setStepError(null);
    setSubmitError(null);
    setStep((s) => Math.max(1, s - 1));
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    const err = validateCurrentStep();
    if (err) {
      setStepError(err);
      return;
    }

    setSubmitting(true);
    setSubmitError(null);
    try {
      const created = await createGoal({
        title: title.trim() || buildDefaultTitle(selectedMetric, targetValue),
        platform: selectedPlatform,
        metric: selectedMetric.key,
        targetValue: Number(targetValue),
        startDate,
        deadline,
        timezone,
      });
      onCreated?.(created);
      onClose();
    } catch (apiErr) {
      setSubmitError(
        apiErr.response?.data?.message || "Could not create goal. Please try again."
      );
    } finally {
      setSubmitting(false);
    }
  };

  const activePlatformMeta = PLATFORM_META[selectedPlatform] || null;
  const ActivePlatformIcon = activePlatformMeta?.Icon || TargetIcon;

  return (
    <div
      className="goal-modal-backdrop"
      onClick={() => !submitting && onClose()}
      role="presentation"
    >
      <div
        ref={dialogRef}
        className="goal-modal card"
        role="dialog"
        aria-modal="true"
        aria-labelledby="goal-modal-title"
        tabIndex={-1}
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="goal-modal__header">
          <div className="goal-modal__title-wrap">
            <span className="goal-icon-badge goal-icon-badge--primary">
              <TargetIcon />
            </span>
            <div>
              <h2 id="goal-modal-title" className="headline-md">
                Create custom goal
              </h2>
              <p className="body-md">
                Step {step} of {STEPS.length} — {STEPS[step - 1].label}
              </p>
            </div>
          </div>
          <button
            type="button"
            className="goal-modal__close"
            onClick={onClose}
            disabled={submitting}
            aria-label="Close goal creation modal"
          >
            ✕
          </button>
        </div>

        {/* Stepper */}
        <ol className="goal-stepper" aria-label="Goal creation steps">
          {STEPS.map((s) => {
            const state =
              s.id < step ? "done" : s.id === step ? "active" : "pending";
            return (
              <li
                key={s.id}
                className={`goal-stepper__item goal-stepper__item--${state}`}
              >
                <span className="goal-stepper__num">{s.id < step ? "✓" : s.id}</span>
                <span className="goal-stepper__label">{s.label}</span>
              </li>
            );
          })}
        </ol>

        {/* Body */}
        <form onSubmit={handleSubmit} className="goal-modal__form">
          <div className="goal-modal__body">
            {loadingCatalogue ? (
              <div className="goal-modal__loading" role="status" aria-live="polite">
                <div className="goal-modal__spinner" />
                <p className="body-md">Loading connected platforms and verified metrics…</p>
              </div>
            ) : catalogueError ? (
              <div className="goal-alert goal-alert--error" role="alert">
                <p>{catalogueError}</p>
                <button
                  type="button"
                  className="btn btn--secondary"
                  onClick={loadCatalogue}
                >
                  Retry
                </button>
              </div>
            ) : verifiablePlatforms.length === 0 ? (
              <div className="goal-empty-state">
                <p className="title-lg">No verifiable platforms connected</p>
                <p className="body-md">
                  Connect GitHub, LeetCode, or Codeforces in Settings before creating a goal.
                  DashX only enables goals for platforms with verified metrics.
                </p>
                <button
                  type="button"
                  className="btn btn--primary"
                  onClick={() => {
                    onClose();
                    navigate("/settings");
                  }}
                >
                  Connect platforms in Settings
                </button>
              </div>
            ) : (
              <>
                {/* STEP 1: Platform */}
                {step === 1 && (
                  <div className="goal-step">
                    <p className="label-md">Select a connected platform</p>
                    <div className="goal-platform-grid" role="radiogroup" aria-label="Connected platforms">
                      {connectedPlatforms.map((item) => {
                        const meta = PLATFORM_META[item.platform] || {
                          name: item.platform,
                          accent: "primary",
                          Icon: TargetIcon,
                        };
                        const Icon = meta.Icon;
                        const isSelected = selectedPlatform === item.platform;
                        const isDisabled = !item.verifiable;

                        return (
                          <button
                            key={item.platform}
                            type="button"
                            role="radio"
                            aria-checked={isSelected}
                            disabled={isDisabled}
                            onClick={() => handleSelectPlatform(item.platform)}
                            className={`goal-choice-card ${isSelected ? "is-selected" : ""} ${isDisabled ? "is-disabled" : ""}`}
                          >
                            <div className="goal-choice-card__top">
                              <span className={`goal-icon-badge goal-icon-badge--${meta.accent}`}>
                                <Icon />
                              </span>
                              {item.verifiable ? (
                                <span className="pill pill--success">
                                  {item.availableMetricsCount} metrics
                                </span>
                              ) : (
                                <span className="pill goal-pill--muted">
                                  Verification unavailable
                                </span>
                              )}
                            </div>
                            <span className="title-lg">{meta.name}</span>
                            <span className="mono goal-choice-card__handle">
                              @{item.handle}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}

                {/* STEP 2: Metric */}
                {step === 2 && (
                  <div className="goal-step">
                    <p className="label-md">
                      Select a {activePlatformMeta?.name} metric
                    </p>
                    <div className="goal-metric-list" role="radiogroup" aria-label="Available metrics">
                      {platformMetrics.map((m) => {
                        const isSelected = selectedMetricKey === m.key;
                        return (
                          <button
                            key={m.key}
                            type="button"
                            role="radio"
                            aria-checked={isSelected}
                            onClick={() => handleSelectMetric(m)}
                            className={`goal-metric-card ${isSelected ? "is-selected" : ""}`}
                          >
                            <div className="goal-metric-card__head">
                              <span className="title-lg">{m.displayName}</span>
                              <span className="pill goal-pill--accent">{m.unit}</span>
                            </div>
                            <p className="body-md">{m.description}</p>
                          </button>
                        );
                      })}
                    </div>

                    {selectedMetric && (
                      <div className="goal-info-box" aria-live="polite">
                        <div className="goal-info-box__row">
                          <span className="label-md">What DashX counts</span>
                          <p className="body-md">{selectedMetric.countingRule}</p>
                        </div>
                        <div className="goal-info-box__row">
                          <span className="label-md">Counting limitations</span>
                          <p className="body-md">{selectedMetric.limitations}</p>
                        </div>
                      </div>
                    )}
                  </div>
                )}

                {/* STEP 3: Target */}
                {step === 3 && selectedMetric && (
                  <div className="goal-step">
                    <div className="field">
                      <label htmlFor="goal-target">
                        Target ({selectedMetric.unit})
                      </label>
                      <div className="goal-target-input-row">
                        <input
                          id="goal-target"
                          type="number"
                          inputMode="numeric"
                          min={selectedMetric.suggestedRange?.min ?? 1}
                          max={selectedMetric.suggestedRange?.max ?? 10000}
                          step={1}
                          value={targetValue}
                          onChange={(e) => handleTargetChange(e.target.value)}
                          placeholder={`e.g. ${selectedMetric.suggestedRange?.min ?? 10}`}
                        />
                        <span className="goal-target-unit mono">{selectedMetric.unit}</span>
                      </div>
                      <span className="body-md goal-hint">
                        Allowed range: {selectedMetric.suggestedRange?.min} –{" "}
                        {selectedMetric.suggestedRange?.max} {selectedMetric.unit}
                      </span>
                    </div>

                    {suggestedPresets.length > 0 && (
                      <div className="goal-presets">
                        <span className="label-md">Quick presets</span>
                        <div className="goal-presets__row">
                          {suggestedPresets.map((preset) => (
                            <button
                              key={preset}
                              type="button"
                              className={`goal-preset-btn ${Number(targetValue) === preset ? "is-selected" : ""}`}
                              onClick={() => handleTargetChange(String(preset))}
                            >
                              {preset} {selectedMetric.unit}
                            </button>
                          ))}
                        </div>
                      </div>
                    )}

                    <div className="field">
                      <label htmlFor="goal-title">Goal title</label>
                      <input
                        id="goal-title"
                        type="text"
                        maxLength={120}
                        value={title}
                        onChange={(e) => {
                          setTitleTouched(true);
                          setTitle(e.target.value);
                          setStepError(null);
                        }}
                        placeholder="Give your goal a clear title"
                      />
                    </div>
                  </div>
                )}

                {/* STEP 4: Dates & Timezone */}
                {step === 4 && selectedMetric && (
                  <div className="goal-step">
                    <div className="goal-date-grid">
                      <div className="field">
                        <label htmlFor="goal-start-date">
                          <CalendarIcon width={15} height={15} /> Start date
                        </label>
                        <input
                          id="goal-start-date"
                          type="date"
                          min={selectedMetric.supportsBackdatedStart ? undefined : todayKey}
                          value={startDate}
                          onChange={(e) => {
                            setStartDate(e.target.value);
                            setStepError(null);
                          }}
                        />
                      </div>

                      <div className="field">
                        <label htmlFor="goal-deadline">
                          <CalendarIcon width={15} height={15} /> Deadline
                        </label>
                        <input
                          id="goal-deadline"
                          type="date"
                          min={startDate || todayKey}
                          value={deadline}
                          onChange={(e) => {
                            setDeadline(e.target.value);
                            setStepError(null);
                          }}
                        />
                      </div>
                    </div>

                    <div className="field">
                      <label htmlFor="goal-timezone">Timezone</label>
                      <select
                        id="goal-timezone"
                        className="goal-select mono"
                        value={timezone}
                        onChange={(e) => {
                          setTimezone(e.target.value);
                          setStepError(null);
                        }}
                      >
                        {timezoneOptions.map((tz) => (
                          <option key={tz} value={tz}>
                            {tz}
                          </option>
                        ))}
                      </select>
                      <span className="body-md goal-hint">
                        {selectedMetric.supportsBackdatedStart
                          ? "Dates evaluate calendar day boundaries in your selected IANA timezone."
                          : "Snapshot metrics count progress starting from today (" + todayKey + ") forward."}
                      </span>
                    </div>
                  </div>
                )}

                {/* STEP 5: Review & Confirm */}
                {step === 5 && selectedMetric && (
                  <div className="goal-step">
                    <div className="goal-preview-card">
                      <div className="goal-preview-card__head">
                        <span className={`goal-icon-badge goal-icon-badge--${activePlatformMeta?.accent || "primary"}`}>
                          <ActivePlatformIcon />
                        </span>
                        <div>
                          <span className="label-md">Goal summary</span>
                          <h3 className="title-lg">{title.trim()}</h3>
                        </div>
                      </div>

                      <p className="goal-preview-card__statement">
                        “{buildPreviewSentence(selectedMetric, targetValue, startDate, deadline)}”
                      </p>

                      <dl className="goal-preview-meta">
                        <div>
                          <dt className="label-md">Platform</dt>
                          <dd className="body-md">{activePlatformMeta?.name}</dd>
                        </div>
                        <div>
                          <dt className="label-md">Metric</dt>
                          <dd className="body-md">{selectedMetric.displayName}</dd>
                        </div>
                        <div>
                          <dt className="label-md">Target</dt>
                          <dd className="mono">{targetValue} {selectedMetric.unit}</dd>
                        </div>
                        <div>
                          <dt className="label-md">Window</dt>
                          <dd className="mono">{startDate} → {deadline}</dd>
                        </div>
                        <div>
                          <dt className="label-md">Timezone</dt>
                          <dd className="mono">{timezone}</dd>
                        </div>
                      </dl>

                      <div className="goal-info-box goal-info-box--subtle">
                        <p className="body-md">
                          DashX will automatically verify your progress using synced{" "}
                          {activePlatformMeta?.name} data. Goals are marked complete only when
                          verified backend records meet your target.
                        </p>
                      </div>
                    </div>
                  </div>
                )}

                {stepError && (
                  <div className="goal-alert goal-alert--error" role="alert">
                    {stepError}
                  </div>
                )}
                {submitError && (
                  <div className="goal-alert goal-alert--error" role="alert">
                    {submitError}
                  </div>
                )}
              </>
            )}
          </div>

          {/* Footer */}
          {!loadingCatalogue && !catalogueError && verifiablePlatforms.length > 0 && (
            <div className="goal-modal__footer">
              {step > 1 ? (
                <button
                  type="button"
                  className="btn btn--secondary"
                  onClick={handleBack}
                  disabled={submitting}
                >
                  Back
                </button>
              ) : (
                <button
                  type="button"
                  className="btn btn--secondary"
                  onClick={onClose}
                  disabled={submitting}
                >
                  Cancel
                </button>
              )}

              {step < 5 ? (
                <button
                  type="button"
                  className="btn btn--primary"
                  onClick={handleNext}
                >
                  Continue <ArrowRightIcon />
                </button>
              ) : (
                <button
                  type="submit"
                  className="btn btn--primary"
                  disabled={submitting}
                >
                  {submitting ? "Creating goal…" : "Confirm & create goal"}
                </button>
              )}
            </div>
          )}
        </form>
      </div>
    </div>
  );
};

export default GoalCreateModal;
