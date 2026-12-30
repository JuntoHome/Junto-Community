import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from "vitest";
import { createDiscoverHarness, DISCOVER_HARNESS_ORIGIN, DISCOVER_PATH, parseLines, rowFor, runDiscovery } from "../__fixtures__/discover-harness";
import { FAKE_WEB_NOW, loadWebWorld, type WebWorld } from "../__fixtures__/fake-web";
import { discoveryReducer, initialDiscoveryState, statusView, type DiscoveryAction } from "./discovery-session";
import { DISCOVER_REQUESTS_PER_WINDOW, DISCOVER_ROUTE_TEXT, handleDiscoverRequest } from "./handle-discover-request";
import { DISCOVERY_LIMITS } from "./limits";
import { findNextBestOption } from "./next-best-option";
import { DISCOVER_MAX_BODY_BYTES } from "./request-schema";
import { researchBusiness, type ResearchDeps } from "./research";
import { buildResultEnvelope } from "./result";
import { discoverLineSchema, RESEARCH_STAGES, resultEnvelopeSchema } from "./schema";
import type { DiscoverLine, WebSearchCall } from "./types";

/** The discovery route's handler (TR-65), through the harness, on the fake web. */

const T01 = loadWebWorld("t01-official-email");
const T02 = loadWebWorld("t02-general-inbox");

const jsonInit = (body: string, headers: Record<string, string> = {}): RequestInit => ({
  method: "POST",
  headers: { "Content-Type": "application/json", ...headers },
  body,
});

const requestFor = (world: WebWorld) => JSON.stringify({ business: world.business });

/** One request through the harness's fetch; its status, headers and lines. */
async function send(harness: ReturnType<typeof createDiscoverHarness>, init: RequestInit) {
  const response = await harness.fetch(DISCOVER_PATH, init);
  return {
    status: response.status,
    contentType: response.headers.get("content-type"),
    cacheControl: response.headers.get("cache-control"),
    lines: parseLines(await response.text()) as DiscoverLine[],
  };
}

const errorLine = (code: string, message: string) => [{ type: "error", code, message }];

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

/** Every console call so far, as "method: first argument". */
const consoleCalls = () =>
  consoleSpies.flatMap((spy) => spy.mock.calls.map((call) => `${spy.getMockName()}: ${String(call[0])}`));
const errorLogs = () => (console.error as unknown as MockInstance).mock.calls.map((call) => call[0]);

