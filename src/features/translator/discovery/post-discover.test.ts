import { describe, expect, it, vi } from "vitest";
import { createDiscoverHarness } from "../__fixtures__/discover-harness";
import { EMPTY_SEARCH_REPLY, loadWebWorld } from "../__fixtures__/fake-web";
import { fullRsRecord } from "../__fixtures__/rs-row";
import type { FetchFn } from "../ai/post-ai";
import type { Text } from "../normalize/types";
import {
  buildDiscoverRequest,
  type DiscoveryAction,
  discoveryReducer,
  type DiscoveryState,
  discoverOutcome,
  initialDiscoveryState,
  nextToStart,
  type ShownRow,
  type TickableRow,
} from "./discovery-session";
import { DISCOVER_ROUTE, type DiscoveryProgress, postDiscover } from "./post-discover";
import type { DiscoverRequest } from "./request-schema";
import type { ResultEnvelope, WebSearchCall } from "./types";

const T01 = loadWebWorld("t01-official-email");
const REQUEST: DiscoverRequest = { business: T01.business };

/** A real result envelope, from the route on the fake web. */
async function realResult(): Promise<ResultEnvelope> {
  const { lines } = await createDiscoverHarness(T01).discover(T01.business);
  return (lines.at(-1) as { result: ResultEnvelope }).result;
}

const encoder = new TextEncoder();

/** A `fetch` that answers with `status` and a body streamed in exactly these chunks. */
function streaming(chunks: readonly string[], status = 200): FetchFn & { calls: [string, RequestInit][] } {
  const calls: [string, RequestInit][] = [];
  const fn = (async (url: string, init: RequestInit) => {
    calls.push([url, init]);
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        for (const chunk of chunks) controller.enqueue(encoder.encode(chunk));
        controller.close();
      },
    });
    return new Response(body, { status, headers: { "Content-Type": status === 200 ? "application/x-ndjson" : "application/json" } });
  }) as FetchFn & { calls: [string, RequestInit][] };
  fn.calls = calls;
  return fn;
}

const line = (value: unknown) => `${JSON.stringify(value)}\n`;
const progress = (step: number, stage: string) => ({ type: "progress", step, of: 6, stage });

/** Runs `postDiscover()` and keeps every progress line. */
async function run(fetchFn: FetchFn, signal = new AbortController().signal) {
  const seen: DiscoveryProgress[] = [];
  const outcome = await postDiscover(fetchFn, REQUEST, signal, (p) => seen.push(p));
  return { outcome, seen };
}

describe("postDiscover: the request", () => {
  it("posts exactly the request as JSON to the discovery route", async () => {
    const result = await realResult();
    const fetchFn = streaming([line({ type: "result", result })]);
    await run(fetchFn);
    expect(fetchFn.calls).toHaveLength(1);
    const [url, init] = fetchFn.calls[0];
    expect(url).toBe(DISCOVER_ROUTE);
    expect(init.method).toBe("POST");
    expect(new Headers(init.headers).get("content-type")).toBe("application/json");
    expect(JSON.parse(String(init.body))).toEqual(REQUEST);
  });
});

