/**
 * Capability: handle one request to `/api/translator/discover` (TR-65), from the admin check to the
 * last streamed line.
 * Input: the request, and its dependencies (admin check, on/off switch, web search, page fetcher,
 * rate limit, clock, model), passed in so tests need no module mocks. The route passes the real ones.
 * Output:
 * - a refused request: its status and one error line as JSON, `{ type: "error", code, message }`;
 * - otherwise `200`, `application/x-ndjson`, one JSON object per line: `progress` as each research
 *   step starts, then one `result` (the result envelope, checked), or one `error` when something
 *   fails after the stream started.
 * Every reply has `Cache-Control: no-store`.
 * The checks, in order: admin 401, same origin 403, switched on 503, JSON 400, size 413, shape 400,
 * rate limit 429. Then named research, the Next Best Option when needed, and the envelope. One
 * time limit covers the business: the Next Best Option gets only what named research left of it.
 * When the browser goes away (Stop, leaving the page: the stream is cancelled or the request
 * aborted), research stops at once, as at the time limit, so a stopped business stops costing, and
 * nothing more is sent or logged.
 * Privacy: one business per request; keeps nothing between requests; never logs the body, the
 * business, a query, a page or a result. The only log is `translator_ai_discover_<code>`.
 */
import { isCrossOrigin, isJson, noStoreJson, readTextWithLimit } from "../ai/http";
import { DISCOVERY_LIMITS } from "./limits";
import { findNextBestOption, type NextBestOption } from "./next-best-option";
import { DISCOVER_MAX_BODY_BYTES, discoverRequestSchema } from "./request-schema";
import { researchBusiness, type ResearchDeps } from "./research";
import { buildResultEnvelope } from "./result";
import { discoverLineSchema, RESEARCH_STAGES } from "./schema";
import type { DiscoverErrorCode, DiscoverLine, DiscoveryInput, PageFetcher, WebSearchCall } from "./types";

/** Requests one admin may make per rate-limit window (10 minutes, `src/lib/rate-limit.ts`): two full runs. */
export const DISCOVER_REQUESTS_PER_WINDOW = 2 * DISCOVERY_LIMITS.run.businessesPerRun;

/** Every message the route shows. Fixed text: no value from the request or the research. */
export const DISCOVER_ROUTE_TEXT = Object.freeze({
  signedOut: "Please log in as a JCA admin to find contacts.",
  forbidden: "This request isn't allowed.",
  unavailable: "Finding contacts is not available right now.",
  badRequest: "The request couldn't be read. Refresh the page and try again.",
  bodyTooLarge: "This request is too large. Refresh the page and try again.",
  rateLimited: "You've started a lot of contact searches. Wait a few minutes and try again.",
  /** Something on our side failed: a dependency threw, or the result didn't pass its check. */
  serverError: "Something went wrong on our side. Try again in a moment.",
});

export type DiscoverRouteDeps = {
  /** The logged-in admin, or null (logged out, or not on the admins list). */
  getAdmin: () => Promise<{ userId: string } | null>;
  /** Whether contact discovery is switched on (`ai/client.ts`). */
  discoveryEnabled: () => boolean;
  webSearch: WebSearchCall;
  fetchPage: PageFetcher;
  /** True when this admin is over the limit. Counts the request. */
  rateLimit: (userId: string) => boolean;
  /** The time now, ISO. Dates the labels, and measures the time named research used. */
  now: () => string;
  /** `discoveryModel()`: goes in the trace and sets the prices. */
  model: string;
  /** Tests only: the wait between requests to one site (research's real wait otherwise). */
  wait?: ResearchDeps["wait"];
  /** Tests only: a reserved free-mail test domain (T09). */
  freeMailDomains?: ResearchDeps["freeMailDomains"];
};

/** Codes that may be logged. Nothing else is ever written to the console. */
type LogCode = "bad_request" | "rate_limited" | "timeout" | "cost_cap" | "upstream" | "server_error";

/**
 * Writes `translator_ai_discover_<code>`. One string literal per code, never built from a value,
 * so the static test (`__tests__/phase2-safety/guardrails.test.ts`) can prove nothing else is logged.
 */
function logCode(code: LogCode): void {
  switch (code) {
    case "bad_request":
      console.error("translator_ai_discover_bad_request");
      return;
    case "rate_limited":
      console.error("translator_ai_discover_rate_limited");
      return;
    case "timeout":
      console.error("translator_ai_discover_timeout");
      return;
    case "cost_cap":
      console.error("translator_ai_discover_cost_cap");
      return;
    case "upstream":
      console.error("translator_ai_discover_upstream");
      return;
    case "server_error":
      console.error("translator_ai_discover_server_error");
      return;
  }
}

/** Each refusal's status and message. */
const REFUSAL: Readonly<Record<DiscoverErrorCode, [number, string]>> = Object.freeze({
  unauthorized: [401, DISCOVER_ROUTE_TEXT.signedOut],
  forbidden: [403, DISCOVER_ROUTE_TEXT.forbidden],
  unavailable: [503, DISCOVER_ROUTE_TEXT.unavailable],
  bad_request: [400, DISCOVER_ROUTE_TEXT.badRequest],
  too_large: [413, DISCOVER_ROUTE_TEXT.bodyTooLarge],
  rate_limited: [429, DISCOVER_ROUTE_TEXT.rateLimited],
  server_error: [500, DISCOVER_ROUTE_TEXT.serverError],
});

