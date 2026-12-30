import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createFakeWeb, FAKE_WEB_NOW, loadWebWorld, withoutLinks, type FakeWeb, type WebWorld } from "../__fixtures__/fake-web";
import { costOf, pricesFor } from "./cost";
import { DISCOVERY_PROMPT_VERSION } from "./instructions";
import { DISCOVERY_LIMITS } from "./limits";
import { NAMED_RESEARCH_BUDGET, pageKey, RESEARCH_TEXT, researchBusiness, type ResearchDeps } from "./research";
import { RESEARCH_STAGES, searchTraceEntrySchema } from "./schema";
import type { WebSearchCall } from "./types";

/** The research loop on the fake web (TR-63). */

const T01 = loadWebWorld("t01-official-email");
/** T01 where the contact page turns up only in a search. */
const T01_SEARCHED = withoutLinks(T01);
const T02 = loadWebWorld("t02-general-inbox");
const T04 = loadWebWorld("t04-alternate-domain");
const T07 = loadWebWorld("t07-historical-listings");
const T11 = loadWebWorld("t11-access-limited");
const T12 = loadWebWorld("t12-limits-and-failures");
const T13 = loadWebWorld("t13-conflicting-role");
const T14 = loadWebWorld("t14-reporting");

const MODEL = "gpt-5.4-mini";

/** The dependencies for `world`'s fake web: a fixed clock, no real waiting. */
function depsFor(web: FakeWeb, extra: Partial<ResearchDeps> = {}): ResearchDeps {
  return { webSearch: web.webSearch, fetchPage: web.fetchPage, now: () => FAKE_WEB_NOW, model: MODEL, wait: async () => {}, ...extra };
}

async function research(world: WebWorld, extra: Partial<ResearchDeps> = {}) {
  const web = createFakeWeb(world);
  const result = await researchBusiness(world.business, depsFor(web, extra));
  return { web, result };
}

/** The queries sent, in order. */
const queriesSent = (web: FakeWeb) => web.calls.flatMap((call) => (call.kind === "search" ? [call.request.query] : []));
/** The pages read, in order. */
const pagesFetched = (web: FakeWeb) => web.calls.flatMap((call) => (call.kind === "page" ? [call.url] : []));