describe("postDiscover: reading the stream", () => {
  it("reads progress lines and the result line, even split across chunks", async () => {
    const result = await realResult();
    const text = line(progress(1, "website")) + line(progress(2, "email_trail")) + line({ type: "result", result });
    // Cut into 7-byte pieces, so every line is split, some in the middle of a character's escape.
    const chunks = text.match(/[\s\S]{1,7}/g) as string[];
    const { outcome, seen } = await run(streaming(chunks));
    expect(seen).toEqual([
      { step: 1, of: 6, stage: "website" },
      { step: 2, of: 6, stage: "email_trail" },
    ]);
    expect(outcome).toEqual({ kind: "ok", result });
  });

  it("reads a last line without its newline", async () => {
    const result = await realResult();
    const { outcome } = await run(streaming([JSON.stringify({ type: "result", result })]));
    expect(outcome).toEqual({ kind: "ok", result });
  });

  it("a multi-byte character split across chunks is read correctly", async () => {
    const result = { ...(await realResult()), explanation: "Café found." };
    const bytes = encoder.encode(line({ type: "result", result }));
    const at = bytes.indexOf(0xc3) + 1;
    const fetchFn: FetchFn = async () =>
      new Response(
        new ReadableStream<Uint8Array>({
          start(controller) {
            controller.enqueue(bytes.slice(0, at));
            controller.enqueue(bytes.slice(at));
            controller.close();
          },
        }),
        { status: 200 },
      );
    const { outcome } = await run(fetchFn);
    expect(outcome).toMatchObject({ kind: "ok", result: { explanation: "Café found." } });
  });

  it("an error line ends the request as server-error with the route's message", async () => {
    const { outcome, seen } = await run(
      streaming([
        line(progress(1, "website")),
        line({ type: "error", code: "server_error", message: "Something went wrong on our side. Try again in a moment." }),
      ]),
    );
    expect(seen).toHaveLength(1);
    expect(outcome).toEqual({ kind: "server-error", error: "Something went wrong on our side. Try again in a moment." });
  });

  it("stops reading at the result: a line after it is never used", async () => {
    const result = await realResult();
    const { outcome, seen } = await run(streaming([line({ type: "result", result }), line(progress(3, "business_profiles"))]));
    expect(outcome.kind).toBe("ok");
    expect(seen).toEqual([]);
  });

  it("a line that isn't JSON, a line that fails the schema, or a bad result gives bad-reply", async () => {
    const result = await realResult();
    const bad = [
      "not json\n",
      line({ type: "progress", step: 9, of: 6, stage: "website" }),
      line({ type: "progress", step: 1, of: 6, stage: "website", extra: true }),
      line({ type: "result", result: { ...result, costUsd: -1 } }),
      line({ type: "result", result: { ...result, primaryRouteId: "route-99" } }),
      line({ type: "surprise" }),
    ];
    for (const text of bad) expect((await run(streaming([text]))).outcome).toEqual({ kind: "bad-reply", error: null });
  });

  it("a stream that ends without a result is network (the connection was cut)", async () => {
    const { outcome, seen } = await run(streaming([line(progress(1, "website"))]));
    expect(seen).toHaveLength(1);
    expect(outcome).toEqual({ kind: "network", error: null });
  });

  it("a stream that breaks is network", async () => {
    const fetchFn: FetchFn = async () =>
      new Response(
        new ReadableStream<Uint8Array>({
          start(controller) {
            controller.enqueue(encoder.encode(line(progress(1, "website"))));
            controller.error(new Error("connection reset"));
          },
        }),
        { status: 200 },
      );
    expect((await run(fetchFn)).outcome).toEqual({ kind: "network", error: null });
  });
});

describe("postDiscover: HTTP failures", () => {
  const refused = (status: number, code: string, message: string) => streaming([JSON.stringify({ type: "error", code, message })], status);

  it.each([
    [401, "unauthorized", "session-expired"],
    [503, "unavailable", "unavailable"],
    [429, "rate_limited", "rate-limited"],
    [400, "bad_request", "bad-request"],
    [403, "forbidden", "bad-request"],
    [413, "too_large", "bad-request"],
    [500, "server_error", "server-error"],
  ])("%i is %s's %s, with the route's message", async (status, code, kind) => {
    const { outcome } = await run(refused(status, code, "The route's own words."));
    expect(outcome).toEqual({ kind, error: "The route's own words." });
  });

  it("a status with a body that isn't an error line keeps its kind, without a message", async () => {
    expect((await run(streaming(["<html>Bad gateway</html>"], 502))).outcome).toEqual({ kind: "server-error", error: null });
    expect((await run(streaming(["{}"], 401))).outcome).toEqual({ kind: "session-expired", error: null });
  });

  it("a rejected fetch is network", async () => {
    const fetchFn: FetchFn = async () => {
      throw new TypeError("Failed to fetch");
    };
    expect((await run(fetchFn)).outcome).toEqual({ kind: "network", error: null });
  });
});

describe("postDiscover: abort", () => {
  it("aborted before the response", async () => {
    const controller = new AbortController();
    const fetchFn: FetchFn = (_url, init) =>
      new Promise((_resolve, reject) => init.signal?.addEventListener("abort", () => reject(new DOMException("Aborted", "AbortError"))));
    const pending = run(fetchFn, controller.signal);
    controller.abort();
    expect((await pending).outcome).toEqual({ kind: "aborted" });
  });

  it("aborted while the stream is waiting: no more progress, and aborted", async () => {
    const controller = new AbortController();
    let push: ((text: string) => void) | null = null;
    const fetchFn: FetchFn = async () =>
      new Response(
        new ReadableStream<Uint8Array>({
          start(stream) {
            push = (text) => stream.enqueue(encoder.encode(text));
          },
        }),
        { status: 200 },
      );
    const pending = run(fetchFn, controller.signal);
    await vi.waitFor(() => expect(push).not.toBeNull());
    (push as unknown as (text: string) => void)(line(progress(1, "website")));
    await new Promise((resolve) => setTimeout(resolve, 0));
    controller.abort();
    const { outcome, seen } = await pending;
    expect(outcome).toEqual({ kind: "aborted" });
    expect(seen).toHaveLength(1);
  });

  it("aborted after a refused response: aborted, not its failure", async () => {
    const controller = new AbortController();
    const fetchFn: FetchFn = async () => {
      controller.abort();
      return new Response(JSON.stringify({ type: "error", code: "unavailable", message: "x" }), { status: 503 });
    };
    expect((await run(fetchFn, controller.signal)).outcome).toEqual({ kind: "aborted" });
  });
});

