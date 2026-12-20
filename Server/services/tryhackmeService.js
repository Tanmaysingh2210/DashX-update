/**
 * TryHackMe Service
 *
 * Uses TryHackMe's public API directly via fetch().
 * Includes proper Origin/Referer headers to avoid datacenter-IP rate limiting,
 * plus retry logic and a fallback HTML-based validation method.
 *
 * Endpoints used:
 *   - GET /api/v2/public-profile?username={username}
 *     Returns user info: avatar, level, country, totalPoints, etc.
 *   - GET /api/v2/public-profile/yearly-activity?username={username}&year={YYYY}
 *     Returns per-day activity counts (machines started, questions answered, etc.)
 *     Same data that powers TryHackMe's profile heatmap.
 *
 * Activity format output:
 *   [{ date: "YYYY-MM-DD", count: N }]
 *   where count = activity events on that date
 */

const THM_BASE = "https://tryhackme.com";

/**
 * Headers that mimic a same-origin browser request from tryhackme.com.
 * The Referer and Origin headers are critical — TryHackMe's API rate-limits
 * requests from datacenter IPs that lack these, while allowing same-origin calls.
 */
const THM_HEADERS = {
  "User-Agent":
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
  Accept: "application/json, text/plain, */*",
  "Accept-Language": "en-US,en;q=0.9",
  Referer: "https://tryhackme.com/",
  Origin: "https://tryhackme.com",
};

// ─── cooldown — skip all THM API calls for 30 min after a 429 HTML ──────────

const THM_COOLDOWN_MS = 30 * 60 * 1000; // 30 minutes
let thmCooldownUntil = 0; // timestamp — 0 means no cooldown active

const setThmCooldown = () => {
  thmCooldownUntil = Date.now() + THM_COOLDOWN_MS;
  const resumeAt = new Date(thmCooldownUntil).toLocaleTimeString();
  console.log(
    `[TryHackMe] Cooldown activated — skipping all THM API calls until ${resumeAt} (30 min)`
  );
};

const isThmCoolingDown = () => {
  if (Date.now() < thmCooldownUntil) return true;
  thmCooldownUntil = 0; // cooldown expired, reset
  return false;
};

// ─── helper — sleep utility ─────────────────────────────────────────────────

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// ─── ScraperAPI key pool (balanced random selection) ────────────────────────

const keyUsageCounts = new Map();

/**
 * Returns configured ScraperAPI keys from env (SCRAPER_API_KEY1, SCRAPER_API_KEY2,
 * plus optional fallback SCRAPER_API_KEY), trimmed and deduplicated.
 */
export const getScraperApiKeys = () => {
  const raw = [
    process.env.SCRAPER_API_KEY1,
    process.env.SCRAPER_API_KEY2,
    process.env.SCRAPER_API_KEY,
  ];
  const unique = [];
  const seen = new Set();
  for (const val of raw) {
    const cleaned = typeof val === "string" ? val.trim() : "";
    if (cleaned && !seen.has(cleaned)) {
      seen.add(cleaned);
      unique.push(cleaned);
    }
  }
  return unique;
};

/**
 * Randomly selects a ScraperAPI key while keeping call counts strictly balanced
 * across all configured keys (least-used with random tie-breaking).
 *
 * @returns {string|null} Selected API key, or null if none configured
 */
export const selectScraperApiKey = () => {
  const keys = getScraperApiKeys();
  if (keys.length === 0) return null;

  let minCount = Infinity;
  for (const k of keys) {
    const count = keyUsageCounts.get(k) || 0;
    if (count < minCount) minCount = count;
  }

  const candidates = keys.filter((k) => (keyUsageCounts.get(k) || 0) === minCount);
  const selected = candidates[Math.floor(Math.random() * candidates.length)];
  keyUsageCounts.set(selected, minCount + 1);

  const keyIdx = keys.indexOf(selected) + 1;
  console.log(`[TryHackMe] Selected ScraperAPI key #${keyIdx} (syncs: ${minCount + 1})`);

  return selected;
};

export const getScraperApiKeyStats = () =>
  getScraperApiKeys().map((k, idx) => ({
    slot: `key_${idx + 1}`,
    uses: keyUsageCounts.get(k) || 0,
  }));

export const resetScraperApiKeyUsage = () => {
  keyUsageCounts.clear();
};