const T01_BASE = [
  "site:saguaro-metal.example contact",
  "site:saguaro-metal.example team",
  'site:saguaro-metal.example "Dana Ruiz"',
  '"@saguaro-metal.example" email',
];

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("researchBusiness: stop rules", () => {
  it("stops right after the person's address is accepted (T01): no further search", async () => {
    const { web, result } = await research(T01_SEARCHED);
    expect(result).toMatchObject({
      targetStatus: "accepted",
      reasonForStop: "target_accepted",
      limitsHit: [],
      targetEmail: "dana@saguaro-metal.example",
      conflict: false,
      searchesUsed: 4,
      pagesRead: 2,
    });
    expect(web.calls.map((call) => (call.kind === "search" ? call.request.query : call.url))).toEqual([
      "https://saguaro-metal.example",
      ...T01_BASE,
      "https://saguaro-metal.example/contact",
    ]);
    expect(queriesSent(web)).not.toContain('"Saguaro Metal Works" email');
    const dana = result.addresses.find((address) => address.email === "dana@saguaro-metal.example");
    expect(dana).toMatchObject({ verdict: "accepted", mailboxKind: "named_person", label: "officially_published" });
    expect(dana?.sources).toEqual([
      expect.objectContaining({ url: "https://saguaro-metal.example/contact", stage: "email_trail", title: "Contact", publishedDate: "unknown", accessedAt: FAKE_WEB_NOW }),
    ]);
  });

  it("reads the contact page the homepage links to first: the person's address there needs no search (T01)", async () => {
    const { web, result } = await research(T01);
    expect(result).toMatchObject({ targetStatus: "accepted", reasonForStop: "target_accepted", targetEmail: "dana@saguaro-metal.example", searchesUsed: 0, pagesRead: 2, costUsd: 0 });
    expect(web.calls.map((call) => (call.kind === "page" ? call.url : "search"))).toEqual(["https://saguaro-metal.example", "https://saguaro-metal.example/contact"]);
  });

  it("keeps a general inbox and carries on: the inbox never becomes the target (T02)", async () => {
    const { web, result } = await research(T02);
    expect(result).toMatchObject({ targetStatus: "not_established", reasonForStop: "all_steps_done", limitsHit: [], targetEmail: null, searchesUsed: 10 });
    expect(result.addresses).toEqual([
      expect.objectContaining({ email: "info@cholla-freight.example", verdict: "accepted", mailboxKind: "general", label: "officially_published" }),
    ]);
    // Every step ran after the inbox was found: the historical query was sent.
    expect(queriesSent(web).at(-1)).toBe('"Marcus Webb" "Cholla Freight Logistics"');
  });

  it("finishes the search that found the person, so both sources are kept, then stops (T14)", async () => {
    const { web, result } = await research(T14);
    expect(result).toMatchObject({ targetStatus: "accepted", targetEmail: "leah.chen@tumbleweed-tutoring.example", searchesUsed: 4 });
    const leah = result.addresses.find((address) => address.email === "leah.chen@tumbleweed-tutoring.example");
    expect(leah?.sources.map((source) => [source.url, source.check.party])).toEqual([
      ["https://tumbleweed-tutoring.example/staff", "first"],
      ["https://gilbert-chamber.example/members/tumbleweed-tutoring", "third"],
    ]);
    expect(result.addresses.map((address) => address.email)).toContain("info@tumbleweed-tutoring.example");
    expect(pagesFetched(web)).toContain("https://gilbert-chamber.example/members/tumbleweed-tutoring");
  });

  it("never accepts a conflict: the person's address with another role stays unresolved, research goes on (T13)", async () => {
    const { result } = await research(T13);
    expect(result).toMatchObject({ targetStatus: "not_established", reasonForStop: "all_steps_done", targetEmail: null, conflict: true });
    expect(result.addresses.find((address) => address.email === "ellen.park@redrock-realty.example")).toMatchObject({ label: "conflicting_unresolved" });
    expect(result.addresses.find((address) => address.email === "sedona@redrock-realty.example")).toMatchObject({ verdict: "accepted", mailboxKind: "general" });
    expect(result.addresses.every((address) => address.label !== "officially_published" || address.mailboxKind !== "named_person")).toBe(true);
  });

  it("never accepts copied listings and an archive: the address is a lead, not established (T07)", async () => {
    const { result } = await research(T07);
    expect(result).toMatchObject({ targetStatus: "not_established", targetEmail: null });
    expect(result.addresses).toEqual([
      expect.objectContaining({ email: "nora@coppercanyon-catering.example", label: "published_not_fully_corroborated" }),
    ]);
    expect(result.addresses[0].sources).toHaveLength(3);
  });

  it("treats a blocked page as an access limit and carries on (T11)", async () => {
    const { web, result } = await research(T11);
    // Other pages of the site were read and every step ran, so the search is complete; the blocked pages are recorded.
    expect(result).toMatchObject({ targetStatus: "not_established", reasonForStop: "all_steps_done", limitsHit: [], ownSiteUnread: false });
    expect(result.accessLimits).toEqual([
      { url: "https://bluebonnet-law.example/staff", stage: "email_trail", code: "login_or_paywall", keyPage: true },
      { url: "https://bluebonnet-law.example/attorneys/grace-okafor", stage: "email_trail", code: "robots", keyPage: true },
    ]);
    expect(queriesSent(web).at(-1)).toBe('"Grace Okafor" "Bluebonnet Law Group"');
    expect(result.trace.filter((entry) => entry.outcome === "access_limited").map((entry) => entry.accessLimit)).toEqual(["login_or_paywall", "robots"]);
  });
});