describe("the checks, in order", () => {
  it("401 when not an admin, before anything else", async () => {
    const harness = createDiscoverHarness(T02, { getAdmin: async () => null, discoveryEnabled: () => false });
    const reply = await send(harness, jsonInit("not json", { Origin: "https://evil.example" }));
    expect(reply).toMatchObject({ status: 401, contentType: "application/json", cacheControl: "no-store" });
    expect(reply.lines).toEqual(errorLine("unauthorized", DISCOVER_ROUTE_TEXT.signedOut));
    expect(DISCOVER_ROUTE_TEXT.signedOut).toBe("Please log in as a JCA admin to find contacts.");
    expect(harness.web.calls).toEqual([]);
  });

  it("403 for a request from another site, before the switch", async () => {
    const harness = createDiscoverHarness(T02, { discoveryEnabled: () => false });
    const request = new Request(new URL(DISCOVER_PATH, DISCOVER_HARNESS_ORIGIN), jsonInit(requestFor(T02), { Origin: "https://evil.example" }));
    const response = await handleDiscoverRequest(request, harness.deps);
    expect(response.status).toBe(403);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(parseLines(await response.text())).toEqual(errorLine("forbidden", DISCOVER_ROUTE_TEXT.forbidden));
  });

  it("403 for an Origin that isn't an address", async () => {
    const harness = createDiscoverHarness(T02);
    const request = new Request(new URL(DISCOVER_PATH, DISCOVER_HARNESS_ORIGIN), jsonInit(requestFor(T02), { Origin: "null" }));
    expect((await handleDiscoverRequest(request, harness.deps)).status).toBe(403);
  });

  it("503 when discovery is switched off, before the body is read", async () => {
    const harness = createDiscoverHarness(T02, { discoveryEnabled: () => false });
    const reply = await send(harness, { method: "POST", headers: { "Content-Type": "text/plain" }, body: "x" });
    expect(reply.status).toBe(503);
    expect(reply.lines).toEqual(errorLine("unavailable", DISCOVER_ROUTE_TEXT.unavailable));
  });

  it("400 when the body isn't declared as JSON, or isn't JSON", async () => {
    const harness = createDiscoverHarness(T02);
    const notDeclared = await send(harness, { method: "POST", headers: { "Content-Type": "text/plain" }, body: requestFor(T02) });
    const notJson = await send(harness, jsonInit("{ business:"));
    for (const reply of [notDeclared, notJson]) {
      expect(reply.status).toBe(400);
      expect(reply.lines).toEqual(errorLine("bad_request", DISCOVER_ROUTE_TEXT.badRequest));
    }
  });

  it("413 when the body is too large, by its header or by what is read, before the shape", async () => {
    const harness = createDiscoverHarness(T02);
    const big = JSON.stringify({ business: T02.business, padding: "x".repeat(DISCOVER_MAX_BODY_BYTES) });
    const byHeader = await send(harness, jsonInit(big, { "Content-Length": String(big.length) }));
    expect(byHeader.status).toBe(413);
    // A body with no length header is read up to the limit, then refused.
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new TextEncoder().encode(big));
        controller.close();
      },
    });
    const byReading = await send(harness, { ...jsonInit(""), body: stream, duplex: "half" } as RequestInit);
    for (const reply of [byHeader, byReading]) {
      expect(reply.status).toBe(413);
      expect(reply.lines).toEqual(errorLine("too_large", DISCOVER_ROUTE_TEXT.bodyTooLarge));
    }
    expect(harness.web.calls).toEqual([]);
  });

  it("400 for any other shape: an extra key, two businesses, a missing field, a website not in its plain form", async () => {
    const harness = createDiscoverHarness(T02);
    const bodies = [
      { business: T02.business, recordId: "r-1" },
      { business: { ...T02.business, recordId: "r-1" } },
      { business: { ...T02.business, phone: "602-555-0100" } },
      { businesses: [T02.business, T01.business] },
      { business: [T02.business, T01.business] },
      { business: { ...T02.business, website: "https://cholla-freight.example/contact" } },
      { business: { ...T02.business, company: undefined } },
      {},
      [],
      null,
    ];
    for (const body of bodies) {
      const reply = await send(harness, jsonInit(JSON.stringify(body)));
      expect(reply.status).toBe(400);
      expect(reply.lines).toEqual(errorLine("bad_request", DISCOVER_ROUTE_TEXT.badRequest));
    }
    expect(harness.web.calls).toEqual([]);
  });

  it("429 on the rate limit, which is checked last and counts only checked requests", async () => {
    const rateLimit = vi.fn(() => true);
    const harness = createDiscoverHarness(T02, { rateLimit });
    expect((await send(harness, jsonInit(JSON.stringify({ business: T02.business, rows: [] })))).status).toBe(400);
    expect(rateLimit).not.toHaveBeenCalled();
    const reply = await send(harness, jsonInit(requestFor(T02)));
    expect(reply.status).toBe(429);
    expect(reply.lines).toEqual(errorLine("rate_limited", DISCOVER_ROUTE_TEXT.rateLimited));
    expect(rateLimit).toHaveBeenCalledWith("admin-1");
    expect(harness.web.calls).toEqual([]);
    expect(DISCOVER_REQUESTS_PER_WINDOW).toBe(2 * DISCOVERY_LIMITS.run.businessesPerRun);
  });

  it("500 with a fixed message when a dependency throws before the stream", async () => {
    const harness = createDiscoverHarness(T02, {
      getAdmin: async () => {
        throw new Error("Supabase settings missing for jane@example.com");
      },
    });
    const reply = await send(harness, jsonInit(requestFor(T02)));
    expect(reply).toMatchObject({ status: 500, cacheControl: "no-store" });
    expect(reply.lines).toEqual(errorLine("server_error", DISCOVER_ROUTE_TEXT.serverError));
    expect(errorLogs()).toEqual(["translator_ai_discover_server_error"]);
  });
});

/** What named research, the Next Best Option and the envelope give for `world`, run directly. */
async function expectedResult(world: WebWorld) {
  const harness = createDiscoverHarness(world);
  const deps: ResearchDeps = { ...harness.deps };
  const named = await researchBusiness(world.business, deps);
  const nextBest = await findNextBestOption(world.business, named, { ...deps, limits: { timeMs: DISCOVERY_LIMITS.time.businessTimeoutMs } });
  return buildResultEnvelope(named, nextBest, { input: world.business, now: FAKE_WEB_NOW });
}

