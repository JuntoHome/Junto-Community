/**
 * The HTTP helpers both Translator routes share: Phase 2's AI route (`handle-request.ts`) and
 * contact discovery's route (`discovery/handle-discover-request.ts`, TR-65). Moved here from
 * `handle-request.ts` unchanged, so there is one copy of each check.
 * Privacy: reads headers and the body's bytes only to check them. Never logs or keeps anything.
 * This module is pure (web standard `Request` and `Response` only, no React, no Next.js).
 */

/** A JSON reply that is never cached: every Translator route answers with this. */
export const noStoreJson = (body: unknown, status: number) =>
  Response.json(body, { status, headers: { "Cache-Control": "no-store" } });

/** True when the request carries an Origin header from another site. */
export function isCrossOrigin(request: Request): boolean {
  const origin = request.headers.get("origin");
  if (origin === null) return false;
  const host = request.headers.get("x-forwarded-host") ?? request.headers.get("host") ?? new URL(request.url).host;
  try {
    return new URL(origin).host !== host;
  } catch {
    return true; // "null" or garbage
  }
}

/** True when the body is declared as JSON (`application/json`, any parameters). */
export const isJson = (request: Request) =>
  request.headers.get("content-type")?.split(";")[0].trim().toLowerCase() === "application/json";

/** The body as text, or null when it is over `maxBytes`. Stops reading as soon as it is. */
export async function readTextWithLimit(request: Request, maxBytes: number): Promise<string | null> {
  if (!request.body) return "";
  const reader = request.body.getReader();
  const decoder = new TextDecoder();
  let size = 0;
  let text = "";
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return text + decoder.decode();
    size += value.byteLength;
    if (size > maxBytes) {
      await reader.cancel();
      return null;
    }
    text += decoder.decode(value, { stream: true });
  }
}
