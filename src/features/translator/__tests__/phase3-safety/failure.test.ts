import { afterEach, beforeEach, describe, expect, it, type MockInstance, vi } from "vitest";
import {
  createDiscoverHarness,
  type DiscoverHarness,
  NOTHING_FOUND_SEARCH,
  researchWorld,
  rowFor,
  runDiscovery,
} from "../../__fixtures__/discover-harness";
import { EMPTY_SEARCH_REPLY, FAKE_WEB_NOW, loadWebWorld, withoutLinks, type WebWorld } from "../../__fixtures__/fake-web";
import type { FetchFn } from "../../ai/post-ai";
import {
  DISCOVERY_TEXT,
  discoveryReducer,
  type DiscoveryState,
  initialDiscoveryState,
  resultCardView,
  searchedBusinesses,
  type ShownRow,
  statusView,
  type TickableRow,
} from "../../discovery/discovery-session";
import { DISCOVERY_LIMITS } from "../../discovery/limits";
import { RESULT_TEXT } from "../../discovery/result";
import type { DiscoverRouteDeps } from "../../discovery/handle-discover-request";
import type { PageFetcher, ResultEnvelope, WebSearchCall } from "../../discovery/types";

/**
 * Phase 3 safety evidence: failure (TR-68). When research fails, the user gets the right status,
 * reason and message, and loses nothing:
 * - a web search that fails (OpenAI down, a timeout, a call that throws) makes the result
 *   incomplete, never "searched, not found", and says so;
 * - the business's time limit and its cost cap stop research at the limit, and say it isn't proof
 *   that no email exists; the route logs the limit's fixed code;
 * - a blocked page is an access limit, never "not found";
 * - a reply the AI wrote in the wrong format is retried once, then is a failed search;
 * - a business that fails never stops the others in the same run, and nothing the user already
 *   has (other results, earlier runs, the Excel file's results) is lost.
 * Each runs through the real route on the fake web; the screen's words come from the same
 * functions the Find contacts screen uses (`statusView()`, `resultCardView()`).
 *
 * Found by this suite (TR-68) and fixed: a failed search used to leave the result "not
 * established" (searched, not found) with no word about the failure; a failed search now makes it
 * a named gap when a whole step got no answer, and is always said (`research.ts`, `result.ts`). A search cut off by
 * the time limit is now counted and traced (`research-session.ts`).
 *
 * Do not skip or loosen these without the project lead's OK (docs/WAY-OF-WORKING.md, "Testing").
 */

const { cost, time } = DISCOVERY_LIMITS;
/** The contact page turns up only in a search, so what the searches do decides the answer. */
const T01 = withoutLinks(loadWebWorld("t01-official-email"));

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

const consoleCalls = () => consoleSpies.flatMap((spy) => spy.mock.calls.map((call) => String(call[0])));

/** What the Find contacts screen shows for a business's result: its status line and its card. */
function screenOf(world: WebWorld, result: ResultEnvelope) {
  const { company, contactName } = world.business;
  return { status: statusView({ status: "done", company, contactName, result }), card: resultCardView(result, contactName) };
}

const failingSearch =
  (code: "timeout" | "upstream" | "empty"): WebSearchCall =>
  async () => ({ ok: false, code });

const searchEntries = (result: ResultEnvelope) => result.trace.filter((entry) => entry.query !== null);