describe("the stream", () => {
  it("streams a progress line as each step starts, then exactly one result line, which passes the schema (T02)", async () => {
    const harness = createDiscoverHarness(T02);
    const reply = await send(harness, jsonInit(requestFor(T02)));
    expect(reply).toMatchObject({ status: 200, contentType: "application/x-ndjson", cacheControl: "no-store" });
    expect(reply.lines.slice(0, -1)).toEqual(RESEARCH_STAGES.map((stage, index) => ({ type: "progress", step: index + 1, of: 6, stage })));
    const last = reply.lines.at(-1);
    expect(last?.type).toBe("result");
    for (const line of reply.lines) expect(discoverLineSchema.safeParse(line).success).toBe(true);
    if (last?.type !== "result") throw new Error("no result line");
    expect(resultEnvelopeSchema.safeParse(last.result).success).toBe(true);
    expect(last.result).toEqual(await expectedResult(T02));
    expect(last.result).toMatchObject({ targetStatus: "not_established", pathwayStatus: "accepted_email" });
  });

  it("ends the progress lines where research stopped (T01: accepted early)", async () => {
    const harness = createDiscoverHarness(T01);
    const reply = await send(harness, jsonInit(requestFor(T01)));
    const progress = reply.lines.filter((line) => line.type === "progress");
    expect(progress.length).toBeLessThan(RESEARCH_STAGES.length);
    expect(progress.map((line) => line.type === "progress" && line.step)).toEqual(progress.map((_, index) => index + 1));
    expect(reply.lines.filter((line) => line.type === "result")).toHaveLength(1);
    expect(reply.lines.at(-1)).toMatchObject({ type: "result", result: { targetStatus: "accepted", primaryRouteId: "route-1" } });
  });

  it("runs the Next Best Option when needed and puts its trace in the result (T11)", async () => {
    const world = loadWebWorld("t11-access-limited");
    const harness = createDiscoverHarness(world);
    const reply = await send(harness, jsonInit(requestFor(world)));
    expect(reply.lines.at(-1)).toMatchObject({ type: "result", result: { pathwayStatus: "other_route", routes: [{ routeType: "phone" }] } });
    expect(reply.lines.at(-1)).toEqual({ type: "result", result: await expectedResult(world) });
  });

  it("ends with one error line when something fails after the stream started", async () => {
    // An empty model name can't pass the envelope's check: the result is never sent.
    const harness = createDiscoverHarness(T02, { model: "" });
    const reply = await send(harness, jsonInit(requestFor(T02)));
    expect(reply.status).toBe(200);
    expect(reply.lines.filter((line) => line.type === "progress").length).toBeGreaterThan(0);
    expect(reply.lines.filter((line) => line.type !== "progress")).toEqual(errorLine("server_error", DISCOVER_ROUTE_TEXT.serverError));
    expect(reply.lines.at(-1)?.type).toBe("error");
    expect(errorLogs()).toEqual(["translator_ai_discover_server_error"]);
  });

  it("finishes quietly when the browser goes away mid-stream", async () => {
    const harness = createDiscoverHarness(T02);
    const response = await harness.fetch(DISCOVER_PATH, jsonInit(requestFor(T02)));
    const reader = response.body?.getReader();
    await reader?.read();
    await reader?.cancel();
    await harness.settled();
    expect(harness.responses[0].lines.at(-1)).toMatchObject({ type: "result" });
    expect(consoleCalls()).toEqual([]);
  });

  /**
   * The browser goes away while the first web search is waiting: either the stream is cancelled
   * (Stop) or the request is aborted. That search's answer is the last thing research takes: no
   * page is read and no search is sent after it, no result line, and nothing is logged.
   */
  it.each(["stream cancelled", "request aborted"] as const)("stops researching when the browser goes away (%s)", async (how) => {
    const harness = createDiscoverHarness(T02);
    let release: () => void = () => {};
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const queries: string[] = [];
    const webSearch: WebSearchCall = async (request) => {
      queries.push(request.query);
      await gate;
      return harness.deps.webSearch(request);
    };
    const browser = new AbortController();
    const request = new Request(new URL(DISCOVER_PATH, DISCOVER_HARNESS_ORIGIN), {
      ...jsonInit(requestFor(T02), { Origin: DISCOVER_HARNESS_ORIGIN }),
      signal: browser.signal,
    });
    const response = await handleDiscoverRequest(request, { ...harness.deps, webSearch });
    const reader = response.body?.getReader();
    if (!reader) throw new Error("no body");
    const lines: string[] = [];
    const decoder = new TextDecoder();
    void (async () => {
      for (;;) {
        const chunk = await reader.read().catch(() => ({ done: true, value: undefined }));
        if (chunk.done) return;
        lines.push(decoder.decode(chunk.value));
      }
    })();
    await vi.waitFor(() => expect(queries).toHaveLength(1));
    if (how === "stream cancelled") await reader.cancel();
    else browser.abort();
    const callsAtLeave = harness.web.calls.length;
    release();
    await new Promise((resolve) => setTimeout(resolve, 20));
    // Only the search that was already waiting answered; nothing after it.
    expect(queries).toHaveLength(1);
    expect(harness.web.calls.length).toBe(callsAtLeave + 1);
    expect(lines.join("")).not.toContain('"type":"result"');
    expect(consoleCalls()).toEqual([]);
  });

  it("keeps nothing between requests: the same business is researched again, to the same result", async () => {
    const harness = createDiscoverHarness(T02);
    const first = await send(harness, jsonInit(requestFor(T02)));
    const searches = harness.web.calls.length;
    const second = await send(harness, jsonInit(requestFor(T02)));
    expect(harness.web.calls.length).toBe(2 * searches);
    expect(second.lines).toEqual(first.lines);
  });
});