// ─── helper — fetch JSON from a THM API endpoint with retry ─────────────────

/**
 * Fetches JSON from a TryHackMe API endpoint using ScraperAPI (or plain fetch fallback).
 * Automatically retries on 429 (rate-limited) responses with exponential backoff.
 * Returns null immediately if THM is in cooldown (after a 429 HTML block).
 *
 * @param {string} apiPath         - API path e.g. "/api/v2/public-profile?username=X"
 * @param {number} retries         - Number of retries remaining (default: 3)
 * @param {string|null} preferredApiKey - Optional key chosen for the current sync
 * @param {Set<string>} triedKeys  - Keys already tried in this request (for 401/403 fallback)
 * @returns {Promise<object|null>} - Parsed JSON from the API, or null if cooling down
 */
const fetchFromTHM = async (
  apiPath,
  retries = 3,
  preferredApiKey = null,
  triedKeys = new Set()
) => {
  // Skip entirely if we're in cooldown from a previous 429 block
  if (isThmCoolingDown()) return null;

  const targetUrl = `${THM_BASE}${apiPath}`;
  const apiKey = preferredApiKey || selectScraperApiKey();

  let resp;
  if (apiKey) {
    const encoded = encodeURIComponent(targetUrl);
    resp = await fetch(
      `https://api.scraperapi.com/?api_key=${apiKey}&url=${encoded}`,
      { signal: AbortSignal.timeout(30000) } // scraperapi is slower — needs longer timeout
    );
  } else {
    resp = await fetch(targetUrl, { headers: THM_HEADERS });
  }

  if (resp.status === 429) {
    // Check if the 429 is a Vercel security checkpoint (HTML, not JSON).
    // These don't resolve with simple retries — activate cooldown and fail fast.
    const contentType = resp.headers.get("content-type") || "";
    if (contentType.includes("text/html")) {
      setThmCooldown();
      const err = new Error(
        "TryHackMe blocked by Vercel security checkpoint (429 HTML). Cooldown activated."
      );
      err.code = "RATE_LIMITED";
      throw err;
    }

    if (retries <= 0) {
      const err = new Error(
        "TryHackMe rate limit exceeded. Please try again in a minute."
      );
      err.code = "RATE_LIMITED";
      throw err;
    }

    // Use Retry-After header if present, otherwise exponential backoff
    const retryAfter = resp.headers.get("retry-after");
    const waitMs = retryAfter
      ? parseInt(retryAfter, 10) * 1000
      : (4 - retries) * 3000; // 3s, 6s, 9s

    console.log(
      `[TryHackMe] Rate limited (429). Retrying in ${waitMs}ms… (${retries} retries left)`
    );
    await sleep(waitMs);
    return fetchFromTHM(apiPath, retries - 1, apiKey, triedKeys);
  }

  if (!resp.ok) {
    const bodySnippet = await resp.text().catch(() => "");
    if (apiKey && (resp.status === 401 || resp.status === 403)) {
      triedKeys.add(apiKey);
      const allKeys = getScraperApiKeys();
      const fallbackKey = allKeys.find((k) => !triedKeys.has(k));
      if (fallbackKey) {
        keyUsageCounts.set(fallbackKey, (keyUsageCounts.get(fallbackKey) || 0) + 1);
        console.warn(
          `[TryHackMe] ScraperAPI key #${allKeys.indexOf(apiKey) + 1} returned ${resp.status}; falling back to key #${allKeys.indexOf(fallbackKey) + 1}`
        );
        return fetchFromTHM(apiPath, retries, fallbackKey, triedKeys);
      }
    }
    const detail = bodySnippet ? ` — ${bodySnippet.slice(0, 120).trim()}` : "";
    throw new Error(`TryHackMe API error ${resp.status} for ${apiPath}${detail}`);
  }

  return resp.json();
};

// ─── fallback — validate via profile page HTML ──────────────────────────────

/**
 * Fallback validation: fetch the public profile page and check if the
 * <title> tag contains the username.
 *
 * @param {string} username
 * @param {string|null} preferredApiKey
 * @returns {Promise<boolean>} true if the profile page exists
 */