describe("through the discovery harness: the browser and the real route together", () => {
  const known = (value: string): Text => ({ known: true, original: value, value });

  /** Invented Reference Solutions rows, each with its own record ID and company. */
  const rows: TickableRow[] = Array.from({ length: 6 }, (_, index) => {
    const base = fullRsRecord().normalized;
    const n = index + 1;
    return { rank: n, record: { normalized: { ...base, recordId: `9000000${n}`, company: known(`Synthetic Fixture Co ${n}`) } } };
  });
  const shown: ShownRow[] = rows.map((r) => ({ recordId: r.record.normalized.recordId, rank: r.rank }));

  /** A web where every search finds nothing, so research runs every step without a scripted query. */
  const nothingFound: WebSearchCall = async (request) => ({
    ok: true,
    raw: JSON.stringify(EMPTY_SEARCH_REPLY),
    searchesUsed: 1,
    queriesRun: [request.query],
    sources: [],
    usage: { inputTokens: 0, cachedInputTokens: 0, outputTokens: 0 },
  });

  /** Does what `useDiscovery()` does: starts `nextToStart()`'s business, up to three at once, until the run ends. */
  async function runAll(harness: ReturnType<typeof createDiscoverHarness>, start: DiscoveryState) {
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

  it("privacy: ticking 3 rows sends exactly 3 requests, each with only the 6 fields; the unticked rows send nothing", async () => {
    const harness = createDiscoverHarness(T01, { webSearch: nothingFound });
    let state = initialDiscoveryState;
    for (const r of [rows[4], rows[0], rows[2]]) state = discoveryReducer(state, { type: "toggle", row: r, shown });
    state = discoveryReducer(state, { type: "open-confirm", shown });
    state = discoveryReducer(state, { type: "confirm", shown });

    state = await runAll(harness, state);
    await harness.settled();

    expect(harness.bodies).toHaveLength(3);
    const sent = harness.bodies.map((body) => JSON.parse(body) as DiscoverRequest);
    for (const body of sent) {
      expect(Object.keys(body)).toEqual(["business"]);
      expect(Object.keys(body.business).sort()).toEqual(["city", "company", "contactName", "contactTitle", "state", "website"]);
    }
    // In rank order, and exactly what buildDiscoverRequest() makes of each ticked row.
    expect(sent).toEqual([rows[0], rows[2], rows[4]].map((r) => buildDiscoverRequest(r)));
    const all = harness.bodies.join("\n");
    for (const r of rows) expect(all).not.toContain(r.record.normalized.recordId);
    for (const r of [rows[1], rows[3], rows[5]])
      expect(all).not.toContain(r.record.normalized.company.known && r.record.normalized.company.value);

    // Every response was a stream with progress, then one result, and each row got it.
    expect(harness.responses.map((response) => response.status)).toEqual([200, 200, 200]);
    for (const id of ["90000001", "90000003", "90000005"]) expect(state.runs[id].status).toBe("done");
    for (const id of ["90000002", "90000004", "90000006"]) expect(state.runs[id]).toBeUndefined();
  });

  it("a refused request (discovery switched off) stops the queue: one request, the rest not sent", async () => {
    const harness = createDiscoverHarness(T01, { webSearch: nothingFound, discoveryEnabled: () => false });
    let state = initialDiscoveryState;
    for (const r of rows.slice(0, 4)) state = discoveryReducer(state, { type: "toggle", row: r, shown });
    state = discoveryReducer(discoveryReducer(state, { type: "open-confirm", shown }), { type: "confirm", shown });
    state = await runAll(harness, state);
    // Three start at once; each is refused with 503, and none queued after them is sent.
    expect(harness.bodies).toHaveLength(3);
    for (const id of ["90000001", "90000002", "90000003", "90000004"]) {
      expect(state.runs[id]).toMatchObject({ status: "failed", message: "Finding contacts is not available right now." });
    }
  });
});
