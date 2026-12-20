import { describe, it, beforeEach, after } from "node:test";
import assert from "node:assert/strict";
import {
  getScraperApiKeys,
  selectScraperApiKey,
  getScraperApiKeyStats,
  resetScraperApiKeyUsage,
  fetchTryHackMeProfileStats,
  fetchCurrentYearTryHackMeActivity,
} from "../services/tryhackmeService.js";

const origEnv = {
  KEY1: process.env.SCRAPER_API_KEY1,
  KEY2: process.env.SCRAPER_API_KEY2,
  KEY: process.env.SCRAPER_API_KEY,
};
const origFetch = globalThis.fetch;

beforeEach(() => {
  resetScraperApiKeyUsage();
  process.env.SCRAPER_API_KEY1 = "key_one_secret";
  process.env.SCRAPER_API_KEY2 = "key_two_secret";
  delete process.env.SCRAPER_API_KEY;
});

after(() => {
  globalThis.fetch = origFetch;
  if (origEnv.KEY1 !== undefined) process.env.SCRAPER_API_KEY1 = origEnv.KEY1;
  else delete process.env.SCRAPER_API_KEY1;
  if (origEnv.KEY2 !== undefined) process.env.SCRAPER_API_KEY2 = origEnv.KEY2;
  else delete process.env.SCRAPER_API_KEY2;
  if (origEnv.KEY !== undefined) process.env.SCRAPER_API_KEY = origEnv.KEY;
  else delete process.env.SCRAPER_API_KEY;
});

describe("TryHackMe ScraperAPI key balancer", () => {
  it("loads SCRAPER_API_KEY1 and SCRAPER_API_KEY2 cleanly and deduplicates", () => {
    process.env.SCRAPER_API_KEY1 = "  key_one_secret  ";
    process.env.SCRAPER_API_KEY = "key_one_secret";
    assert.deepEqual(getScraperApiKeys(), ["key_one_secret", "key_two_secret"]);
  });

  it("distributes load equally across both keys while picking randomly per pair", () => {
    const firstPickCounts = { key_one_secret: 0, key_two_secret: 0 };

    for (let i = 0; i < 40; i++) {
      resetScraperApiKeyUsage();
      const first = selectScraperApiKey();
      const second = selectScraperApiKey();
      assert.notEqual(first, second, "consecutive picks must balance across both keys");
      firstPickCounts[first]++;
    }

    // Over 40 independent pairs, both keys should be picked first at least multiple times
    assert.ok(firstPickCounts.key_one_secret > 5);
    assert.ok(firstPickCounts.key_two_secret > 5);

    // Continuous 100 syncs -> exact 50 / 50 split
    resetScraperApiKeyUsage();
    for (let i = 0; i < 100; i++) {
      selectScraperApiKey();
    }
    const stats = getScraperApiKeyStats();
    assert.deepEqual(stats, [
      { slot: "key_1", uses: 50 },
      { slot: "key_2", uses: 50 },
    ]);
  });

  it("uses the passed sync key across THM calls and falls back if one key returns 401", async () => {
    const calledUrls = [];
    globalThis.fetch = async (url) => {
      const u = String(url);
      calledUrls.push(u);
      if (u.includes("api_key=key_one_secret")) {
        return {
          ok: false,
          status: 401,
          headers: new Map(),
          async text() {
            return "Unauthorized request, please make sure your API key is valid.";
          },
        };
      }
      return {
        ok: true,
        status: 200,
        headers: new Map(),
        async json() {
          if (u.includes("yearly-activity")) {
            return { status: "success", data: { yearlyActivity: [{ date: "2026-12-20", count: 3 }] } };
          }
          return {
            status: "success",
            data: { completedRoomsNumber: 8, level: 4, totalPoints: 1044, rank: "Top 30%" },
          };
        },
      };
    };

    const days = await fetchCurrentYearTryHackMeActivity("shlokbhatia16", "shlokbhatia16", "key_one_secret");
    assert.deepEqual(days, [{ date: "2026-12-20", count: 3 }]);
    assert.equal(calledUrls.length, 2);
    assert.ok(calledUrls[0].includes("api_key=key_one_secret"));
    assert.ok(calledUrls[1].includes("api_key=key_two_secret"));

    const stats = await fetchTryHackMeProfileStats("shlokbhatia16", "key_two_secret");
    assert.equal(stats.roomsCompleted, 8);
    assert.equal(stats.totalPoints, 1044);
  });
});
