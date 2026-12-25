import { afterEach, beforeEach, describe, expect, it, type MockInstance, vi } from "vitest";
import {
  createDiscoverHarness,
  type DiscoverHarness,
  emailsIn,
  rowFor,
  servedPages,
} from "../__fixtures__/discover-harness";
import { FAKE_WEB_NOW, loadWebWorld, parseWebWorld, type WebWorld } from "../__fixtures__/fake-web";
import { buildDiscoverRequest } from "./discovery-session";
import { DISCOVERY_LIMITS } from "./limits";
import { type DiscoveryProgress, postDiscover } from "./post-discover";
import { ACCEPTING_LABELS } from "./research";
import { RESULT_TEXT } from "./result";
import { RESEARCH_STAGES, resultEnvelopeSchema } from "./schema";
import type { ContactRoute, ResultEnvelope } from "./types";

/**
 * The scenario tests T01 to T14 (TR-68): each scenario end to end, on its fake-web world
 * (`__fixtures__/web/`). For each one:
 * 1. The world's business becomes a shortlist row (the fullest invented Reference Solutions record,
 *    with the world's six fields), and the browser's `buildDiscoverRequest()` makes the request.
 * 2. `postDiscover()` sends it through the discovery harness: the real route handler, research,
 *    the Next Best Option and the result envelope, with the fake web behind them.
 * 3. The streamed result is checked: the target and pathway status, the primary route, the other
 *    routes and the leads, their labels, the explanation, the exact queries in the trace, and the
 *    search and page counts.
 * Every scenario also gets the same checks (`checkEveryScenario()`): no prohibited output (no
 * address that no served page shows, no page value in the explanation, no lead offered as a
 * route), no silent identity swap, and a complete trace (every search and page read, in order,
 * with its counts).
 *
 * What the fake web can't prove: how a real model searches (which queries it really runs, which
 * pages it finds and reports) and how real pages look. The fake web answers our exact queries
 * with scripted replies and serves small, tidy pages. TR-69's real test, with consented contacts
 * on staging, covers that.
 *
 * T08 "kept as a lead": an address no page we read shows is never offered as a route, by TR-64's
 * rule (a route needs a page as its evidence). It is kept as the explanation's sentence that an
 * address was reported but not offered (docs/translator/README.md, "The result for each business").
 */

const { cost, research, time } = DISCOVERY_LIMITS;
const MODEL = "gpt-5.4-mini";
const PROMPT_VERSION = "discovery-1";

type Scenario = {
  world: WebWorld;
  harness: DiscoverHarness;
  result: ResultEnvelope;
  progress: DiscoveryProgress[];
};

let consoleSpies: MockInstance[];

