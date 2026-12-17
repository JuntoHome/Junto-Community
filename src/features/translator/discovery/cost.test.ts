import { describe, expect, it } from "vitest";
import { costOf, pricesFor } from "./cost";
import { DISCOVERY_LIMITS } from "./limits";

/** The cost of web search calls (TR-63). */

const NONE = { inputTokens: 0, cachedInputTokens: 0, outputTokens: 0, searches: 0 };
const MINI = pricesFor("gpt-5.4-mini");
const SOL = pricesFor("gpt-6.2-sol");

describe("pricesFor", () => {
  it("gives a listed model its own prices from limits.ts, with the web search fee", () => {
    const { models, webSearch } = DISCOVERY_LIMITS.prices;
    expect(MINI).toEqual({
      inputPerMillionUsd: models["gpt-5.4-mini"].inputPerMillionUsd,
      cachedInputPerMillionUsd: models["gpt-5.4-mini"].cachedInputPerMillionUsd,
      outputPerMillionUsd: models["gpt-5.4-mini"].outputPerMillionUsd,
      searchPerThousandUsd: webSearch.perThousandCallsUsd,
    });
    expect(SOL).toMatchObject({ inputPerMillionUsd: 2, cachedInputPerMillionUsd: 0.1, outputPerMillionUsd: 10 });
  });

  it("prices a model limits.ts doesn't list at the dearest listed price of each kind", () => {
    expect(pricesFor("some-unpriced-model")).toEqual({
      inputPerMillionUsd: 2,
      cachedInputPerMillionUsd: 0.1,
      outputPerMillionUsd: 10,
      searchPerThousandUsd: 10,
    });
    expect(pricesFor("toString")).toEqual(pricesFor("some-unpriced-model"));
  });
});

describe("costOf", () => {
  it("costs zero for zero usage", () => {
    expect(costOf(NONE, MINI)).toBe(0);
    expect(costOf(NONE, pricesFor("some-unpriced-model"))).toBe(0);
  });

  it("charges $10 per 1,000 searches, a failed call included", () => {
    expect(costOf({ ...NONE, searches: 1 }, MINI)).toBe(0.01);
    expect(costOf({ ...NONE, searches: 3 }, MINI)).toBeCloseTo(0.03, 12);
  });

  it("charges each kind of token at its own price, cached tokens never twice", () => {
    expect(costOf({ ...NONE, inputTokens: 1_000_000 }, MINI)).toBeCloseTo(0.75, 12);
    expect(costOf({ ...NONE, inputTokens: 1_000_000, cachedInputTokens: 1_000_000 }, MINI)).toBeCloseTo(0.075, 12);
    expect(costOf({ ...NONE, outputTokens: 1_000_000 }, MINI)).toBeCloseTo(4.5, 12);
  });

  it("gives TR-57's sum for one call on gpt-5.4-mini (T01's domain search)", () => {
    // (7151 - 2432) × 0.75 + 2432 × 0.075 + 149 × 4.5, per 1M tokens, plus one search at $0.01.
    const expected = (4719 * 0.75 + 2432 * 0.075 + 149 * 4.5) / 1_000_000 + 0.01;
    const cost = costOf({ inputTokens: 7151, cachedInputTokens: 2432, outputTokens: 149, searches: 1 }, MINI);
    expect(cost).toBeCloseTo(expected, 12);
    expect(cost).toBeCloseTo(0.01439215, 10);
  });

  it("gives the same sum on gpt-6.2-sol at its prices", () => {
    const expected = (8795 * 2 + 0 * 0.1 + 284 * 10) / 1_000_000 + 0.01;
    expect(costOf({ inputTokens: 8795, cachedInputTokens: 0, outputTokens: 284, searches: 1 }, SOL)).toBeCloseTo(expected, 12);
  });

  it("never counts more cached tokens than input tokens", () => {
    expect(costOf({ ...NONE, inputTokens: 10, cachedInputTokens: 50 }, MINI)).toBeCloseTo((10 * 0.075) / 1_000_000, 15);
  });
});
