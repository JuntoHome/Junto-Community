import { describe, expect, it } from "vitest";
import { DISCOVERY_LIMITS } from "./limits";

/** Every number in `value`, with its path: ["research.namedSearches", 10], ... */
function numbersIn(value: unknown, at = ""): [string, number][] {
  if (typeof value === "number") return [[at, value]];
  if (typeof value !== "object" || value === null) return [];
  return Object.entries(value).flatMap(([key, child]) => numbersIn(child, at === "" ? key : `${at}.${key}`));
}

/** Every object in `value`, itself included. */
function objectsIn(value: unknown): object[] {
  if (typeof value !== "object" || value === null) return [];
  return [value, ...Object.values(value).flatMap(objectsIn)];
}

describe("DISCOVERY_LIMITS", () => {
  it("every number is positive and finite", () => {
    const numbers = numbersIn(DISCOVERY_LIMITS);
    expect(numbers.length).toBeGreaterThan(20);
    for (const [path, value] of numbers) {
      expect(Number.isFinite(value), path).toBe(true);
      expect(value, path).toBeGreaterThan(0);
    }
  });

  it("counts, sizes, timeouts and bytes are whole numbers", () => {
    const { research, run, time, fetching, evidence, sizes } = DISCOVERY_LIMITS;
    for (const [path, value] of numbersIn({ research, run, time, fetching, evidence, sizes })) {
      expect(Number.isInteger(value), path).toBe(true);
    }
  });

  it("at least one business per run, and no more at once than per run", () => {
    const { run } = DISCOVERY_LIMITS;
    expect(run.businessesPerRun).toBeGreaterThanOrEqual(1);
    expect(run.businessesAtOnce).toBeLessThanOrEqual(run.businessesPerRun);
  });

  it("the run's cost cap is at least the business's", () => {
    expect(DISCOVERY_LIMITS.cost.runCapUsd).toBeGreaterThanOrEqual(DISCOVERY_LIMITS.cost.businessCapUsd);
  });

  it("a page fetch and a search call each time out before the business does", () => {
    const { time } = DISCOVERY_LIMITS;
    expect(time.pageFetchTimeoutMs).toBeLessThan(time.businessTimeoutMs);
    expect(time.callTimeoutMs).toBeLessThan(time.businessTimeoutMs);
  });

  it("a step never asks for more than the named budget", () => {
    const { research } = DISCOVERY_LIMITS;
    expect(research.searchesPerStep).toBeLessThanOrEqual(research.namedSearches);
    expect(research.pagesPerStep).toBeLessThanOrEqual(research.namedPages);
  });

  it("every price has the date it was checked and its source page", () => {
    const { webSearch, models } = DISCOVERY_LIMITS.prices;
    const prices = [webSearch, ...Object.values(models)];
    expect(prices.length).toBeGreaterThanOrEqual(2);
    for (const price of prices) {
      expect(price.checkedOn).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      expect(Number.isNaN(Date.parse(price.checkedOn))).toBe(false);
      expect(price.source).toMatch(/^https:\/\/\S+$/);
    }
  });

  it("the evidence and trace caps follow the research budget", () => {
    const { research, sizes } = DISCOVERY_LIMITS;
    const pages = research.namedPages + research.nextBestPages;
    const searches = research.namedSearches + research.nextBestSearches;
    expect(sizes.evidencePerBusiness).toBe(pages);
    expect(sizes.traceEntriesPerBusiness).toBe(pages + searches);
  });

  it("a person counts as near an email only inside the excerpt kept around it", () => {
    const { evidence, sizes } = DISCOVERY_LIMITS;
    expect(evidence.nearbyChars).toBeLessThan(sizes.contextChars);
  });

  it("is frozen all the way down", () => {
    for (const object of objectsIn(DISCOVERY_LIMITS)) expect(Object.isFrozen(object)).toBe(true);
    expect(() => {
      (DISCOVERY_LIMITS.run as { businessesPerRun: number }).businessesPerRun = 99;
    }).toThrow(TypeError);
  });
});