const validateViaProfilePage = async (username, preferredApiKey = null) => {
  try {
    console.log(
      `[TryHackMe] Falling back to profile page validation for: ${username}`
    );
    const targetUrl = `${THM_BASE}/r/p/${encodeURIComponent(username)}`;
    const apiKey = preferredApiKey || selectScraperApiKey();

    let resp;
    if (apiKey) {
      const encoded = encodeURIComponent(targetUrl);
      resp = await fetch(
        `https://api.scraperapi.com/?api_key=${apiKey}&url=${encoded}`,
        { signal: AbortSignal.timeout(30000) }
      );
    } else {
      resp = await fetch(targetUrl, {
        headers: {
          "User-Agent": THM_HEADERS["User-Agent"],
          Accept: "text/html",
        },
        redirect: "follow",
      });
    }

    if (!resp.ok) return false;

    // Read just enough of the HTML to find the <title> tag
    const html = await resp.text();
    // A valid profile page has a title like "TryHackMe | shlokbhatia16"
    // An invalid/not-found profile will have a generic title or redirect
    const titleMatch = html.match(/<title[^>]*>([^<]+)<\/title>/i);
    if (titleMatch) {
      const title = titleMatch[1].toLowerCase();
      const unameLower = username.toLowerCase();
      if (title.includes(unameLower)) {
        console.log(`[TryHackMe] Profile page confirms user exists: ${username}`);
        return true;
      }
    }

    console.log(`[TryHackMe] Profile page did not confirm user: ${username}`);
    return false;
  } catch (err) {
    console.error(`[TryHackMe] Profile page fallback failed:`, err.message);
    return false;
  }
};

// ─── validate username via public profile API ───────────────────────────────

/**
 * Validates a TryHackMe username by calling the public-profile API.
 * If the API is rate-limited, falls back to checking the profile HTML page.
 *
 * @param {string} username
 * @returns {Promise<{ userId: string, avatar: string|null }>}
 * @throws if user not found or request fails
 */
export const fetchTryHackMeUserId = async (username, apiKey = null) => {
  console.log(`[TryHackMe] Fetching profile for: ${username}`);
  const selectedKey = apiKey || selectScraperApiKey();

  try {
    const json = await fetchFromTHM(
      `/api/v2/public-profile?username=${encodeURIComponent(username)}`,
      3,
      selectedKey
    );

    // null = cooldown active, treat as rate-limited
    if (!json) {
      const err = new Error("TryHackMe is in cooldown. Skipping.");
      err.code = "RATE_LIMITED";
      throw err;
    }

    if (json.status !== "success" || !json.data?.username) {
      throw new Error(`TryHackMe user "${username}" not found`);
    }

    console.log(
      `[TryHackMe] Found user: ${json.data.username}, level: ${json.data.level}`
    );

    return {
      userId: json.data.username,
      avatar: json.data.avatar || null,
      level: json.data.level || null,
      points: json.data.totalPoints || 0,
    };
  } catch (err) {
    // If rate-limited, try the HTML fallback before giving up
    if (err.code === "RATE_LIMITED") {
      const exists = await validateViaProfilePage(username, selectedKey);
      if (exists) {
        // User exists but we couldn't get full profile data — return minimal info
        return {
          userId: username,
          avatar: null,
          level: null,
          points: 0,
        };
      }
    }
    throw err;
  }
};

// ─── fetch yearly activity ──────────────────────────────────────────────────

/**
 * Fetches all TryHackMe activity by querying the yearly-activity endpoint
 * for each relevant year. This is the same data that powers THM's profile heatmap.
 *
 * Activity events include: machines started, questions answered, file downloads.
 *
 * @param {string} username      - TryHackMe username
 * @param {string} thmUserId     - kept for API compat (now unused, username is enough)
 * @returns {Promise<Array<{ date: string, count: number }>>}
 */