describe("failure: one business", () => {
  it.each(["upstream", "timeout", "empty"] as const)(
    "failure: a web search failure (%s) gives a named gap, its reason and its message, never 'not found'",
    async (code) => {
      const { result } = await researchWorld(T01, { webSearch: failingSearch(code) });
      expect(result).toMatchObject({ targetStatus: "unresolved_at_limit", reasonForStop: "search_limit", limitsHit: ["searches"] });
      expect(searchEntries(result).every((entry) => entry.outcome === "failed")).toBe(true);
      expect(result.explanation).toContain("The web search didn't answer for");
      const { status, card } = screenOf(T01, result);
      // The screen names the reason: the web search, not the limit its retries ran into.
      expect(status).toEqual({ kind: "incomplete", text: DISCOVERY_TEXT.status.gap.searchFailed, detail: DISCOVERY_TEXT.status.gapDetail.searchFailed });
      expect(card.person).toBe(DISCOVERY_TEXT.card.contactUnread("Dana Ruiz"));
      expect(card.explanation).toBe(result.explanation);
      // Every search failed: the route logs its fixed code, nothing else.
      expect(consoleCalls()).toEqual(["translator_ai_discover_upstream"]);
    },
  );

  it("failure: one failed search among good ones is said, keeps what was found, and never makes the search look cut short", async () => {
    const world = loadWebWorld("t02-general-inbox");
    const harness = createDiscoverHarness(world);
    const webSearch = harness.deps.webSearch;
    harness.deps.webSearch = (request) => (request.query === '"Marcus Webb" "cholla-freight.example"' ? failingSearch("empty")(request) : webSearch(request));
    const { lines } = await harness.discover(world.business);
    const result = (lines.at(-1) as { result: ResultEnvelope }).result;
    expect(result).toMatchObject({ targetStatus: "not_established", pathwayStatus: "accepted_email", primaryRouteId: "route-1" });
    expect(result.routes[0]).toMatchObject({ value: "info@cholla-freight.example" });
    expect(result.explanation).toBe(`${RESULT_TEXT.notFound("Marcus Webb")} ${RESULT_TEXT.nextBest.general} ${RESULT_TEXT.someSearchesFailed(1)}`);
    expect(consoleCalls()).toEqual([]);
  });

  it("failure: timeout: the business's time limit stops research at the limit, says so, and logs the timeout code", async () => {
    vi.useFakeTimers();
    const harness = createDiscoverHarness(T01);
    harness.deps.webSearch = (request) => harness.web.webSearch(request).then(() => new Promise(() => {}));
    const pending = harness.discover(T01.business);
    await vi.advanceTimersByTimeAsync(3 * time.businessTimeoutMs);
    const { status, lines } = await pending;
    expect(status).toBe(200);
    const result = (lines.at(-1) as { result: ResultEnvelope }).result;
    expect(result).toMatchObject({ targetStatus: "unresolved_at_limit", reasonForStop: "time_limit", limitsHit: ["time"] });
    expect(result.explanation).toContain(`${RESULT_TEXT.notFound("Dana Ruiz")} ${RESULT_TEXT.noRoute} ${RESULT_TEXT.limit.time}`);
    // No search was ever answered: that is the reason shown, never "Not found".
    const { searchFailed } = DISCOVERY_TEXT.status.gap;
    expect(screenOf(T01, result).status).toEqual({ kind: "incomplete", text: searchFailed, detail: DISCOVERY_TEXT.status.gapDetail.searchFailed });
    expect(screenOf(T01, result).card).toMatchObject({ heading: searchFailed, person: DISCOVERY_TEXT.card.contactUnread("Dana Ruiz") });
    expect(consoleCalls()).toEqual(["translator_ai_discover_timeout"]);
  });

  it("failure: blocked page: a login and robots.txt are access limits, and the user is told what to do", async () => {
    const world = loadWebWorld("t11-access-limited");
    const { result } = await researchWorld(world);
    expect(result).toMatchObject({ targetStatus: "not_established", reasonForStop: "all_steps_done" });
    expect(result.trace.filter((entry) => entry.outcome === "access_limited").map((entry) => entry.accessLimit)).toEqual(["login_or_paywall", "robots"]);
    expect(result.explanation.endsWith(RESULT_TEXT.someOwnUnread)).toBe(true);
    expect(screenOf(world, result).card.explanation).toContain("check its website yourself");
    expect(consoleCalls()).toEqual([]);
  });

  it("failure: unusable AI reply: each is retried once, then is a failed search; replies that are never usable stop research at the search limit", async () => {
    const unusable: WebSearchCall = async (request) => ({
      ok: true,
      raw: "Sure! Here are some emails for this company.",
      searchesUsed: 1,
      queriesRun: [request.query],
      sources: [],
      usage: { inputTokens: 1000, cachedInputTokens: 0, outputTokens: 10 },
    });
    const { result } = await researchWorld(T01, { webSearch: unusable });
    const searches = searchEntries(result);
    expect(searches.every((entry) => entry.outcome === "failed")).toBe(true);
    // The last one had no search left for its retry.
    expect(searches.slice(0, -1).every((entry) => entry.retries === 1)).toBe(true);
    // Each failed step cost two searches, so the budget ran out: stopped at the limit, and said so.
    expect(result).toMatchObject({ targetStatus: "unresolved_at_limit", reasonForStop: "search_limit", limitsHit: ["searches"] });
    expect(result.explanation).toContain(RESULT_TEXT.limit.searches);
    expect(consoleCalls()).toEqual(["translator_ai_discover_upstream"]);
  });

  it("failure: cost cap: research stops at the business's cap, says so, and logs the cost code", async () => {
    const dear: WebSearchCall = async (request) => ({
      ok: true,
      raw: JSON.stringify(EMPTY_SEARCH_REPLY),
      searchesUsed: 1,
      queriesRun: [request.query],
      sources: [],
      usage: { inputTokens: 100_000, cachedInputTokens: 0, outputTokens: 1_000 },
    });
    const { result } = await researchWorld(T01, { webSearch: dear });
    expect(result).toMatchObject({ targetStatus: "unresolved_at_limit", reasonForStop: "cost_limit", limitsHit: ["cost"] });
    expect(result.costUsd).toBeLessThanOrEqual(cost.businessCapUsd);
    expect(result.explanation.endsWith(RESULT_TEXT.limit.cost)).toBe(true);
    expect(screenOf(T01, result).card.cost).toBe(DISCOVERY_TEXT.card.cost(result.costUsd));
    expect(consoleCalls()).toEqual(["translator_ai_discover_cost_cap"]);
  });
});