describe("researchBusiness: limits", () => {
  it("never sends the query past the search cap: 3 searches, the 4th never sent, unresolved at the limit", async () => {
    const { web, result } = await research(T01_SEARCHED, { limits: { searches: 3 } });
    expect(queriesSent(web)).toEqual(T01_BASE.slice(0, 3));
    expect(result).toMatchObject({ targetStatus: "unresolved_at_limit", reasonForStop: "search_limit", limitsHit: ["searches"], searchesUsed: 3 });
  });

  it("counts a failed query, and its retry, as searches (T12)", async () => {
    const { result } = await research(T12);
    const failed = result.trace.filter((entry) => entry.outcome === "failed");
    expect(failed.map((entry) => [entry.query, entry.retries, entry.searchesSoFar])).toEqual([
      ['"@juniper-supply.example" email', 1, 5],
      ['"Juniper Industrial Supply" email', 1, 7],
      ['"Kevin Walsh" "juniper-supply.example"', 1, 9],
    ]);
    expect(result.searchesUsed).toBe(13);
    expect(result.costUsd).toBeCloseTo(costOf({ ...result.usage, searches: 13 }, pricesFor(MODEL)), 12);
  });

  it("allows no retry that would pass the search cap", async () => {
    // 3 website searches, then the failed domain search and its retry, leave 1: the garbled reply isn't retried.
    const { web, result } = await research(T12, { limits: { searches: 6 } });
    expect(result.searchesUsed).toBe(6);
    expect(result.trace.find((entry) => entry.query === '"Juniper Industrial Supply" email')).toMatchObject({ outcome: "failed", retries: 0 });
    expect(queriesSent(web).filter((query) => query === '"Juniper Industrial Supply" email')).toHaveLength(1);
    expect(result).toMatchObject({ reasonForStop: "search_limit", targetStatus: "unresolved_at_limit" });
  });

  it("stops at the page cap with the page limit", async () => {
    // T13: the homepage and the Sedona office page use the 2 pages; the team page would be a third.
    const { web, result } = await research(T13, { limits: { pages: 2 } });
    expect(pagesFetched(web)).toEqual(["https://redrock-realty.example", "https://redrock-realty.example/offices/sedona"]);
    expect(result).toMatchObject({ targetStatus: "unresolved_at_limit", reasonForStop: "page_limit", limitsHit: ["pages"], pagesRead: 2 });
  });

  it("reads at most 3 new pages per search and says so in the search's trace entry (T12)", async () => {
    const { web, result } = await research(T12);
    expect(pagesFetched(web)).not.toContain("https://juniper-supply.example/news");
    expect(pagesFetched(web)).not.toContain("https://juniper-supply.example/full-archive");
    const historical = result.trace.find((entry) => entry.query === '"Kevin Walsh" "Juniper Industrial Supply"');
    expect(historical?.reason).toBe(RESEARCH_TEXT.overStepLimit(2, 3));
    expect(result).toMatchObject({ targetStatus: "access_limited", reasonForStop: "all_steps_done" });
  });

  it("stops at the cost cap with the cost limit, before a search that could pass it", async () => {
    // One empty search costs $0.01; a second could take the total to $0.02, over $0.015.
    const { web, result } = await research(T01_SEARCHED, { limits: { costUsd: 0.015 } });
    expect(queriesSent(web)).toEqual([T01_BASE[0]]);
    expect(result).toMatchObject({ targetStatus: "unresolved_at_limit", reasonForStop: "cost_limit", limitsHit: ["cost"], searchesUsed: 1 });
    expect(result.costUsd).toBe(0.01);
  });

  it("sends nothing with no budget left: not searched", async () => {
    const { web, result } = await research(T01_SEARCHED, { limits: { costUsd: 0 } });
    expect(queriesSent(web)).toEqual([]);
    expect(result).toMatchObject({ targetStatus: "not_searched", reasonForStop: "cost_limit", limitsHit: ["cost"], searchesUsed: 0, costUsd: 0 });
  });

  it("works out the cost of the business from its tokens and searches (T01)", async () => {
    const { result } = await research(T01_SEARCHED);
    expect(result.usage).toEqual({ inputTokens: 7151, cachedInputTokens: 2432, outputTokens: 149 });
    expect(result.costUsd).toBeCloseTo(0.04 + (4719 * 0.75 + 2432 * 0.075 + 149 * 4.5) / 1_000_000, 12);
  });

  it("returns what was found so far on the time limit, and makes no call after it", async () => {
    vi.useFakeTimers();
    const web = createFakeWeb(T01_SEARCHED);
    const hang = "site:saguaro-metal.example team";
    const webSearch: WebSearchCall = (request) => (request.query === hang ? new Promise(() => {}) : web.webSearch(request));
    const pending = researchBusiness(T01.business, depsFor(web, { webSearch, limits: { timeMs: 5_000 } }));
    await vi.advanceTimersByTimeAsync(5_000);
    const result = await pending;
    // The search cut off by the limit was sent, so it is counted and traced as a failed search (TR-68).
    expect(result).toMatchObject({ targetStatus: "unresolved_at_limit", reasonForStop: "time_limit", limitsHit: ["time"], searchesUsed: 2 });
    expect(result.trace.map((entry) => entry.query ?? entry.url)).toEqual(["https://saguaro-metal.example", T01_BASE[0], hang]);
    expect(result.trace.at(-1)).toMatchObject({ outcome: "failed", retries: 0, searchesSoFar: 2 });
    const callsAtLimit = web.calls.length;
    const traceAtLimit = structuredClone(result.trace);
    // The hanging call's own 20 s limit ends it later: nothing else is sent, and the result doesn't change.
    await vi.advanceTimersByTimeAsync(60_000);
    expect(web.calls).toHaveLength(callsAtLimit);
    expect(result.trace).toEqual(traceAtLimit);
  });

  it("can only lower a limit, never raise one", async () => {
    const { result } = await research(T02, { limits: { searches: 1_000, costUsd: 1_000 } });
    expect(result.searchesUsed).toBeLessThanOrEqual(NAMED_RESEARCH_BUDGET.searches);
    expect(NAMED_RESEARCH_BUDGET).toMatchObject({
      searches: DISCOVERY_LIMITS.research.namedSearches,
      pages: DISCOVERY_LIMITS.research.namedPages,
      pagesPerStep: DISCOVERY_LIMITS.research.pagesPerStep,
      timeMs: DISCOVERY_LIMITS.time.businessTimeoutMs,
      costUsd: DISCOVERY_LIMITS.cost.businessCapUsd,
    });
  });
});

