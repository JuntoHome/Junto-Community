import type { FetchFn } from "../ai/post-ai";
import {
  type DiscoveryAction,
  discoveryReducer,
  type DiscoveryState,
  discoverOutcome,
  nextToStart,
  type TickableRow,
} from "../discovery/discovery-session";
import { handleDiscoverRequest, type DiscoverRouteDeps } from "../discovery/handle-discover-request";
import { postDiscover } from "../discovery/post-discover";
import type { DiscoveryInput, ResultEnvelope, WebSearchCall } from "../discovery/types";
import { matchKey } from "../normalize/match-key";
import type { Category } from "../normalize/types";
import { createFakeWeb, EMPTY_SEARCH_REPLY, FAKE_WEB_NOW, type FakeWeb, loadWebWorld, type WebWorld } from "./fake-web";
import { fullRsRecord } from "./rs-row";

/**
 * The browser and the discovery route together, without a server (TR-65), so a test can follow a
 * business the whole way: the request body, the real route handler (`handleDiscoverRequest()`,
 * every check included) with a fake web behind it, and every line it streams back. TR-66 (the
 * screen's request and its reader) and TR-68 (the scenario tests) use it.
 *
 * - `createDiscoverHarness(world)` gives a `fetch` that hands each request to
 *   `handleDiscoverRequest()`, with `Origin` set as a browser's would be, on `world`'s fake web.
 * - It records every request body and every response: its status, headers and streamed lines.
 *   The response the caller gets streams as the route wrote it; the harness reads a copy, so
 *   `settled()` waits until every line is recorded.
 * - The route's dependencies can be changed between requests (`deps`): log out, switch discovery
 *   off, hit the rate limit.
 * - `rowFor()` makes a shortlist row for a world's business, `runDiscovery()` runs a confirmed run
 *   as `useDiscovery()` does, and `NOTHING_FOUND_SEARCH` is a web where nothing is found (TR-68).
 * - `researchWorld()` researches a world's business and gives the harness and the result (TR-68).
 * - `emailsIn()` and `servedPages()` let a test check that every address in a result was on a
 *   page the fake web served (TR-68).
 *
 * Test-only. App code must never import anything from __fixtures__.
 */

/** Where the harness pretends the app runs. The request carries it as its Origin. */
export const DISCOVER_HARNESS_ORIGIN = "http://localhost:3000";

/** The route's address, as the browser calls it. */
export const DISCOVER_PATH = "/api/translator/discover";

export type RecordedResponse = {
  status: number;
  contentType: string | null;
  cacheControl: string | null;
  /** Every line of the body, parsed: one for a refused request, the stream's lines otherwise. */
  lines: unknown[];
};

export type DiscoverHarness = {
  /** The `fetch` to give the browser's request code. */
  fetch: FetchFn;
  /** The route's dependencies, used as they are at each request. */
  deps: DiscoverRouteDeps;
  /** The fake web behind the route: its record of every search and page read. */
  web: FakeWeb;
  /** Every request body, as the text the browser sent. */
  bodies: string[];
  /** Every response, in order. Its `lines` are complete once `settled()` resolves. */
  responses: RecordedResponse[];
  /** Waits until every response so far has been read to its end. */
  settled: () => Promise<void>;
  /** Posts `{ business }` as the browser does and gives the status and every line. */
  discover: (business: DiscoveryInput) => Promise<{ status: number; lines: unknown[] }>;
};

/** The parsed lines of an NDJSON (or plain JSON) body. */
export const parseLines = (text: string): unknown[] =>
  text
    .split("\n")
    .filter((line) => line.trim() !== "")
    .map((line) => JSON.parse(line) as unknown);

export function createDiscoverHarness(world: WebWorld, overrides: Partial<DiscoverRouteDeps> = {}): DiscoverHarness {
  const web = createFakeWeb(world);
  const bodies: string[] = [];
  const responses: RecordedResponse[] = [];
  const reading: Promise<void>[] = [];

  const deps: DiscoverRouteDeps = {
    getAdmin: async () => ({ userId: "admin-1" }),
    discoveryEnabled: () => true,
    webSearch: web.webSearch,
    fetchPage: web.fetchPage,
    rateLimit: () => false,
    now: () => FAKE_WEB_NOW,
    model: "gpt-5.4-mini",
    wait: async () => {},
    freeMailDomains: ["freemail.example"],
    ...overrides,
  };

  const fetch: FetchFn = async (url, init) => {
    bodies.push(String(init.body));
    const headers = new Headers(init.headers);
    headers.set("Origin", DISCOVER_HARNESS_ORIGIN);
    const response = await handleDiscoverRequest(new Request(new URL(url, DISCOVER_HARNESS_ORIGIN), { ...init, headers }), deps);
    const recorded: RecordedResponse = {
      status: response.status,
      contentType: response.headers.get("content-type"),
      cacheControl: response.headers.get("cache-control"),
      lines: [],
    };
    responses.push(recorded);
    if (response.body === null) return response;
    const [forCaller, forRecord] = response.body.tee();
    reading.push(
      new Response(forRecord).text().then((text) => {
        recorded.lines.push(...parseLines(text));
      }),
    );
    return new Response(forCaller, { status: response.status, headers: response.headers });
  };

  const discover = async (business: DiscoveryInput) => {
    const response = await fetch(DISCOVER_PATH, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ business }),
    });
    return { status: response.status, lines: parseLines(await response.text()) };
  };

  return {
    fetch,
    deps,
    web,
    bodies,
    responses,
    settled: async () => {
      await Promise.all(reading);
    },
    discover,
  };
}

