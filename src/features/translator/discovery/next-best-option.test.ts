import { describe, expect, it } from "vitest";
import { createFakeWeb, FAKE_WEB_NOW, loadWebWorld, type FakeWeb, type WebWorld } from "../__fixtures__/fake-web";
import { DISCOVERY_LIMITS } from "./limits";
import { findNextBestOption, hasEmailRoute, NEXT_BEST_BUDGET, rankRoutes, type RouteCandidate } from "./next-best-option";
import { researchBusiness, type NamedResearch, type ResearchDeps } from "./research";

/** The Next Best Option on the fake web (TR-64). */

const MODEL = "gpt-5.4-mini";

function depsFor(web: FakeWeb, extra: Partial<ResearchDeps> = {}): ResearchDeps {
  return { webSearch: web.webSearch, fetchPage: web.fetchPage, now: () => FAKE_WEB_NOW, model: MODEL, wait: async () => {}, ...extra };
}

/** Named research, then the Next Best Option, on one fake web. `extra` goes to the Next Best Option only. */
async function run(name: string, extra: Partial<ResearchDeps> = {}, change: (named: NamedResearch) => NamedResearch = (named) => named) {
  const world: WebWorld = loadWebWorld(name);
  const web = createFakeWeb(world);
  const named = change(await researchBusiness(world.business, depsFor(web)));
  const before = web.calls.length;
  const nextBest = await findNextBestOption(world.business, named, depsFor(web, extra));
  const calls = web.calls.slice(before).map((call) => (call.kind === "search" ? call.request.query : call.url));
  const routes = rankRoutes(world.business, nextBest.addresses, nextBest.channels, null, FAKE_WEB_NOW);
  return { world, web, named, nextBest, calls, routes };
}

/** A candidate as `type value standing`, for short comparisons. */
const brief = (candidate: RouteCandidate) => `${candidate.routeType} ${candidate.value} ${candidate.standing}`;

describe("findNextBestOption: when it runs", () => {
  it("doesn't run when the person's email was accepted (T01)", async () => {
    const { nextBest, calls } = await run("t01-official-email");
    expect(nextBest).toMatchObject({ ran: false, reasonForStop: "target_accepted", searchesUsed: 0, pagesRead: 0, costUsd: 0, trace: [] });
    expect(calls).toEqual([]);
  });

  it("uses an inbox named research found, with no new search or page (T02)", async () => {
    const { nextBest, calls, routes } = await run("t02-general-inbox");
    expect(nextBest).toMatchObject({ ran: true, reasonForStop: "earlier_findings", limitsHit: [], searchesUsed: 0, pagesRead: 0, costUsd: 0, trace: [] });
    expect(calls).toEqual([]);
    expect(routes.candidates.map(brief)).toEqual(["general info@cholla-freight.example recommended"]);
  });

  it("only reuses what was found after named research stopped at the cost or time limit", async () => {
    for (const kind of ["cost", "time"] as const) {
      const { nextBest, calls } = await run("t12-limits-and-failures", {}, (named) => ({ ...named, limitsHit: [kind] }));
      expect(nextBest).toMatchObject({ ran: true, reasonForStop: "earlier_findings", searchesUsed: 0 });
      expect(calls).toEqual([]);
    }
  });
});

