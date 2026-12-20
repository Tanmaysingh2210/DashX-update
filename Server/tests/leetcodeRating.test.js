import { describe, it, beforeEach, after } from "node:test";
import assert from "node:assert/strict";
import { Types } from "mongoose";
import User from "../models/User.js";
import { fetchLeetCodeContestRanking } from "../services/leetcodeService.js";
import { getLeetCodeRatingHistory } from "../controllers/activityController.js";

const origFetch = globalThis.fetch;
const origFindById = User.findById;

beforeEach(() => {
  globalThis.fetch = origFetch;
  User.findById = origFindById;
});

after(() => {
  globalThis.fetch = origFetch;
  User.findById = origFindById;
});

describe("LeetCode contest rating fetching & caching endpoint", () => {
  it("filters attended contests, sorts chronologically, and rounds ratings", async () => {
    globalThis.fetch = async () => ({
      ok: true,
      async json() {
        return {
          data: {
            userContestRanking: {
              attendedContestsCount: 2,
              rating: 1549.67,
              globalRanking: 292528,
              topPercentage: 33.01,
            },
            userContestRankingHistory: [
              {
                attended: true,
                rating: 1549.67,
                ranking: 5553,
                problemsSolved: 2,
                totalProblems: 4,
                contest: { title: "Weekly Contest 524", startTime: 1792290600 },
              },
              {
                attended: false,
                rating: 1500,
                ranking: 0,
                problemsSolved: 0,
                totalProblems: 4,
                contest: { title: "Skipped Contest", startTime: 1791685800 },
              },
              {
                attended: true,
                rating: 1442.4,
                ranking: 9365,
                problemsSolved: 2,
                totalProblems: 4,
                contest: { title: "Weekly Contest 522", startTime: 1791081000 },
              },
            ],
          },
        };
      },
    });

    const result = await fetchLeetCodeContestRanking("Tanmay2210");
    assert.equal(result.rating, 1550);
    assert.equal(result.maxRating, 1550);
    assert.equal(result.globalRanking, 292528);
    assert.equal(result.topPercentage, 33.01);
    assert.equal(result.attendedContests, 2);
    assert.equal(result.ratingHistory.length, 2);
    assert.equal(result.ratingHistory[0].contestTitle, "Weekly Contest 522");
    assert.equal(result.ratingHistory[0].rating, 1442);
    assert.equal(result.ratingHistory[1].contestTitle, "Weekly Contest 524");
    assert.equal(result.ratingHistory[1].rating, 1550);
  });

  it("handles users with no rated LeetCode contests gracefully", async () => {
    globalThis.fetch = async () => ({
      ok: true,
      async json() {
        return {
          data: {
            userContestRanking: null,
            userContestRankingHistory: [],
          },
        };
      },
    });

    const result = await fetchLeetCodeContestRanking("unrated_lc");
    assert.equal(result.rating, null);
    assert.equal(result.maxRating, null);
    assert.equal(result.attendedContests, 0);
    assert.deepEqual(result.ratingHistory, []);
  });

  it("GET /activity/leetcode-rating-history returns cached ratingHistory without calling external API", async () => {
    const userId = new Types.ObjectId();
    const cachedHistory = [
      { contestTitle: "Weekly Contest 522", startTimeSeconds: 1791081000, rating: 1443, ranking: 9365, problemsSolved: 2, totalProblems: 4 },
    ];

    globalThis.fetch = async () => {
      throw new Error("External API must not be called on cached rating history fetch");
    };

    User.findById = () => ({
      select() { return this; },
      lean: async () => ({
        _id: userId,
        leetcodeUsername: "Tanmay2210",
        leetcodeRatingHistory: cachedHistory,
      }),
    });

    const res = {
      statusCode: 200,
      body: null,
      status(code) { this.statusCode = code; return this; },
      json(payload) { this.body = payload; return this; },
    };

    await getLeetCodeRatingHistory({ user: { _id: userId } }, res);
    assert.equal(res.statusCode, 200);
    assert.equal(res.body.username, "Tanmay2210");
    assert.deepEqual(res.body.ratingHistory, cachedHistory);
  });
});