export const fetchAllTryHackMeActivity = async (username, thmUserId, apiKey = null) => {
  console.log(`[TryHackMe] fetching yearly activity for: ${username}`);
  const selectedKey = apiKey || selectScraperApiKey();

  const currentYear = new Date().getFullYear();
  // Fetch current year + 2 previous years to get a good history
  const years = [currentYear - 2, currentYear - 1, currentYear];

  // Fetch sequentially with small delays to avoid hitting rate limits
  const allDays = [];
  for (const year of years) {
    try {
      const json = await fetchFromTHM(
        `/api/v2/public-profile/yearly-activity?username=${encodeURIComponent(
          username
        )}&year=${year}`,
        3,
        selectedKey
      );

      // null = cooldown active, skip this year
      if (json && json.status === "success" && json.data?.yearlyActivity) {
        const activeDays = json.data.yearlyActivity
          .filter((d) => d.count > 0)
          .map((d) => ({ date: d.date, count: d.count }));

        allDays.push(...activeDays);
        console.log(
          `[TryHackMe] ${year}: ${activeDays.length} active days`
        );
      }
    } catch (err) {
      console.error(
        `[TryHackMe] Failed to fetch year ${year}: ${err.message}`
      );
    }

    // Small delay between requests to stay under rate limit
    await sleep(500);
  }

  // sort ascending by date
  allDays.sort((a, b) => (a.date > b.date ? 1 : -1));

  console.log(`[TryHackMe] done. ${allDays.length} total active days`);
  return allDays;
};

// ─── incremental — current year only ────────────────────────────────────────

/**
 * Fetches only the current year's activity.
 */
export const fetchCurrentYearTryHackMeActivity = async (
  username,
  thmUserId,
  apiKey = null
) => {
  console.log(`[TryHackMe] fetching current year activity for: ${username}`);
  const selectedKey = apiKey || selectScraperApiKey();

  const currentYear = new Date().getFullYear();
  const json = await fetchFromTHM(
    `/api/v2/public-profile/yearly-activity?username=${encodeURIComponent(
      username
    )}&year=${currentYear}`,
    3,
    selectedKey
  );

  // null = cooldown active, or API failure
  if (!json || json.status !== "success" || !json.data?.yearlyActivity) {
    if (!json) console.log(`[TryHackMe] Skipping ${currentYear} — cooldown active`);
    else console.error(`[TryHackMe] Failed to fetch year ${currentYear}`);
    return [];
  }

  const activeDays = json.data.yearlyActivity
    .filter((d) => d.count > 0)
    .map((d) => ({ date: d.date, count: d.count }));

  console.log(
    `[TryHackMe] ${currentYear}: ${activeDays.length} active days`
  );
  return activeDays;
};

// ─── utility — validate a TryHackMe username ────────────────────────────────

/**
 * Quick check: does this username exist on TryHackMe?
 * Returns { valid: boolean, userId: string|null, rateLimited: boolean }
 */
export const validateTryHackMeUsername = async (username) => {
  try {
    console.log(
      `[TryHackMe] validateTryHackMeUsername called for: ${username}`
    );
    const { userId } = await fetchTryHackMeUserId(username);
    console.log(`[TryHackMe] User validation successful. userId: ${userId}`);
    return { valid: true, userId, rateLimited: false };
  } catch (err) {
    console.error(`[TryHackMe] User validation failed:`, err.message);
    return {
      valid: false,
      userId: null,
      rateLimited: err.code === "RATE_LIMITED",
    };
  }
};

// ─── profile stats — rooms completed, level, points ─────────────────────────

/**
 * Fetches profile stats for the dashboard activity panel.
 * Returns rooms completed, level, and total points.
 * Returns null if rate-limited (caller should handle gracefully).
 *
 * @param {string} username - TryHackMe username
 * @returns {Promise<{ roomsCompleted: number, level: number, totalPoints: number } | null>}
 */
export const fetchTryHackMeProfileStats = async (username, apiKey = null) => {
  try {
    const selectedKey = apiKey || selectScraperApiKey();
    const json = await fetchFromTHM(
      `/api/v2/public-profile?username=${encodeURIComponent(username)}`,
      3,
      selectedKey
    );

    // null = cooldown active
    if (!json || json.status !== "success" || !json.data) {
      return null;
    }

    const d = json.data;

    // The API has used different field names across versions — try all known ones
    const roomsCompleted = d.completedRoomsNumber
      ?? d.roomsCompleted
      ?? d.completedRoomsCount
      ?? d.completedRooms
      ?? d.rooms
      ?? null;

    return {
      roomsCompleted,
      level: d.level ?? 0,
      totalPoints: d.totalPoints ?? 0,
      rank: d.rank ?? null,
      lastActive: d.lastActive ?? d.lastSeen ?? null,
    };
  } catch (err) {
    console.error(`[TryHackMe] fetchProfileStats failed:`, err.message);
    return null; // graceful degradation — panel still shows activity-based data
  }
};