describe("researchBusiness: pages", () => {
  it("counts the same page reported twice once, and reads it once (T04)", async () => {
    const { web, result } = await research(T04);
    expect(pagesFetched(web).filter((url) => url === "https://ocotillo-ag.example/team")).toHaveLength(1);
    expect(result.trace.filter((entry) => entry.url === "https://ocotillo-ag.example/team")).toHaveLength(1);
    expect(result.pagesRead).toBe(2);
  });

  it("follows a mail domain shown on the business's own site, and never guesses the person's address (T04)", async () => {
    const { web, result } = await research(T04);
    expect(result.knownDomains).toEqual([{ domain: "ocotillo-mail.example", relation: "alternate" }]);
    expect(queriesSent(web)).toContain('"@ocotillo-mail.example" email');
    expect(result).toMatchObject({ targetStatus: "not_established", reasonForStop: "all_steps_done", searchesUsed: 11, targetEmail: null });
    expect(result.addresses).toEqual([
      expect.objectContaining({ email: "j.ortiz@ocotillo-mail.example", verdict: "accepted", mailboxKind: "other_named_person" }),
    ]);
    expect(JSON.stringify(result)).not.toContain("priya.shah@");
  });

  it("reads the homepage first, and waits before a repeat request to the same site", async () => {
    const wait = vi.fn(async () => {});
    const { web } = await research(T01_SEARCHED, { wait });
    expect(web.calls[0]).toEqual({ kind: "page", url: "https://saguaro-metal.example" });
    expect(wait.mock.calls).toEqual([[DISCOVERY_LIMITS.fetching.sameDomainDelayMs]]);
  });

  it("skips a page past the requests allowed to one site, and says so", async () => {
    const { web, result } = await research(T01_SEARCHED, { limits: { ownSiteRequests: 1 } });
    expect(pagesFetched(web)).toEqual(["https://saguaro-metal.example"]);
    expect(result.trace.find((entry) => entry.query === T01_BASE[3])?.reason).toBe(RESEARCH_TEXT.overSiteLimit(1, 1));
    expect(result.targetStatus).not.toBe("accepted");
  });

  it("gives each page a key without case in the host or the path, a fragment or a trailing slash", () => {
    expect(pageKey("https://Saguaro-Metal.example/contact/#top")).toBe("https://saguaro-metal.example/contact");
    // The same page written two ways on a real site (TR-68 real-web check); the query keeps its case.
    expect(pageKey("https://saguaro-metal.example/About-Us/Contact")).toBe(pageKey("https://saguaro-metal.example/about-us/contact"));
    expect(pageKey("https://saguaro-metal.example/a?ID=Ab")).toBe("https://saguaro-metal.example/a?ID=Ab");
    expect(pageKey("https://saguaro-metal.example/")).toBe("https://saguaro-metal.example");
    expect(pageKey("https://saguaro-metal.example/a?b=1")).toBe("https://saguaro-metal.example/a?b=1");
    expect(pageKey("https://localhost/contact")).toBeNull();
    expect(pageKey("saguaro-metal.example/contact")).toBeNull();
  });
});