describe("failure: a run of several businesses", () => {
  /** Four invented businesses: A and D research normally, B's request is lost on the way, C's searches all fail. */
  const BUSINESSES = ["t02-general-inbox", "t03-domain-only", "t05-alternate-manager", "t06-chain-branch"].map((name) => loadWebWorld(name).business);
  const rows: TickableRow[] = BUSINESSES.map((business, index) => rowFor(business, `SYN-000${index + 1}`, index + 1));
  const shown: ShownRow[] = rows.map((row) => ({ recordId: row.record.normalized.recordId, rank: row.rank }));
  const [A, B, C, D] = ["SYN-0001", "SYN-0002", "SYN-0003", "SYN-0004"];

  const quietPage: PageFetcher = async (url) => ({ ok: true, finalUrl: url, status: 200, html: "<p>Welcome.</p>", fetchedAt: FAKE_WEB_NOW });
  /** C's searches all fail upstream; every other search works and finds nothing. */
  const webSearch: WebSearchCall = (request) =>
    request.instructions.includes(BUSINESSES[2].company) ? failingSearch("upstream")(request) : NOTHING_FOUND_SEARCH(request);

  /** The harness, with B's request lost on the way (the browser's fetch rejects, as when the connection drops). */
  function lossyHarness(deps: Partial<DiscoverRouteDeps> = {}): DiscoverHarness {
    const harness = createDiscoverHarness(loadWebWorld("t01-official-email"), { webSearch, fetchPage: quietPage, ...deps });
    const fetch: FetchFn = (url, init) =>
      String(init.body).includes(BUSINESSES[1].company) ? Promise.reject(new TypeError("Failed to fetch")) : harness.fetch(url, init);
    return { ...harness, fetch };
  }

  const confirm = (state: DiscoveryState, ticked: readonly TickableRow[]) => {
    let next = state;
    for (const row of ticked) next = discoveryReducer(next, { type: "toggle", row, shown });
    return discoveryReducer(discoveryReducer(next, { type: "open-confirm", shown }), { type: "confirm", shown });
  };

  it("failure: a failed business never stops the others in the same run", async () => {
    const harness = lossyHarness();
    const state = await runDiscovery(harness, confirm(initialDiscoveryState, rows));
    expect(state.runs[A]).toMatchObject({ status: "done", result: { targetStatus: "not_established" } });
    expect(state.runs[B]).toEqual({ status: "failed", company: BUSINESSES[1].company, message: DISCOVERY_TEXT.failure.network });
    expect(state.runs[C]).toMatchObject({ status: "done", result: { targetStatus: "unresolved_at_limit" } });
    expect(state.runs[D]).toMatchObject({ status: "done", result: { targetStatus: "not_established" } });
    // B's row says why, in words; C's says the web search didn't answer.
    expect(statusView(state.runs[B])).toEqual({ kind: "failed", text: DISCOVERY_TEXT.status.failed, detail: DISCOVERY_TEXT.failure.network });
    const cRun = state.runs[C];
    if (cRun.status !== "done") throw new Error("C has no result");
    expect(statusView(cRun).text).toBe(DISCOVERY_TEXT.status.gap.searchFailed);
    // Every business was tried: three reached the route, B's was lost on the way.
    expect(harness.bodies).toHaveLength(3);
  });

  it("failure: nothing the user already has is lost: earlier results and the downloaded results stay when a later run fails", async () => {
    // Run 1: A and D are found; the user downloads the Excel file.
    let state = await runDiscovery(lossyHarness(), confirm(initialDiscoveryState, [rows[0], rows[3]]));
    state = discoveryReducer(state, { type: "downloaded", searched: searchedBusinesses(state) });
    const before = structuredClone({ runs: state.runs, saved: state.saved });
    expect(Object.keys(before.saved).sort()).toEqual([A, D]);

    // Run 2: B is lost on the way, and C's searches fail.
    state = await runDiscovery(lossyHarness(), confirm(state, [rows[1], rows[2]]));
    expect(state.runs[B]).toMatchObject({ status: "failed" });
    expect(state.runs[C]).toMatchObject({ status: "done", result: { targetStatus: "unresolved_at_limit" } });
    // A's and D's results, and the downloaded ones, are exactly as they were.
    expect(state.runs[A]).toEqual(before.runs[A]);
    expect(state.runs[D]).toEqual(before.runs[D]);
    expect(state.saved).toEqual(before.saved);
    // The next Excel file still has A and D, and C's incomplete result; B has nothing to lose.
    expect(Object.keys(searchedBusinesses(state)).sort()).toEqual([A, C, D]);
  });

  it("failure: a refusal for every business (discovery switched off) stops the queue, and keeps earlier results", async () => {
    let state = await runDiscovery(lossyHarness(), confirm(initialDiscoveryState, [rows[0]]));
    const first = structuredClone(state.runs[A]);
    state = await runDiscovery(lossyHarness({ discoveryEnabled: () => false }), confirm(state, [rows[2], rows[3]]));
    for (const id of [C, D]) expect(state.runs[id]).toMatchObject({ status: "failed", message: "Finding contacts is not available right now." });
    expect(state.runs[A]).toEqual(first);
  });
});