describe("findNextBestOption: its own budget", () => {
  it("sends its own queries, after named research's, and stops when they are done (T07)", async () => {
    const { world, named, nextBest, calls } = await run("t07-historical-listings");
    expect(calls).toEqual([
      'site:coppercanyon-catering.example "contact us"',
      "site:coppercanyon-catering.example staff OR team OR leadership OR about",
      '"@coppercanyon-catering.example" contact OR info OR office OR sales',
      '"Copper Canyon Catering" Scottsdale AZ phone',
      '"Copper Canyon Catering" Scottsdale AZ email',
    ]);
    expect(nextBest).toMatchObject({ reasonForStop: "all_queries_done", limitsHit: [], searchesUsed: 5 });
    expect(nextBest.searchesUsed).toBeLessThanOrEqual(DISCOVERY_LIMITS.research.nextBestSearches);
    expect(world.business.contactName).toBe("Nora Diaz");
    for (const query of calls) expect(query).not.toContain("Nora");
    // Its trace follows named research's: its counts carry on from there.
    expect(nextBest.trace).toHaveLength(5);
    expect(nextBest.trace[0].searchesSoFar).toBe(named.searchesUsed + 1);
  });

  it("stops at its own search limit, which `limits` may lower", async () => {
    const { nextBest, calls } = await run("t07-historical-listings", { limits: { searches: 2 } });
    expect(nextBest).toMatchObject({ reasonForStop: "search_limit", limitsHit: ["searches"], searchesUsed: 2 });
    expect(calls).toHaveLength(2);
  });

  it("can't raise its budget above limits.ts", async () => {
    const { nextBest } = await run("t07-historical-listings", { limits: { searches: 50 } });
    expect(NEXT_BEST_BUDGET.searches).toBe(DISCOVERY_LIMITS.research.nextBestSearches);
    expect(nextBest.searchesUsed).toBeLessThanOrEqual(NEXT_BEST_BUDGET.searches);
  });

  it("shares the business's cost cap: it gets only what named research left", async () => {
    const cap = DISCOVERY_LIMITS.cost.businessCapUsd;
    const { nextBest, calls } = await run("t07-historical-listings", {}, (named) => ({ ...named, costUsd: cap }));
    expect(nextBest).toMatchObject({ reasonForStop: "cost_limit", limitsHit: ["cost"], searchesUsed: 0, costUsd: 0 });
    expect(calls).toEqual([]);
  });

  it("never re-sends a query or re-reads a page named research already did", async () => {
    const { web, named, calls } = await run("t11-access-limited");
    const namedQueries = new Set(named.trace.flatMap((entry) => (entry.query === null ? [] : [entry.query])));
    for (const call of calls) expect(namedQueries.has(call)).toBe(false);
    const pages = web.calls.flatMap((call) => (call.kind === "page" ? [call.url] : []));
    expect(new Set(pages).size).toBe(pages.length);
  });
});

