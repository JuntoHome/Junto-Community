import { describe, expect, it } from "vitest";
import { worldResult } from "../__fixtures__/discover-harness";
import { ROUTE_KIND_WORDS, routeVerification, searchCoverage } from "./contact-quality";
import type { ContactRoute, ResultEnvelope } from "./types";

describe("routeVerification", () => {
  it("only an accepted route with a published or corroborated label is verified", async () => {
    const result = await worldResult("t01-official-email");
    const label = (evidenceLabel: ContactRoute["evidenceLabel"]) => routeVerification({ ...result.routes[0], evidenceLabel }, result);
    expect(label("officially_published")).toBe("verified");
    expect(label("independently_corroborated")).toBe("verified");
    expect(label("published_not_fully_corroborated")).toBe("unverified");
    expect(label("historical")).toBe("unverified");
  });

  it("a lead is never verified, whatever its label says", async () => {
    const result = await worldResult("t01-official-email");
    const [route] = result.routes;
    expect(routeVerification(route, { leadIds: [route.routeId] })).toBe("unverified");
  });

  it("an inbox is never called Personal", () => {
    expect(ROUTE_KIND_WORDS).toMatchObject({ intended_named: "Personal", general: "General inbox", department: "Department" });
  });
});

describe("searchCoverage", () => {
  it("counts the sources that answered, out of all that were tried", async () => {
    const full = await worldResult("t01-official-email");
    expect(searchCoverage(full)).toEqual({ checked: full.trace.length, total: full.trace.length });
    const gaps = searchCoverage(await worldResult("t12-limits-and-failures"));
    expect(gaps.checked).toBeLessThan(gaps.total);
    expect(searchCoverage({ trace: [] } as Pick<ResultEnvelope, "trace">)).toEqual({ checked: 0, total: 0 });
  });
});