/**
 * Researches `world`'s own business through the real route on its fake web, and gives the harness
 * (its record of every request, search and page) and the result envelope. Throws when the route
 * gives no result line. For the safety tests (TR-68).
 */
export async function researchWorld(
  world: WebWorld,
  overrides: Partial<DiscoverRouteDeps> = {},
): Promise<{ harness: DiscoverHarness; result: ResultEnvelope }> {
  const harness = createDiscoverHarness(world, overrides);
  const { lines } = await harness.discover(world.business);
  const line = lines.find((l) => (l as { type: string }).type === "result") as { result: ResultEnvelope } | undefined;
  if (!line) throw new Error(`No result for ${world.description.slice(0, 3)}`);
  return { harness, result: line.result };
}

/**
 * The result envelope the real route gives for the fake-web world `name` (`t01-official-email`),
 * researched for the world's own business. For the screen's and the export's tests (TR-66, TR-67).
 */
export async function worldResult(name: string): Promise<ResultEnvelope> {
  return (await researchWorld(loadWebWorld(name))).result;
}

/** A web search where every query finds nothing (one search, no tokens), so research runs every step without a script. */
export const NOTHING_FOUND_SEARCH: WebSearchCall = async (request) => ({
  ok: true,
  raw: JSON.stringify(EMPTY_SEARCH_REPLY),
  searchesUsed: 1,
  queriesRun: [request.query],
  sources: [],
  usage: { inputTokens: 0, cachedInputTokens: 0, outputTokens: 0 },
});

/** A display value as the normalize step gives it (a category's shape, which also fits plain text). */
const shown = (value: string | null): Category =>
  value === null ? { known: false, reason: "blank", original: null } : { known: true, original: value, value, key: matchKey(value) };

/**
 * A shortlist row for `business`, as the Results step holds it: the fullest invented Reference
 * Solutions record (`fullRsRecord()`: phone, email, address, ZIP, NAICS, executives and an IUSA
 * Number), with record ID `recordId` and the six fields set to `business`'s. So a test can tick
 * it, send it with `buildDiscoverRequest()`, and check that nothing but the six fields left.
 */
export function rowFor(business: DiscoveryInput, recordId: string, rank = 1): TickableRow {
  const base = fullRsRecord().normalized;
  return {
    rank,
    record: {
      normalized: {
        ...base,
        recordId,
        company: shown(business.company),
        city: shown(business.city),
        state: shown(business.state),
        website: shown(business.website),
        name: shown(business.contactName),
        title: shown(business.contactTitle),
      },
    },
  };
}

/**
 * Does what `useDiscovery()` does after Confirm: starts `nextToStart()`'s business (up to three at
 * once) through `postDiscover()` on the harness's `fetch`, and dispatches each progress line and
 * outcome, until nothing is queued or searching. Gives the final state.
 */
export async function runDiscovery(harness: DiscoverHarness, start: DiscoveryState): Promise<DiscoveryState> {
  let state = start;
  const dispatch = (action: DiscoveryAction) => {
    state = discoveryReducer(state, action);
  };
  let requestId = 0;
  const running = new Set<Promise<void>>();
  for (;;) {
    const recordId = nextToStart(state);
    const entry = recordId === null ? undefined : state.runs[recordId];
    if (recordId !== null && entry?.status === "queued") {
      const id = ++requestId;
      dispatch({ type: "start", recordId, requestId: id });
      const task: Promise<void> = postDiscover(harness.fetch, entry.request, new AbortController().signal, (p) =>
        dispatch({ type: "progress", recordId, requestId: id, ...p }),
      ).then((result) => {
        running.delete(task);
        if (result.kind !== "aborted") dispatch({ ...discoverOutcome(result), recordId, requestId: id });
      });
      running.add(task);
      continue;
    }
    if (running.size === 0) return state;
    await Promise.race(running);
  }
}

/** Every email address written in `text`, lowercased, once each. A bare `@domain` (as in a query) is not an address. */
export function emailsIn(text: string): string[] {
  return [...new Set((text.match(/[a-z0-9._%+-]+@[a-z0-9-]+(?:\.[a-z0-9-]+)+/gi) ?? []).map((email) => email.toLowerCase()))];
}

/**
 * The HTML the fake web served for every page `web` read, redirects followed, by the address read.
 * What a result's addresses may come from: nothing else reached research but the AI's own reports.
 */
export function servedPages(world: WebWorld, web: FakeWeb): Map<string, string> {
  const served = new Map<string, string>();
  for (const call of web.calls) {
    if (call.kind !== "page") continue;
    let url: string | undefined = call.url;
    for (let hop = 0; url !== undefined && hop <= 10; hop += 1) {
      const page = world.pages.find((item) => item.url === url);
      if (page === undefined) break;
      served.set(page.url, page.html);
      url = page.redirectTo;
    }
  }
  return served;
}
