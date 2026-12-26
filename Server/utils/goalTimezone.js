/**
 * Timezone and calendar-date utilities for Custom Goals.
 *
 * Uses built-in Intl.DateTimeFormat so IANA timezone validation and
 * calendar date conversions require zero third-party packages.
 */

const DATE_KEY_REGEX = /^\d{4}-\d{2}-\d{2}$/;

/**
 * Checks whether a string is a valid IANA timezone (e.g. "UTC", "Asia/Kolkata").
 * Rejects empty values, non-strings, and unknown zone names.
 */
export const isValidIanaTimezone = (timeZone) => {
  if (typeof timeZone !== "string" || !timeZone.trim()) return false;
  const trimmed = timeZone.trim();

  // Reject bare numeric offsets or whitespace-only variations
  if (/\s/.test(trimmed)) return false;

  try {
    new Intl.DateTimeFormat("en-US", { timeZone: trimmed }).format(new Date(0));
    return true;
  } catch {
    return false;
  }
};

/**
 * Validates that a string is a strict, real calendar date in YYYY-MM-DD format.
 */
export const isValidDateKey = (dateStr) => {
  if (typeof dateStr !== "string" || !DATE_KEY_REGEX.test(dateStr)) return false;
  const [year, month, day] = dateStr.split("-").map(Number);
  const parsed = new Date(Date.UTC(year, month - 1, day));
  return (
    parsed.getUTCFullYear() === year &&
    parsed.getUTCMonth() + 1 === month &&
    parsed.getUTCDate() === day
  );
};

/**
 * Converts a Date (or timestamp/ISO value) into a "YYYY-MM-DD" calendar string
 * evaluated in the specified IANA timezone.
 */
export const toDateKeyInTimezone = (input, timeZone = "UTC") => {
  const date = input instanceof Date ? input : new Date(input);
  if (Number.isNaN(date.getTime())) {
    throw new Error(`Invalid date value provided for timezone conversion: ${input}`);
  }
  const zone = isValidIanaTimezone(timeZone) ? timeZone.trim() : "UTC";

  // en-CA formats reliably as YYYY-MM-DD
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: zone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(date);
};

const getTimezoneOffsetMs = (utcMs, timeZone) => {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23",
  }).formatToParts(new Date(utcMs));

  const map = Object.fromEntries(parts.map((p) => [p.type, Number(p.value)]));
  const asUtcMs = Date.UTC(
    map.year,
    map.month - 1,
    map.day,
    map.hour === 24 ? 0 : map.hour,
    map.minute,
    map.second
  );
  return asUtcMs - Math.floor(utcMs / 1000) * 1000;
};

/**
 * Parses a date input (YYYY-MM-DD or ISO timestamp) into a UTC Date.
 * When given a bare YYYY-MM-DD string, evaluates start-of-day (00:00:00.000)
 * or end-of-day (23:59:59.999) in the user's IANA timezone.
 */
export const parseGoalDateBoundary = (
  input,
  timeZone = "UTC",
  boundary = "start"
) => {
  if (input instanceof Date) {
    return Number.isNaN(input.getTime()) ? null : input;
  }
  if (typeof input !== "string" || !input.trim()) return null;

  const trimmed = input.trim();
  const zone = isValidIanaTimezone(timeZone) ? timeZone.trim() : "UTC";

  if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
    if (!isValidDateKey(trimmed)) return null;
    const [year, month, day] = trimmed.split("-").map(Number);
    const isEnd = boundary === "end";
    const targetWallMs = Date.UTC(
      year,
      month - 1,
      day,
      isEnd ? 23 : 0,
      isEnd ? 59 : 0,
      isEnd ? 59 : 0,
      isEnd ? 999 : 0
    );

    const offset1 = getTimezoneOffsetMs(targetWallMs, zone);
    const candidate = targetWallMs - offset1;
    const offset2 = getTimezoneOffsetMs(candidate, zone);
    return new Date(targetWallMs - offset2);
  }

  const parsed = new Date(trimmed);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
};

/**
 * Returns the whole-day calendar difference (toKey - fromKey) between two YYYY-MM-DD strings.
 */
export const diffCalendarDateKeys = (fromKey, toKey) => {
  const [fy, fm, fd] = fromKey.split("-").map(Number);
  const [ty, tm, td] = toKey.split("-").map(Number);
  const msFrom = Date.UTC(fy, fm - 1, fd);
  const msTo = Date.UTC(ty, tm - 1, td);
  return Math.round((msTo - msFrom) / (1000 * 60 * 60 * 24));
};