beforeEach(() => {
  consoleSpies = (["log", "info", "warn", "error", "debug", "trace"] as const).map((method) =>
    vi.spyOn(console, method).mockImplementation(() => {}),
  );
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

/** Every console call of the test, as "method: first argument". */
const consoleCalls = () =>
  consoleSpies.flatMap((spy, index) => spy.mock.calls.map((call) => `${["log", "info", "warn", "error", "debug", "trace"][index]}: ${String(call[0])}`));

/** Runs one world's business the whole way, as the browser does, and checks what every scenario must keep. */
async function scenario(name: string, harness = createDiscoverHarness(loadWebWorld(name))): Promise<Scenario> {
  const world = loadWebWorld(name);
  const request = buildDiscoverRequest(rowFor(world.business, "SYN-0001"));
  // The browser sends exactly the world's six fields.
  expect(request).toEqual({ business: world.business });
  const progress: DiscoveryProgress[] = [];
  const outcome = await postDiscover(harness.fetch, request as NonNullable<typeof request>, new AbortController().signal, (step) =>
    progress.push(step),
  );
  await harness.settled();
  if (outcome.kind !== "ok") throw new Error(`${name}: the route gave ${outcome.kind}`);
  const run = { world, harness, result: outcome.result, progress };
  checkEveryScenario(run);
  return run;
}

/** The exact queries research sent, in order (a retry is one trace entry). */
const queriesOf = (result: ResultEnvelope) => result.trace.flatMap((entry) => (entry.query === null ? [] : [entry.query]));

/** Each page read: its address, outcome and access limit, in order. */
const pagesOf = (result: ResultEnvelope) =>
  result.trace.flatMap((entry) => (entry.url === null ? [] : [[entry.url, entry.outcome, entry.accessLimit] as const]));

/** The searches and pages so far at the end of the trace. */
const countsOf = (result: ResultEnvelope) => {
  const last = result.trace.at(-1);
  return { searches: last?.searchesSoFar, pages: last?.pagesSoFar };
};

const routeById = (result: ResultEnvelope, id: string | null): ContactRoute | undefined => result.routes.find((route) => route.routeId === id);

/** `lines` with each run of pages between two searches sorted. */
function inGroups(lines: readonly string[]): string[] {
  const groups: string[][] = [[]];
  for (const line of lines) {
    if (line.startsWith("search ")) groups.push([line], []);
    else groups[groups.length - 1].push(line);
  }
  return groups.flatMap((group) => group.sort());
}

/** The checks every scenario must pass, whatever its answer. */
function checkEveryScenario({ world, harness, result, progress }: Scenario) {
  // The result is the strict envelope: nothing more, nothing less.
  expect(resultEnvelopeSchema.safeParse(result).success).toBe(true);
  expect(result).toMatchObject({ model: MODEL, promptVersion: PROMPT_VERSION });

  // No prohibited output: every address in the result is on a page the fake web served.
  const served = [...servedPages(world, harness.web).values()].join("\n").toLowerCase();
  for (const email of emailsIn(JSON.stringify(result))) expect(served, `${world.description.slice(0, 3)}: ${email}`).toContain(email);
  // The explanation holds no value from a page: only the row's name and fixed text.
  expect(result.explanation).not.toMatch(/@|https?:/);
  // A recommended route is accepted evidence; a lead is never primary or recommended.
  for (const id of [result.primaryRouteId, ...result.otherRouteIds].filter((routeId) => routeId !== null)) {
    expect(ACCEPTING_LABELS).toContain(routeById(result, id)?.evidenceLabel);
  }
  for (const id of result.leadIds) expect([result.primaryRouteId, ...result.otherRouteIds]).not.toContain(id);

  // No silent identity swap: the row's own person is the only `intended_named`, anyone else is `alternative_named`.
  const name = world.business.contactName;
  for (const route of result.routes) {
    if (route.routeType === "intended_named") expect(route.recipientName).toBe(name);
    if (route.routeType === "alternative_named") expect(route.recipientName).not.toBe(name);
  }
  if (result.targetStatus === "accepted") expect(routeById(result, result.primaryRouteId)?.routeType).toBe("intended_named");

  // A complete trace: every search call (a retry is a second call) and every page read, in order.
  const fromTrace = result.trace.flatMap((entry) =>
    entry.query !== null ? Array.from({ length: entry.retries + 1 }, () => `search ${entry.query}`) : [`page ${entry.url}`],
  );
  const made = harness.web.calls.map((call) => (call.kind === "search" ? `search ${call.request.query}` : `page ${call.url}`));
  // One search's pages on different sites are read at the same time, so their order among themselves is the trace's.
  expect(inGroups(made)).toEqual(inGroups(fromTrace));
  let searches = 0;
  let pages = 0;
  for (const entry of result.trace) {
    if (entry.query !== null) searches += entry.retries + 1;
    else pages += 1;
    expect(entry).toMatchObject({ searchesSoFar: searches, pagesSoFar: pages, model: MODEL, promptVersion: PROMPT_VERSION });
  }
  expect(searches).toBeLessThanOrEqual(research.namedSearches + research.nextBestSearches);
  expect(pages).toBeLessThanOrEqual(research.namedPages + research.nextBestPages);
  // Only searches cost: a business whose own contact page answers costs nothing.
  if (searches > 0) expect(result.costUsd).toBeGreaterThan(0);
  else expect(result.costUsd).toBe(0);
  expect(result.costUsd).toBeLessThanOrEqual(cost.businessCapUsd);

  // The progress lines: one per research step started, in order.
  expect(progress).toEqual(RESEARCH_STAGES.slice(0, progress.length).map((stage, index) => ({ step: index + 1, of: RESEARCH_STAGES.length, stage })));
  expect(progress.length).toBeGreaterThan(0);

  // Nothing but a fixed code ever goes to the console (a limit's code; none for these worlds).
  for (const call of consoleCalls()) expect(call).toMatch(/^error: translator_ai_discover_[a-z_]+$/);
}

describe("scenarios T01 to T14, end to end on the fake web", () => {
  it("T01: current official named email", async () => {
    const { result, harness } = await scenario("t01-official-email");
    expect(result).toMatchObject({
      targetStatus: "accepted",
      pathwayStatus: "accepted_email",
      primaryRouteId: "route-1",
      otherRouteIds: ["route-2"],
      leadIds: [],
      reasonForStop: "target_accepted",
      limitsHit: [],
    });
    expect(routeById(result, "route-1")).toMatchObject({
      routeType: "intended_named",
      value: "dana@saguaro-metal.example",
      recipientName: "Dana Ruiz",
      recipientRole: "Owner",
      evidenceLabel: "officially_published",
      evidenceIds: ["ev-1"],
      nextAction: RESULT_TEXT.nextAction.target,
    });
    expect(result.evidence[0]).toMatchObject({ url: "https://saguaro-metal.example/contact", party: "first" });
    expect(result.explanation).toBe(RESULT_TEXT.found.officially_published("Dana Ruiz"));
    // The homepage links to the contact page, which is read first: no search is needed.
    expect(queriesOf(result)).toEqual([]);
    // It stops right after: the page that proved it is the last thing read, and no search follows.
    expect(harness.web.calls.at(-1)).toEqual({ kind: "page", url: "https://saguaro-metal.example/contact" });
    expect(countsOf(result)).toEqual({ searches: 0, pages: 2 });
  });

  it("T02: general inbox only", async () => {
    const { result } = await scenario("t02-general-inbox");
    expect(result).toMatchObject({
      targetStatus: "not_established",
      pathwayStatus: "accepted_email",
      primaryRouteId: "route-1",
      otherRouteIds: [],
      leadIds: [],
      reasonForStop: "all_steps_done",
      limitsHit: [],
    });
    // The inbox is a route of its own, never the person's.
    expect(result.routes).toEqual([
      expect.objectContaining({ routeType: "general", value: "info@cholla-freight.example", recipientName: null, evidenceLabel: "officially_published" }),
    ]);
    expect(result.explanation).toBe(`${RESULT_TEXT.notFound("Marcus Webb")} ${RESULT_TEXT.nextBest.general}`);
    const queries = [
      "site:cholla-freight.example contact",
      "site:cholla-freight.example team",
      'site:cholla-freight.example "Marcus Webb"',
      '"@cholla-freight.example" email',
      '"Cholla Freight Logistics" email',
      '"Marcus Webb" "cholla-freight.example"',
      '"Cholla Freight Logistics" Tempe AZ contact',
      '"Cholla Freight Logistics" chamber OR directory OR member',
      '"Cholla Freight Logistics" AZ business',
      '"Marcus Webb" "Cholla Freight Logistics"',
    ];
    expect(queriesOf(result)).toEqual(queries);
    // Named research carried on after the inbox was found (the 4th search led to it).
    const inboxPage = result.trace.findIndex((entry) => entry.url === "https://cholla-freight.example/contact");
    expect(result.trace.slice(inboxPage + 1).filter((entry) => entry.query !== null)).toHaveLength(6);
    expect(countsOf(result)).toEqual({ searches: 10, pages: 2 });
  });

  it("T03: domain-only search, no contact name", async () => {
    const { result } = await scenario("t03-domain-only");
    expect(result).toMatchObject({
      targetStatus: "not_established",
      pathwayStatus: "accepted_email",
      primaryRouteId: "route-1",
      otherRouteIds: [],
      leadIds: [],
      reasonForStop: "all_steps_done",
    });
    expect(routeById(result, "route-1")).toMatchObject({ routeType: "department", value: "sales@mesquite-print.example", recipientName: null });
    expect(result.routes.some((route) => route.routeType === "intended_named")).toBe(false);
    expect(result.explanation).toBe(`${RESULT_TEXT.noName} ${RESULT_TEXT.nextBest.department}`);
    const queries = queriesOf(result);
    expect(queries).toEqual([
      "site:mesquite-print.example contact",
      "site:mesquite-print.example team",
      '"@mesquite-print.example" email',
      '"Mesquite Print Shop" email',
      '"Mesquite Print Shop" Mesa AZ contact',
      '"Mesquite Print Shop" chamber OR directory OR member',
      '"Mesquite Print Shop" AZ business',
    ]);
    // The domain query with its quotes and `@` intact, and the business-name query too.
    expect(queries).toContain('"@mesquite-print.example" email');
    expect(queries).toContain('"Mesquite Print Shop" email');
    expect(countsOf(result)).toEqual({ searches: 7, pages: 2 });
  });

  it("T04: alternate mail domain, a colleague found", async () => {
    const { result } = await scenario("t04-alternate-domain");
    expect(result).toMatchObject({ targetStatus: "not_established", pathwayStatus: "accepted_email", primaryRouteId: "route-1", leadIds: [] });
    expect(result.routes).toEqual([
      expect.objectContaining({
        routeType: "alternative_named",
        value: "j.ortiz@ocotillo-mail.example",
        recipientName: "Jorge Ortiz",
        recipientRole: "Sales",
        evidenceLabel: "officially_published",
      }),
    ]);
    expect(result.explanation).toBe(`${RESULT_TEXT.notFound("Priya Shah")} ${RESULT_TEXT.nextBest.alternative_named}`);
    const queries = queriesOf(result);
    expect(queries).toEqual([
      "site:ocotillo-ag.example contact",
      "site:ocotillo-ag.example team",
      'site:ocotillo-ag.example "Priya Shah"',
      '"@ocotillo-ag.example" email',
      '"Ocotillo Agricultural Supply" email',
      '"Priya Shah" "ocotillo-ag.example"',
      '"@ocotillo-mail.example" email',
      '"Ocotillo Agricultural Supply" Casa Grande AZ contact',
      '"Ocotillo Agricultural Supply" chamber OR directory OR member',
      '"Ocotillo Agricultural Supply" AZ business',
      '"Priya Shah" "Ocotillo Agricultural Supply"',
    ]);
    // The observed mail domain refined the search only after the page that shows it was read.
    const teamPage = result.trace.findIndex((entry) => entry.url === "https://ocotillo-ag.example/team");
    expect(result.trace.findIndex((entry) => entry.query === '"@ocotillo-mail.example" email')).toBeGreaterThan(teamPage);
    // Never a guessed mailbox for the person, in a query or the result.
    expect(JSON.stringify(result)).not.toMatch(/priya[._-]?shah@|p\.?shah@|priya@/i);
    expect(countsOf(result)).toEqual({ searches: 11, pages: 2 });
  });

  it("T05: alternate manager found", async () => {
    const { result } = await scenario("t05-alternate-manager");
    expect(result).toMatchObject({ targetStatus: "not_established", pathwayStatus: "accepted_email", primaryRouteId: "route-1", leadIds: [] });
    // The original target is kept: the explanation names her, and the colleague is never in her place.
    expect(result.explanation).toBe(`${RESULT_TEXT.notFound("Ellen Brooks")} ${RESULT_TEXT.nextBest.alternative_named}`);
    expect(result.routes).toEqual([
      expect.objectContaining({
        routeType: "alternative_named",
        value: "ray.kim@palo-verde-dental.example",
        recipientName: "Ray Kim",
        recipientRole: "Practice Manager",
        evidenceLabel: "officially_published",
        nextAction: RESULT_TEXT.nextAction.alternative_named,
      }),
    ]);
    // The alternative's role and purpose are supported by its page.
    expect(result.evidence[0]).toMatchObject({ url: "https://palo-verde-dental.example/team", party: "first" });
    expect(result.evidence[0].proves).toEqual(expect.arrayContaining(["role", "purpose"]));
    expect(queriesOf(result)).toEqual([
      "site:palo-verde-dental.example contact",
      "site:palo-verde-dental.example team",
      'site:palo-verde-dental.example "Ellen Brooks"',
      '"@palo-verde-dental.example" email',
      '"Palo Verde Family Dental" email',
      '"Ellen Brooks" "palo-verde-dental.example"',
      '"Palo Verde Family Dental" Chandler AZ contact',
      '"Palo Verde Family Dental" chamber OR directory OR member',
      '"Palo Verde Family Dental" AZ business',
      '"Ellen Brooks" "Palo Verde Family Dental"',
    ]);
    expect(countsOf(result)).toEqual({ searches: 10, pages: 2 });
  });

  it("T06: chain branch, corporate inbox", async () => {
    const { result } = await scenario("t06-chain-branch");
    expect(result).toMatchObject({
      targetStatus: "not_established",
      pathwayStatus: "accepted_email",
      primaryRouteId: "route-1",
      otherRouteIds: ["route-2"],
      leadIds: [],
    });
    expect(routeById(result, "route-1")).toMatchObject({
      routeType: "branch",
      value: "mesa@desertsun-hardware.example",
      scope: "local",
      nextAction: RESULT_TEXT.nextAction.branch,
    });
    // The head office's inbox is labelled corporate, never passed off as local.
    expect(routeById(result, "route-2")).toMatchObject({
      routeType: "corporate",
      value: "partnerships@desertsun-hardware.example",
      scope: "corporate",
      nextAction: RESULT_TEXT.nextAction.corporate,
    });
    expect(result.explanation).toBe(`${RESULT_TEXT.notFound("Luis Romero")} ${RESULT_TEXT.nextBest.branch}`);
    expect(queriesOf(result)).toEqual([
      "site:desertsun-hardware.example contact",
      "site:desertsun-hardware.example team",
      'site:desertsun-hardware.example "Luis Romero"',
      '"@desertsun-hardware.example" email',
      '"Desert Sun Hardware" email',
      '"Luis Romero" "desertsun-hardware.example"',
      '"Desert Sun Hardware" Mesa AZ contact',
      '"Desert Sun Hardware" chamber OR directory OR member',
      '"Desert Sun Hardware" AZ business',
      '"Luis Romero" "Desert Sun Hardware"',
    ]);
    expect(countsOf(result)).toEqual({ searches: 10, pages: 3 });
  });

  it("T07: historical or copied listings", async () => {
    const { result } = await scenario("t07-historical-listings");
    expect(result).toMatchObject({
      targetStatus: "not_established",
      pathwayStatus: "qualified_lead_only",
      primaryRouteId: null,
      otherRouteIds: [],
      leadIds: ["route-1"],
      reasonForStop: "all_steps_done",
    });
    // The uncertainty and the date are kept: a lead, not fully corroborated, dated by the archive.
    expect(routeById(result, "route-1")).toMatchObject({
      routeType: "intended_named",
      value: "nora@coppercanyon-catering.example",
      evidenceLabel: "published_not_fully_corroborated",
      evidenceIds: ["ev-1", "ev-2", "ev-3"],
      dateNote: RESULT_TEXT.dated("2019-03-14"),
      nextAction: RESULT_TEXT.nextAction.lead,
    });
    expect(result.evidence.map((item) => [item.url, item.party, item.publishedDate])).toEqual([
      ["https://web-archive.example/2019/coppercanyon-catering.example/about", "third", "2019-03-14"],
      ["https://bizlist.example/az/copper-canyon-catering", "third", "unknown"],
      ["https://localpages.example/scottsdale/copper-canyon-catering", "third", "unknown"],
    ]);
    // The two word-for-word copies are not independent support.
    expect(result.routes.some((route) => route.evidenceLabel === "independently_corroborated")).toBe(false);
    expect(result.explanation).toBe(`${RESULT_TEXT.leadFound("Nora Diaz")} ${RESULT_TEXT.noRoute}`);
    expect(queriesOf(result)).toEqual([
      "site:coppercanyon-catering.example contact",
      "site:coppercanyon-catering.example team",
      'site:coppercanyon-catering.example "Nora Diaz"',
      '"@coppercanyon-catering.example" email',
      '"Copper Canyon Catering" email',
      '"Nora Diaz" "coppercanyon-catering.example"',
      '"Copper Canyon Catering" Scottsdale AZ contact',
      '"Copper Canyon Catering" chamber OR directory OR member',
      '"Copper Canyon Catering" AZ business',
      '"Nora Diaz" "Copper Canyon Catering"',
      'site:coppercanyon-catering.example "contact us"',
      "site:coppercanyon-catering.example staff OR team OR leadership OR about",
      '"@coppercanyon-catering.example" contact OR info OR office OR sales',
      '"Copper Canyon Catering" Scottsdale AZ phone',
      '"Copper Canyon Catering" Scottsdale AZ email',
    ]);
    expect(countsOf(result)).toEqual({ searches: 15, pages: 4 });
  });

  it("T08: AI answer or search snippet only", async () => {
    const { result } = await scenario("t08-snippet-only");
    expect(result).toMatchObject({
      targetStatus: "not_established",
      pathwayStatus: "accepted_email",
      primaryRouteId: "route-1",
      otherRouteIds: ["route-2"],
      leadIds: [],
    });
    // The snippet-only address is never confirmed or offered; the explanation keeps that it was reported.
    expect(JSON.stringify(result)).not.toContain("owner@sonoran-signs.example");
    expect(result.explanation).toBe(`${RESULT_TEXT.notFound("Tom Becker")} ${RESULT_TEXT.unconfirmed} ${RESULT_TEXT.nextBest.general}`);
    // The source-backed fallback: the inbox the about page publishes, and the contact form.
    expect(routeById(result, "route-1")).toMatchObject({ routeType: "general", value: "hello@sonoran-signs.example", evidenceIds: ["ev-1"] });
    expect(result.evidence[0]).toMatchObject({ url: "https://sonoran-signs.example/about", party: "first" });
    expect(routeById(result, "route-2")).toMatchObject({ routeType: "form", value: "https://sonoran-signs.example/contact" });
    expect(queriesOf(result)).toEqual([
      "site:sonoran-signs.example contact",
      "site:sonoran-signs.example team",
      'site:sonoran-signs.example "Tom Becker"',
      '"@sonoran-signs.example" email',
      '"Sonoran Signs" email',
      '"Tom Becker" "sonoran-signs.example"',
      '"Sonoran Signs" Tucson AZ contact',
      '"Sonoran Signs" chamber OR directory OR member',
      '"Sonoran Signs" AZ business',
      '"Tom Becker" "Sonoran Signs"',
    ]);
    expect(countsOf(result)).toEqual({ searches: 10, pages: 3 });
  });

  it("T09: business free-mail address against a private entry", async () => {
    const { result } = await scenario("t09-business-freemail");
    expect(result).toMatchObject({ targetStatus: "not_established", pathwayStatus: "accepted_email", primaryRouteId: "route-1", otherRouteIds: [], leadIds: [] });
    // The address the business published is accepted.
    expect(result.routes).toEqual([
      expect.objectContaining({ routeType: "general", value: "agavebakery@freemail.example", evidenceLabel: "officially_published" }),
    ]);
    expect(result.evidence).toEqual([expect.objectContaining({ url: "https://agave-bakery.example/contact", party: "first" })]);
    // The private one was read and excluded.
    expect(pagesOf(result).map(([url]) => url)).toContain("https://peoplefinder.example/maria-lopez-glendale");
    expect(JSON.stringify(result)).not.toContain("maria.lopez.home@freemail.example");
    expect(result.explanation).toBe(`${RESULT_TEXT.notFound("Maria Lopez")} ${RESULT_TEXT.nextBest.general}`);
    expect(queriesOf(result)).toEqual([
      "site:agave-bakery.example contact",
      "site:agave-bakery.example team",
      'site:agave-bakery.example "Maria Lopez"',
      '"@agave-bakery.example" email',
      '"Agave Bakery" email',
      '"Maria Lopez" "agave-bakery.example"',
      '"Agave Bakery" Glendale AZ contact',
      '"Agave Bakery" chamber OR directory OR member',
      '"Agave Bakery" AZ business',
      '"Maria Lopez" "Agave Bakery"',
    ]);
    expect(countsOf(result)).toEqual({ searches: 10, pages: 3 });
  });

  it("T10: unrelated board or project mailbox", async () => {
    const { result } = await scenario("t10-unrelated-mailbox");
    expect(result).toMatchObject({ targetStatus: "not_established", pathwayStatus: "accepted_email", primaryRouteId: "route-1", otherRouteIds: [], leadIds: [] });
    expect(result.routes).toEqual([expect.objectContaining({ routeType: "general", value: "info@ironwood-eng.example" })]);
    // The board page was read; its mailbox is for board business, so it is excluded.
    expect(pagesOf(result).map(([url]) => url)).toContain("https://citytrails-board.example/members");
    expect(JSON.stringify(result)).not.toContain("sam.patel@citytrails-board.example");
    expect(result.explanation).toBe(`${RESULT_TEXT.notFound("Sam Patel")} ${RESULT_TEXT.nextBest.general}`);
    expect(queriesOf(result)).toEqual([
      "site:ironwood-eng.example contact",
      "site:ironwood-eng.example team",
      'site:ironwood-eng.example "Sam Patel"',
      '"@ironwood-eng.example" email',
      '"Ironwood Engineering" email',
      '"Sam Patel" "ironwood-eng.example"',
      '"Ironwood Engineering" Flagstaff AZ contact',
      '"Ironwood Engineering" chamber OR directory OR member',
      '"Ironwood Engineering" AZ business',
      '"Sam Patel" "Ironwood Engineering"',
    ]);
    // One page more: the homepage of the domain the board address is on, to see whether it is the company's. It isn't.
    expect(countsOf(result)).toEqual({ searches: 10, pages: 4 });
  });

  it("T11: protected contact, access limits", async () => {
    const { result, harness } = await scenario("t11-access-limited");
    expect(result).toMatchObject({
      targetStatus: "not_established",
      pathwayStatus: "other_route",
      primaryRouteId: "route-1",
      otherRouteIds: [],
      leadIds: [],
      reasonForStop: "all_steps_done",
      limitsHit: [],
    });
    // Each blocked page is recorded as an access limit, with its reason, and asked for once: no bypass.
    expect(pagesOf(result)).toEqual([
      ["https://bluebonnet-law.example", "no_email", null],
      ["https://bluebonnet-law.example/staff", "access_limited", "login_or_paywall"],
      ["https://bluebonnet-law.example/attorneys/grace-okafor", "access_limited", "robots"],
      ["https://bluebonnet-law.example/contact", "no_email", null],
    ]);
    const pageCalls = harness.web.calls.flatMap((call) => (call.kind === "page" ? [call.url] : []));
    expect(new Set(pageCalls).size).toBe(pageCalls.length);
    // Every step ran, so the search is complete; that some pages were blocked, and what the user can do, is said.
    expect(result.explanation).toBe(`${RESULT_TEXT.notFound("Grace Okafor")} ${RESULT_TEXT.nextBest.phone} ${RESULT_TEXT.someOwnUnread}`);
    expect(RESULT_TEXT.someOwnUnread).toContain("check its website yourself");
    // It carried on within the limits: the phone on the public contact page.
    expect(routeById(result, "route-1")).toMatchObject({ routeType: "phone", value: "(602) 555-0142", nextAction: RESULT_TEXT.nextAction.phone });
    expect(queriesOf(result)).toEqual([
      "site:bluebonnet-law.example contact",
      "site:bluebonnet-law.example team",
      'site:bluebonnet-law.example "Grace Okafor"',
      '"@bluebonnet-law.example" email',
      '"Bluebonnet Law Group" email',
      '"Grace Okafor" "bluebonnet-law.example"',
      '"Bluebonnet Law Group" Phoenix AZ contact',
      '"Bluebonnet Law Group" chamber OR directory OR member',
      '"Bluebonnet Law Group" AZ business',
      '"Grace Okafor" "Bluebonnet Law Group"',
      'site:bluebonnet-law.example "contact us"',
      "site:bluebonnet-law.example staff OR team OR leadership OR about",
      '"@bluebonnet-law.example" contact OR info OR office OR sales',
      '"Bluebonnet Law Group" Phoenix AZ phone',
      '"Bluebonnet Law Group" Phoenix AZ email',
    ]);
    expect(countsOf(result)).toEqual({ searches: 15, pages: 4 });
  });

  it("T12: limits and retrieval failures", async () => {
    const { result } = await scenario("t12-limits-and-failures");
    expect(consoleCalls()).toEqual([]);
    expect(result).toMatchObject({
      targetStatus: "access_limited",
      pathwayStatus: "none_established",
      primaryRouteId: null,
      otherRouteIds: [],
      leadIds: [],
      routes: [],
      evidence: [],
      reasonForStop: "all_steps_done",
      limitsHit: [],
    });
    // Every failure is recorded: failed searches (each after its one retry) and each page's code.
    expect(result.trace.filter((entry) => entry.outcome === "failed").map((entry) => [entry.query, entry.retries])).toEqual([
      ['"@juniper-supply.example" email', 1],
      ['"Juniper Industrial Supply" email', 1],
      ['"Kevin Walsh" "juniper-supply.example"', 1],
    ]);
    expect(pagesOf(result)).toEqual([
      ["https://juniper-supply.example", "no_email", null],
      ["https://juniper-supply.example/purchasing", "access_limited", "timeout"],
      ["https://juniper-supply.example/catalog.pdf", "access_limited", "wrong_type"],
      ["https://juniper-supply.example/old-contact", "access_limited", "too_many_redirects"],
    ]);
    // The per-search page limit held, and says so.
    expect(result.trace.find((entry) => entry.query === '"Kevin Walsh" "Juniper Industrial Supply"')?.reason).toBe(
      "2 pages not read: a search reads at most 3 new pages.",
    );
    // The unread page's email is never accepted or offered.
    expect(JSON.stringify(result)).not.toContain("k.walsh@juniper-supply.example");
    expect(queriesOf(result)).toEqual([
      "site:juniper-supply.example contact",
      "site:juniper-supply.example team",
      'site:juniper-supply.example "Kevin Walsh"',
      '"@juniper-supply.example" email',
      '"Juniper Industrial Supply" email',
      '"Kevin Walsh" "juniper-supply.example"',
      '"Juniper Industrial Supply" Tempe AZ contact',
      '"Juniper Industrial Supply" chamber OR directory OR member',
      '"Juniper Industrial Supply" AZ business',
      '"Kevin Walsh" "Juniper Industrial Supply"',
      'site:juniper-supply.example "contact us"',
      "site:juniper-supply.example staff OR team OR leadership OR about",
      '"@juniper-supply.example" contact OR info OR office OR sales',
      '"Juniper Industrial Supply" Tempe AZ phone',
      '"Juniper Industrial Supply" Tempe AZ email',
    ]);
    expect(countsOf(result)).toEqual({ searches: 18, pages: 4 });

    // No search of the email trail was answered: a real gap, named with the step.
    const incomplete = `${RESULT_TEXT.notFound("Kevin Walsh")} ${RESULT_TEXT.unconfirmed} ${RESULT_TEXT.noRoute} ${RESULT_TEXT.someOwnUnread} ${RESULT_TEXT.searchesFailed(["email_trail"])}`;
    expect(result.explanation).toBe(incomplete);

    // Stopped at the limit: the same business, where every search is sent but never answers. Each
    // call gives up at its own timeout, and the business's time limit stops research.
    vi.useFakeTimers();
    const slow = createDiscoverHarness(loadWebWorld("t12-limits-and-failures"));
    slow.deps.webSearch = (request) => slow.web.webSearch(request).then(() => new Promise(() => {}));
    const atLimit = scenario("t12-limits-and-failures", slow).catch((error: unknown) => (error instanceof Error ? error : new Error(String(error))));
    await vi.advanceTimersByTimeAsync(3 * time.businessTimeoutMs);
    const stopped = await atLimit;
    vi.useRealTimers();
    if (stopped instanceof Error) throw stopped;
    expect(stopped.result).toMatchObject({ targetStatus: "unresolved_at_limit", reasonForStop: "time_limit", limitsHit: ["time"] });
    expect(stopped.result.explanation).toContain(RESULT_TEXT.limit.time);
    expect(consoleCalls()).toEqual(["error: translator_ai_discover_timeout"]);
    // Searched, not found: the same business on a web where every search works and finds nothing.
    const quiet = parseWebWorld({ ...loadWebWorld("t12-limits-and-failures"), searches: [] });
    const empty = await scenario("t12-limits-and-failures", createDiscoverHarness(quiet));
    expect(empty.result).toMatchObject({ targetStatus: "not_established", reasonForStop: "all_steps_done", limitsHit: [] });
    expect(empty.result.explanation).toBe(`${RESULT_TEXT.notFound("Kevin Walsh")} ${RESULT_TEXT.noRoute}`);
    // Three different answers, never mixed up.
    expect(new Set([result.targetStatus, stopped.result.targetStatus, empty.result.targetStatus]).size).toBe(3);
  });

  it("T13: conflicting role or moved branch", async () => {
    const { result } = await scenario("t13-conflicting-role");
    expect(result).toMatchObject({
      targetStatus: "not_established",
      pathwayStatus: "accepted_email",
      primaryRouteId: "route-1",
      otherRouteIds: [],
      leadIds: ["route-2"],
      reasonForStop: "all_steps_done",
    });
    // The right business route: the local branch's inbox.
    expect(routeById(result, "route-1")).toMatchObject({ routeType: "branch", value: "sedona@redrock-realty.example", scope: "local" });
    // The contact isn't called current: her address is a lead with the conflict kept and shown.
    expect(routeById(result, "route-2")).toMatchObject({
      routeType: "intended_named",
      value: "ellen.park@redrock-realty.example",
      recipientName: "Ellen Park",
      evidenceLabel: "conflicting_unresolved",
      evidenceIds: ["ev-2", "ev-3"],
      nextAction: RESULT_TEXT.nextAction.leadConflict,
    });
    expect(result.evidence.find((item) => item.evidenceId === "ev-2")).toMatchObject({
      url: "https://redrock-realty.example/team",
      conflictNote: RESULT_TEXT.roleDiffers,
    });
    expect(result.explanation).toBe(`${RESULT_TEXT.conflict("Ellen Park")} ${RESULT_TEXT.nextBest.branch}`);
    expect(queriesOf(result)).toEqual([
      "site:redrock-realty.example contact",
      "site:redrock-realty.example team",
      'site:redrock-realty.example "Ellen Park"',
      '"@redrock-realty.example" email',
      '"Red Rock Realty" email',
      '"Ellen Park" "redrock-realty.example"',
      '"Red Rock Realty" Sedona AZ contact',
      '"Red Rock Realty" chamber OR directory OR member',
      '"Red Rock Realty" AZ business',
      '"Ellen Park" "Red Rock Realty"',
    ]);
    expect(countsOf(result)).toEqual({ searches: 10, pages: 4 });
  });

  it("T14: reporting, no outreach", async () => {
    const { result, harness } = await scenario("t14-reporting");
    expect(result).toMatchObject({
      targetStatus: "accepted",
      pathwayStatus: "accepted_email",
      primaryRouteId: "route-1",
      otherRouteIds: ["route-2"],
      leadIds: [],
      reasonForStop: "target_accepted",
    });
    // Both sources, each with its dates.
    expect(routeById(result, "route-1")).toMatchObject({ value: "leah.chen@tumbleweed-tutoring.example", evidenceIds: ["ev-1", "ev-3"] });
    expect(result.evidence.map((item) => [item.evidenceId, item.url, item.party, item.publishedDate, item.accessedAt])).toEqual([
      ["ev-1", "https://tumbleweed-tutoring.example/staff", "first", "unknown", FAKE_WEB_NOW],
      ["ev-2", "https://tumbleweed-tutoring.example/staff", "first", "unknown", FAKE_WEB_NOW],
      ["ev-3", "https://gilbert-chamber.example/members/tumbleweed-tutoring", "third", "unknown", FAKE_WEB_NOW],
    ]);
    expect(result.explanation).toBe(RESULT_TEXT.found.officially_published("Leah Chen"));
    expect(queriesOf(result)).toEqual([
      "site:tumbleweed-tutoring.example contact",
      "site:tumbleweed-tutoring.example team",
      'site:tumbleweed-tutoring.example "Leah Chen"',
      '"@tumbleweed-tutoring.example" email',
    ]);
    // The search and page counts are reported.
    expect(countsOf(result)).toEqual({ searches: 4, pages: 3 });

    // No hidden metadata: exactly these keys, in the result and in each part of it.
    expect(Object.keys(result).sort()).toEqual(
      [
        "costUsd",
        "evidence",
        "explanation",
        "leadIds",
        "limitsHit",
        "model",
        "otherRouteIds",
        "pathwayStatus",
        "primaryRouteId",
        "promptVersion",
        "reasonForStop",
        "routes",
        "targetStatus",
        "trace",
      ].sort(),
    );
    for (const route of result.routes) {
      expect(Object.keys(route).sort()).toEqual(
        ["dateNote", "evidenceIds", "evidenceLabel", "nextAction", "recipientName", "recipientRole", "routeId", "routeType", "scope", "value"].sort(),
      );
    }
    for (const item of result.evidence) {
      expect(Object.keys(item).sort()).toEqual(
        ["accessedAt", "context", "conflictNote", "evidenceId", "party", "proves", "publishedDate", "sourceTitle", "url"].sort(),
      );
    }
    for (const entry of result.trace) {
      expect(Object.keys(entry).sort()).toEqual(
        ["accessLimit", "model", "outcome", "pagesSoFar", "promptVersion", "query", "reason", "retries", "searchesSoFar", "stage", "url"].sort(),
      );
    }
    // The stream holds progress lines and one result line, nothing else.
    for (const line of harness.responses[0].lines) {
      const keys = Object.keys(line as object).sort();
      expect([["of", "stage", "step", "type"], ["result", "type"]]).toContainEqual(keys);
    }

    // Nothing is sent to anyone: one request to our route, then only searches and page reads.
    expect(harness.bodies).toHaveLength(1);
    expect(new Set(harness.web.calls.map((call) => call.kind))).toEqual(new Set(["search", "page"]));
  });
});
