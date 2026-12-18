import type { FetchFn } from "../ai/post-ai";
import { handleDiscoverRequest, type DiscoverRouteDeps } from "../discovery/handle-discover-request";
import type { DiscoveryInput, ResultEnvelope } from "../discovery/types";
import { createFakeWeb, FAKE_WEB_NOW, type FakeWeb, loadWebWorld, type WebWorld } from "./fake-web";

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
 * The result envelope the real route gives for the fake-web world `name` (`t01-official-email`),
 * researched for the world's own business. For the screen's and the export's tests (TR-66, TR-67).
 */
export async function worldResult(name: string): Promise<ResultEnvelope> {
  const world = loadWebWorld(name);
  const { lines } = await createDiscoverHarness(world).discover(world.business);
  const line = lines.find((l) => (l as { type: string }).type === "result") as { result: ResultEnvelope } | undefined;
  if (!line) throw new Error(`No result for ${name}`);
  return line.result;
}