describe("logging", () => {
  it("logs nothing for a business researched within its limits", async () => {
    for (const name of ["t01-official-email", "t02-general-inbox", "t11-access-limited", "t13-conflicting-role"]) {
      const world = loadWebWorld(name);
      await send(createDiscoverHarness(world), jsonInit(requestFor(world)));
    }
    expect(consoleCalls()).toEqual([]);
  });

  it("logs only fixed translator_ai_discover_<code> lines, never the request or the result", async () => {
    const harness = createDiscoverHarness(T02);
    await send(harness, jsonInit("{"));
    await send(harness, jsonInit(JSON.stringify({ business: T02.business, recordId: "r-1" })));
    harness.deps.rateLimit = () => true;
    await send(harness, jsonInit(requestFor(T02)));
    expect(errorLogs()).toEqual(["translator_ai_discover_bad_request", "translator_ai_discover_bad_request", "translator_ai_discover_rate_limited"]);
    for (const call of consoleCalls()) expect(call).toMatch(/^error: translator_ai_discover_[a-z_]+$/);
  });

  it("logs upstream when every search call failed, and still sends the result", async () => {
    const failing: WebSearchCall = async () => ({ ok: false, code: "upstream" });
    const harness = createDiscoverHarness(T02, { webSearch: failing });
    const reply = await send(harness, jsonInit(requestFor(T02)));
    expect(reply.lines.at(-1)).toMatchObject({ type: "result" });
    expect(errorLogs()).toEqual(["translator_ai_discover_upstream"]);
  });

  it("no credits: one search, no retry, a no_credits error line and its log", async () => {
    const noCredits = vi.fn<WebSearchCall>(async () => ({ ok: false, code: "no_credits" }));
    const reply = await send(createDiscoverHarness(T02, { webSearch: noCredits }), jsonInit(requestFor(T02)));
    expect(reply.status).toBe(200);
    expect(reply.lines.at(-1)).toEqual({ type: "error", code: "no_credits", message: DISCOVER_ROUTE_TEXT.noCredits });
    expect(reply.lines.some((line) => line.type === "result")).toBe(false);
    expect(noCredits).toHaveBeenCalledTimes(1);
    expect(errorLogs()).toEqual(["translator_ai_discover_no_credits"]);
  });

  it("credits that run out part way: what the answered searches found is kept", async () => {
    const harness = createDiscoverHarness(T02);
    const fake = harness.web.webSearch;
    let calls = 0;
    harness.deps.webSearch = async (request) => (++calls === 1 ? fake(request) : { ok: false, code: "no_credits" });
    const reply = await send(harness, jsonInit(requestFor(T02)));
    expect(calls).toBeGreaterThan(1);
    expect(reply.lines.at(-1)).toMatchObject({ type: "result" });
    expect(errorLogs()).toEqual([]);
  });

  it("no credits: the run stops, and every business shows why", async () => {
    const noCredits = vi.fn<WebSearchCall>(async () => ({ ok: false, code: "no_credits" }));
    const harness = createDiscoverHarness(T02, { webSearch: noCredits });
    const rows = [1, 2, 3, 4, 5, 6].map((n) => rowFor(T02.business, `SYN-000${n}`, n));
    const shown = rows.map((row) => ({ recordId: row.record.normalized.recordId, rank: row.rank }));
    const actions: DiscoveryAction[] = [...rows.map((row) => ({ type: "toggle" as const, row, shown })), { type: "open-confirm", shown }, { type: "confirm", shown }];
    const state = await runDiscovery(harness, actions.reduce(discoveryReducer, initialDiscoveryState));
    // Only the businesses already searching (3 at once) ever asked.
    expect(noCredits.mock.calls.length).toBeLessThanOrEqual(DISCOVERY_LIMITS.run.businessesAtOnce);
    expect(Object.values(state.runs).map((entry) => statusView(entry).detail)).toEqual(Array(6).fill(DISCOVER_ROUTE_TEXT.noCredits));
  });

  it("logs cost_cap when research stopped at the cost cap", async () => {
    const harness = createDiscoverHarness(T02);
    const fake = harness.web.webSearch;
    // Each search reports a million input tokens: the first one spends the cap.
    harness.deps.webSearch = async (request) => {
      const result = await fake(request);
      return result.ok ? { ...result, usage: { inputTokens: 1_000_000, cachedInputTokens: 0, outputTokens: 0 } } : result;
    };
    const reply = await send(harness, jsonInit(requestFor(T02)));
    expect(reply.lines.at(-1)).toMatchObject({ type: "result", result: { reasonForStop: "cost_limit", limitsHit: ["cost"] } });
    expect(errorLogs()).toEqual(["translator_ai_discover_cost_cap"]);
  });

  it("logs timeout when the business ran out of time, and still sends what was found", async () => {
    vi.useFakeTimers();
    const harness = createDiscoverHarness(T02, { webSearch: () => new Promise(() => {}) });
    const pending = send(harness, jsonInit(requestFor(T02)));
    await vi.advanceTimersByTimeAsync(DISCOVERY_LIMITS.time.businessTimeoutMs + 1_000);
    const reply = await pending;
    expect(reply.lines.at(-1)).toMatchObject({ type: "result", result: { reasonForStop: "time_limit", limitsHit: ["time"] } });
    expect(errorLogs()).toEqual(["translator_ai_discover_timeout"]);
  });
});