describe("findNextBestOption: what it finds", () => {
  it("offers another named manager as a route with their name and role, and keeps the person (T05)", async () => {
    const { world, routes } = await run("t05-alternate-manager");
    expect(routes.candidates).toEqual([
      expect.objectContaining({
        routeType: "alternative_named",
        value: "ray.kim@palo-verde-dental.example",
        standing: "recommended",
        recipientName: "Ray Kim",
        recipientRole: "Practice Manager",
        label: "officially_published",
      }),
    ]);
    expect(routes.candidates.some((candidate) => candidate.routeType === "intended_named")).toBe(false);
    expect(world.business.contactName).toBe("Ellen Brooks");
  });

  it("keeps another named person as a lead when the page doesn't show their role near the address (T05)", async () => {
    const { world, nextBest } = await run("t05-alternate-manager");
    const weaker = nextBest.addresses.map((address) => ({ ...address, sources: address.sources.map((source) => ({ ...source, rolesSeen: [] })) }));
    const { candidates } = rankRoutes(world.business, weaker, [], null, FAKE_WEB_NOW);
    expect(candidates.map(brief)).toEqual(["alternative_named ray.kim@palo-verde-dental.example lead"]);
    expect(candidates[0].recipientRole).toBeNull();
    expect(hasEmailRoute(candidates)).toBe(false);
  });

  it("offers the local branch's inbox first and the head office's as corporate (T06)", async () => {
    const { routes } = await run("t06-chain-branch");
    expect(routes.candidates.map((candidate) => [candidate.routeType, candidate.value, candidate.scope, candidate.standing])).toEqual([
      ["branch", "mesa@desertsun-hardware.example", "local", "recommended"],
      ["corporate", "partnerships@desertsun-hardware.example", "corporate", "recommended"],
    ]);
  });

  it("offers another named person on an alternate mail domain (T04)", async () => {
    const { routes } = await run("t04-alternate-domain");
    expect(routes.candidates).toEqual([
      expect.objectContaining({ routeType: "alternative_named", value: "j.ortiz@ocotillo-mail.example", recipientName: "Jorge Ortiz", recipientRole: "Sales" }),
    ]);
  });

  it("offers a contact form on the business's own page, with the page as its source (T08)", async () => {
    const { routes } = await run("t08-snippet-only");
    expect(routes.candidates.map(brief)).toEqual(["general hello@sonoran-signs.example recommended", "form https://sonoran-signs.example/contact recommended"]);
    expect(routes.candidates[1].sources).toEqual([
      expect.objectContaining({ url: "https://sonoran-signs.example/contact", party: "first", proves: ["purpose"], accessedAt: FAKE_WEB_NOW }),
    ]);
    // owner@ was only in a snippet: no page showed it, so it isn't offered.
    expect(routes.candidates.some((candidate) => candidate.value.startsWith("owner@"))).toBe(false);
    expect(routes.unconfirmed).toBe(1);
  });

  it("finds a phone on the business's contact page when named research found nothing (T11)", async () => {
    const { nextBest, calls, routes } = await run("t11-access-limited");
    expect(calls).toContain('"Bluebonnet Law Group" Phoenix AZ phone');
    expect(calls).toContain("https://bluebonnet-law.example/contact");
    expect(nextBest.reasonForStop).toBe("all_queries_done");
    expect(routes.candidates.map(brief)).toEqual(["phone (602) 555-0142 recommended"]);
    expect(routes.candidates[0].sources[0]).toMatchObject({ url: "https://bluebonnet-law.example/contact", party: "first" });
  });

  it("establishes nothing when nothing is found (T12)", async () => {
    const { nextBest, routes } = await run("t12-limits-and-failures");
    expect(nextBest).toMatchObject({ ran: true, reasonForStop: "all_queries_done" });
    expect(routes.candidates).toEqual([]);
    expect(routes.unconfirmed).toBe(1);
  });

  it("keeps the person's conflicting address as a lead, apart from the branch route (T13)", async () => {
    const { routes } = await run("t13-conflicting-role");
    expect(routes.candidates.map(brief)).toEqual([
      "branch sedona@redrock-realty.example recommended",
      "intended_named ellen.park@redrock-realty.example lead",
    ]);
    expect(routes.candidates[1].label).toBe("conflicting_unresolved");
  });

  it("never changes what named research found about the person", async () => {
    for (const name of ["t05-alternate-manager", "t11-access-limited", "t13-conflicting-role"]) {
      const { named } = await run(name);
      const copy = structuredClone(named);
      const web = createFakeWeb(loadWebWorld(name));
      await findNextBestOption(loadWebWorld(name).business, named, depsFor(web));
      expect(named).toEqual(copy);
    }
  });

  it("gives the same calls and routes for the same input", async () => {
    const first = await run("t11-access-limited");
    const second = await run("t11-access-limited");
    expect(second.calls).toEqual(first.calls);
    expect(second.routes).toEqual(first.routes);
    expect(second.nextBest).toEqual(first.nextBest);
  });
});

describe("rankRoutes", () => {
  it("puts the accepted target first, then routes by label, then by the fallback order (T14)", async () => {
    const world = loadWebWorld("t14-reporting");
    const web = createFakeWeb(world);
    const named = await researchBusiness(world.business, depsFor(web));
    const { candidates } = rankRoutes(world.business, named.addresses, named.channels, named.targetEmail, FAKE_WEB_NOW);
    expect(candidates.map(brief)).toEqual(["intended_named leah.chen@tumbleweed-tutoring.example target", "general info@tumbleweed-tutoring.example recommended"]);
  });

  it("never offers an unrelated mailbox (T10)", async () => {
    const { routes } = await run("t10-unrelated-mailbox");
    expect(routes.candidates.map(brief)).toEqual(["general info@ironwood-eng.example recommended"]);
  });
});