describe("researchBusiness: trace, progress and determinism", () => {
  it("traces every exact query in order, and every page, each valid", async () => {
    const { web, result } = await research(T02);
    expect(result.trace.filter((entry) => entry.query !== null).map((entry) => entry.query)).toEqual(queriesSent(web));
    expect(result.trace.filter((entry) => entry.url !== null).map((entry) => entry.url)).toEqual(pagesFetched(web));
    for (const entry of result.trace) {
      expect(searchTraceEntrySchema.safeParse(entry).success).toBe(true);
      expect(entry).toMatchObject({ model: MODEL, promptVersion: DISCOVERY_PROMPT_VERSION });
    }
    expect(result).toMatchObject({ model: MODEL, promptVersion: DISCOVERY_PROMPT_VERSION });
  });

  it("calls onProgress once per step started", async () => {
    const all = vi.fn();
    await research(T02, { onProgress: all });
    expect(all.mock.calls.map(([progress]) => progress)).toEqual(RESEARCH_STAGES.map((stage, index) => ({ stage, stepNumber: index + 1, of: 6 })));
    const stopped = vi.fn();
    await research(T01_SEARCHED, { onProgress: stopped });
    expect(stopped.mock.calls.map(([progress]) => progress.stage)).toEqual(["website", "email_trail"]);
  });

  it("gives equal output on two runs", async () => {
    for (const world of [T01, T04, T12, T13]) {
      const first = await research(world);
      const second = await research(world);
      expect(second.result).toEqual(first.result);
    }
  });

  it("never logs, never reads process.env, and refuses input outside the schema without naming a value", async () => {
    const spies = (["log", "info", "warn", "error", "debug"] as const).map((name) => vi.spyOn(console, name).mockImplementation(() => {}));
    await research(T12);
    for (const spy of spies) expect(spy).not.toHaveBeenCalled();
    const source = readFileSync(new URL("./research.ts", import.meta.url), "utf8");
    expect(source).not.toMatch(/process\.env|console\./);
    const web = createFakeWeb(T01);
    await expect(researchBusiness({ ...T01.business, website: "http://Saguaro-Metal.example/x" }, depsFor(web))).rejects.toThrow(RESEARCH_TEXT.badInput);
    expect(web.calls).toEqual([]);
  });
});

describe("researchBusiness: forms, phones and contact links (TR-64)", () => {
  it("keeps the contact form on the business's own page, with where it was read (T08)", async () => {
    const { result } = await research(loadWebWorld("t08-snippet-only"));
    expect(result.channels).toEqual([
      expect.objectContaining({ kind: "form", value: "https://sonoran-signs.example/contact", url: "https://sonoran-signs.example/contact", accessedAt: FAKE_WEB_NOW }),
    ]);
  });

  it("keeps nothing when no page showed a form or phone (T02)", async () => {
    const { result } = await research(T02);
    expect(result.channels).toEqual([]);
  });

  it("lists only unread contact links on the business's own site", async () => {
    for (const world of [T01, T02, T11, T13]) {
      const { web, result } = await research(world);
      const read = new Set(pagesFetched(web).map(pageKey));
      const domain = new URL(world.business.website ?? "https://none.example").hostname;
      for (const link of result.contactLinks) {
        expect(read.has(pageKey(link))).toBe(false);
        expect(new URL(link).hostname.endsWith(domain)).toBe(true);
      }
    }
  });
});