describe("the harness", () => {
  it("records every request body and every streamed line", async () => {
    const harness = createDiscoverHarness(T02);
    const { status, lines } = await harness.discover(T02.business);
    await harness.settled();
    expect(status).toBe(200);
    expect(harness.bodies).toEqual([requestFor(T02)]);
    expect(harness.responses).toEqual([{ status: 200, contentType: "application/x-ndjson", cacheControl: "no-store", lines }]);
  });
});

describe("the route file", () => {
  const route = readFileSync(new URL("../../../app/api/translator/discover/route.ts", import.meta.url), "utf8");
  const handler = readFileSync(new URL("./handle-discover-request.ts", import.meta.url), "utf8");

  it("is thin: node runtime, dynamic, maxDuration above the business limit, and the handler", () => {
    expect(route).toContain('export const runtime = "nodejs";');
    expect(route).toContain('export const dynamic = "force-dynamic";');
    const maxDuration = Number(/export const maxDuration = (\d+);/.exec(route)?.[1]);
    expect(maxDuration * 1000).toBeGreaterThan(DISCOVERY_LIMITS.time.businessTimeoutMs);
    expect(route).toContain("handleDiscoverRequest(request, {");
    expect(route.split("\n").length).toBeLessThan(100);
  });

  it("never imports React, UI files or openai, and never reads process.env", () => {
    for (const source of [route, handler]) {
      expect(source).not.toMatch(/from\s+["'](react|openai)["']/);
      expect(source).not.toMatch(/\/ui\//);
      expect(source).not.toContain("process.env");
    }
    expect(handler).not.toMatch(/from\s+["'][^"']*(fetch-page|ai\/client|lib\/auth|next\/)[^"']*["']/);
  });
});