const errorLine = (code: DiscoverErrorCode): DiscoverLine => ({ type: "error", code, message: REFUSAL[code][1] });

/** A refused request: its status and one error line, as JSON. */
const refuse = (code: DiscoverErrorCode) => noStoreJson(errorLine(code), REFUSAL[code][0]);

export async function handleDiscoverRequest(request: Request, deps: DiscoverRouteDeps): Promise<Response> {
  try {
    return await handle(request, deps);
  } catch {
    // A dependency threw before the stream started (the admin check, the switch or the rate limit;
    // for example the Supabase settings are missing). Still JSON and `no-store`, never the
    // framework's error page, and never the error's message (it could quote the request).
    logCode("server_error");
    return refuse("server_error");
  }
}

/** Every check in order, then the stream. `handleDiscoverRequest()` catches what this throws. */
async function handle(request: Request, deps: DiscoverRouteDeps): Promise<Response> {
  const admin = await deps.getAdmin();
  if (!admin) return refuse("unauthorized");
  if (isCrossOrigin(request)) return refuse("forbidden");
  if (!deps.discoveryEnabled()) return refuse("unavailable");

  if (!isJson(request)) {
    logCode("bad_request");
    return refuse("bad_request");
  }
  if (Number(request.headers.get("content-length")) > DISCOVER_MAX_BODY_BYTES) return refuse("too_large");

  let body: unknown;
  try {
    const text = await readTextWithLimit(request, DISCOVER_MAX_BODY_BYTES);
    if (text === null) return refuse("too_large");
    body = JSON.parse(text);
  } catch {
    logCode("bad_request");
    return refuse("bad_request");
  }

  const parsed = discoverRequestSchema.safeParse(body);
  if (!parsed.success) {
    logCode("bad_request");
    return refuse("bad_request");
  }

  if (deps.rateLimit(admin.userId)) {
    logCode("rate_limited");
    return refuse("rate_limited");
  }

  return new Response(streamResearch(parsed.data.business, deps, request.signal), {
    status: 200,
    headers: { "Content-Type": "application/x-ndjson", "Cache-Control": "no-store" },
  });
}

/**
 * The stream: progress lines while research runs, then one result line or one error line. The
 * browser going away (`cancel()`, or `requestSignal` aborted) stops research through `gone`.
 */
function streamResearch(business: DiscoveryInput, deps: DiscoverRouteDeps, requestSignal?: AbortSignal): ReadableStream<Uint8Array> {
  const encoder = new TextEncoder();
  const gone = new AbortController();
  const leave = () => gone.abort();
  requestSignal?.addEventListener("abort", leave, { once: true });
  if (requestSignal?.aborted) leave();
  let open = true;
  return new ReadableStream<Uint8Array>({
    async start(controller) {
      const send = (line: DiscoverLine) => {
        // A browser that went away can't be written to.
        if (!open || gone.signal.aborted) return;
        try {
          controller.enqueue(encoder.encode(`${JSON.stringify(line)}\n`));
        } catch {
          open = false;
          leave();
        }
      };
      try {
        const line = await research(business, deps, send, gone.signal);
        if (line !== null) send(line);
      } catch {
        if (!gone.signal.aborted) {
          logCode("server_error");
          send(errorLine("server_error"));
        }
      } finally {
        requestSignal?.removeEventListener("abort", leave);
      }
      if (open && !gone.signal.aborted) controller.close();
    },
    cancel() {
      open = false;
      leave();
    },
  });
}

/**
 * Named research, the Next Best Option when needed, then the checked result line. Logs a limit's
 * code. Null when the browser went away (`signal`): nobody is left to read a result.
 */
async function research(
  business: DiscoveryInput,
  deps: DiscoverRouteDeps,
  send: (line: DiscoverLine) => void,
  signal: AbortSignal,
): Promise<DiscoverLine | null> {
  const researchDeps: ResearchDeps = {
    webSearch: deps.webSearch,
    fetchPage: deps.fetchPage,
    now: deps.now,
    model: deps.model,
    wait: deps.wait,
    freeMailDomains: deps.freeMailDomains,
    signal,
  };
  const started = Date.parse(deps.now());
  const named = await researchBusiness(business, {
    ...researchDeps,
    onProgress: ({ stage, stepNumber }) => send({ type: "progress", step: stepNumber, of: RESEARCH_STAGES.length, stage }),
  });

  if (signal.aborted) return null;

  // One time limit for the whole business: the Next Best Option gets what named research left.
  const left = DISCOVERY_LIMITS.time.businessTimeoutMs - Math.max(0, Date.parse(deps.now()) - started);
  const nextBest: NextBestOption | null = left > 0 ? await findNextBestOption(business, named, { ...researchDeps, limits: { timeMs: left } }) : null;
  if (signal.aborted) return null;

  const envelope = buildResultEnvelope(named, nextBest, { input: business, now: deps.now() });
  const line = discoverLineSchema.parse({ type: "result", result: envelope });

  const limits = envelope.limitsHit;
  const searches = envelope.trace.filter((entry) => entry.query !== null);
  if (limits.includes("time")) logCode("timeout");
  else if (limits.includes("cost")) logCode("cost_cap");
  else if (searches.length > 0 && searches.every((entry) => entry.outcome === "failed")) logCode("upstream");
  return line;
}
