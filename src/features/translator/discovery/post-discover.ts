/**
 * Capability: send one business to `/api/translator/discover` and say what happened (TR-66), the
 * same way `ai/post-ai.ts` does for the AI route. The hook calls `postDiscover()`; tests pass a
 * fake `fetchFn` or the discovery harness's.
 * Input: a `fetch`-like function, the request (`buildDiscoverRequest()`: exactly `{ business }`),
 * the request's AbortSignal, and a callback for each progress line.
 * Output: a `PostDiscoverResult`: the result envelope, or the kind of failure and the route's own
 * message when it sent one, or `aborted`.
 * - **The stream.** A `200` is NDJSON: one JSON object per line. Lines are read as they arrive and
 *   may be split across chunks. Each line is checked with `discoverLineSchema` before it is used,
 *   and a result line's envelope with `resultEnvelopeSchema` (inside that schema). `progress` lines
 *   go to `onProgress`; the first `result` or `error` line ends the request.
 * - **Failures.** `401` session-expired, `503` unavailable, `429` rate-limited, `400`, `403` and
 *   `413` bad-request, any other status server-error (each with the route's message when its one
 *   error line has one); an error line in the stream is no-credits (`no_credits`) or server-error; a line that isn't JSON or
 *   fails the schema is bad-reply; a rejected `fetch`, a broken stream, or a stream that ends
 *   without a result is network; anything after our own abort is aborted.
 * Privacy: sends the request as it is given and nothing else. Never stores or logs anything.
 * This module is pure (no React; the network only through the `fetchFn` it is given).
 */
import type { FetchFn } from "../ai/post-ai";
import type { DiscoverRequest } from "./request-schema";
import { discoverLineSchema } from "./schema";
import type { ResearchStage, ResultEnvelope } from "./types";

/** The route. The only place the browser sends a business for contact discovery. */
export const DISCOVER_ROUTE = "/api/translator/discover";

/**
 * Why a request gave no result.
 * - `session-expired` (`401`), `unavailable` (`503`), `rate-limited` (`429`), `bad-request`
 *   (`400`, `403`, `413`), `server-error` (any other status, or an error line in the stream).
 * - `no-credits`: the OpenAI account has none left (a `no_credits` error line, or `402`).
 * - `bad-reply`: a line that isn't JSON or doesn't pass the schema, the result included.
 * - `network`: no response, the stream broke, or it ended without a result.
 */
export type DiscoverFailureKind =
  "session-expired" | "unavailable" | "rate-limited" | "bad-request" | "no-credits" | "server-error" | "bad-reply" | "network";

export type PostDiscoverResult =
  | { kind: "ok"; result: ResultEnvelope }
  | { kind: DiscoverFailureKind; error: string | null }
  /** We aborted it (Stop, Start over, the page left). Ignored. */
  | { kind: "aborted" };

/** One progress line: "step 2 of 6", with its stage. */
export type DiscoveryProgress = { step: number; of: number; stage: ResearchStage };

const ABORTED: PostDiscoverResult = { kind: "aborted" };
const NETWORK: PostDiscoverResult = { kind: "network", error: null };
const BAD_REPLY: PostDiscoverResult = { kind: "bad-reply", error: null };

/** The kind for a status that isn't `200`. */
function kindForStatus(status: number): DiscoverFailureKind {
  if (status === 401) return "session-expired";
  if (status === 402) return "no-credits";
  if (status === 503) return "unavailable";
  if (status === 429) return "rate-limited";
  if (status === 400 || status === 403 || status === 413) return "bad-request";
  return "server-error";
}

/** The message of a refused request's one error line, or null when the body isn't one. */
function refusalMessage(text: string): string | null {
  try {
    const line = discoverLineSchema.safeParse(JSON.parse(text));
    return line.success && line.data.type === "error" ? line.data.message : null;
  } catch {
    return null;
  }
}

/** One line of the stream: null to keep reading (a progress line, or a blank one), or the outcome. */
function readLine(text: string, onProgress: (progress: DiscoveryProgress) => void): PostDiscoverResult | null {
  if (text.trim() === "") return null;
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    return BAD_REPLY;
  }
  const line = discoverLineSchema.safeParse(json);
  if (!line.success) return BAD_REPLY;
  switch (line.data.type) {
    case "progress":
      onProgress({ step: line.data.step, of: line.data.of, stage: line.data.stage });
      return null;
    case "result":
      return { kind: "ok", result: line.data.result };
    case "error":
      return { kind: line.data.code === "no_credits" ? "no-credits" : "server-error", error: line.data.message };
  }
}

/** Reads the NDJSON body line by line until a result or an error line, or the end of the stream. */
async function readStream(
  body: ReadableStream<Uint8Array>,
  signal: AbortSignal,
  onProgress: (progress: DiscoveryProgress) => void,
): Promise<PostDiscoverResult> {
  const reader = body.getReader();
  // Our abort ends a read that is waiting, even when the response doesn't follow the signal.
  const cancel = () => void reader.cancel().catch(() => {});
  signal.addEventListener("abort", cancel, { once: true });
  const decoder = new TextDecoder();
  let buffer = "";
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (signal.aborted) return ABORTED;
      buffer += done ? decoder.decode() : decoder.decode(value, { stream: true });
      const lines = buffer.split("\n");
      // The last piece is a line still arriving, unless the stream ended.
      buffer = done ? "" : (lines.pop() as string);
      for (const line of lines) {
        const outcome = readLine(line, onProgress);
        if (outcome !== null) {
          cancel();
          return outcome;
        }
      }
      // Ended without a result: the connection was cut.
      if (done) return NETWORK;
    }
  } catch {
    return signal.aborted ? ABORTED : NETWORK;
  } finally {
    signal.removeEventListener("abort", cancel);
  }
}

/**
 * Posts `request` as JSON to the route, reads its stream and classifies the outcome (see the
 * header). Calls `onProgress` for each progress line, never after the outcome.
 */
export async function postDiscover(
  fetchFn: FetchFn,
  request: DiscoverRequest,
  signal: AbortSignal,
  onProgress: (progress: DiscoveryProgress) => void,
): Promise<PostDiscoverResult> {
  let response: Response;
  try {
    response = await fetchFn(DISCOVER_ROUTE, {
      method: "POST",
      // The route reads JSON only and refuses anything else with a 400.
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(request),
      signal,
    });
  } catch {
    return signal.aborted ? ABORTED : NETWORK;
  }
  if (signal.aborted) return ABORTED;

  if (response.status !== 200) {
    let text = "";
    try {
      text = await response.text();
    } catch {
      if (signal.aborted) return ABORTED;
    }
    if (signal.aborted) return ABORTED;
    return { kind: kindForStatus(response.status), error: refusalMessage(text) };
  }

  if (response.body === null) return NETWORK;
  return readStream(response.body, signal, onProgress);
}
