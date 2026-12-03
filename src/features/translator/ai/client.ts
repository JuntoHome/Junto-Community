import "server-only";

/**
 * The OpenAI client for the Translator's AI. Server only: the build fails if browser code
 * imports this file. It is the only Translator file that imports `openai` or reads `process.env`.
 * Privacy: sends what the capability gives it and asks OpenAI not to store the response
 * (`store: false`). Never logs, and never returns an error's message: it can quote what was sent.
 */
import OpenAI, { APIConnectionTimeoutError } from "openai";
import { AI_ATTEMPT_TIMEOUT_MS } from "./guardrails";
import type { AiCall, AiFormat } from "./types";

/**
 * gpt-4.1 since prompt 2.1. In side-by-side runs of the same seven synthetic conversations (live,
 * 2026-12-01) it followed the conversation rules far better than gpt-4.1-mini: one question per
 * message, no recaps or extra questions, a clean "ready" ending, and the right answer when asked to
 * put a city first. It was also faster (about 1 to 2 seconds a reply against 2 to 4), and it never
 * put its reply in the "refusal" field, which gpt-4.1-mini did about once in 15 calls (the patron
 * then saw "The AI didn't respond"). It costs about five times as much per token: a few cents per
 * chat. Before that, gpt-4.1-mini (prompt 2.0) and gpt-4o-mini. `OPENAI_MODEL` still overrides it.
 */
const DEFAULT_MODEL = "gpt-4.1";

/** True when Chat with AI may run: the key is set and `TRANSLATOR_AI` isn't "off". */
export function aiEnabled(): boolean {
  const hasKey = Boolean(process.env.OPENAI_API_KEY?.trim());
  const switchedOff = process.env.TRANSLATOR_AI?.trim().toLowerCase() === "off";
  return hasKey && !switchedOff;
}

/**
 * Whether the TR-50 failure simulation (`?aiFail=1`) may run: on Vercel previews and in
 * development (`VERCEL_ENV` "preview" or "development"), and locally when `VERCEL_ENV` is unset
 * and `NODE_ENV` isn't "production". Never in production. `VERCEL_ENV`, not `NODE_ENV`, because
 * Vercel builds previews in production mode.
 */
export function aiFailureSimulationAllowed(): boolean {
  const vercelEnv = process.env.VERCEL_ENV?.trim();
  if (vercelEnv === "production") return false;
  if (vercelEnv === "preview" || vercelEnv === "development") return true;
  if (vercelEnv) return false;
  return process.env.NODE_ENV !== "production";
}

/** The model to use: `OPENAI_MODEL`, or gpt-4.1 when it is empty. */
export function aiModel(): string {
  return process.env.OPENAI_MODEL?.trim() || DEFAULT_MODEL;
}

/**
 * The Responses API's `text` option for a format: nothing for plain text, or strict structured
 * output with the transport schema (TR-42).
 */
function textOption(format: AiFormat) {
  if (format === "text") return {};
  return {
    text: {
      format: {
        type: "json_schema" as const,
        name: format.name,
        schema: format.schema as Record<string, unknown>,
        strict: true,
      },
    },
  };
}

/** True when the model refused to answer (a `refusal` part instead of text). */
const refused = (output: unknown): boolean =>
  Array.isArray(output) &&
  output.some(
    (item) =>
      Array.isArray(item?.content) && item.content.some((part: { type?: unknown }) => part?.type === "refusal"),
  );

/**
 * The real AiCall. One request, no retries (the SDK's default 2 retries would turn the
 * 12-second attempt limit into more than half a minute). Never throws: a timeout, an API error,
 * a refusal or an empty reply becomes `{ ok: false, code }`.
 */
export function createOpenAiCall(): AiCall {
  return async ({ instructions, messages, format }) => {
    try {
      const client = new OpenAI({ apiKey: process.env.OPENAI_API_KEY, timeout: AI_ATTEMPT_TIMEOUT_MS, maxRetries: 0 });
      const response = await client.responses.create({
        model: aiModel(),
        instructions,
        input: messages.map(({ role, content }) => ({ role, content })),
        store: false,
        ...textOption(format),
      });
      if (refused(response.output)) return { ok: false, code: "empty" };
      const value = response.output_text?.trim() ?? "";
      return value ? { ok: true, value } : { ok: false, code: "empty" };
    } catch (error) {
      return { ok: false, code: error instanceof APIConnectionTimeoutError ? "timeout" : "upstream" };
    }
  };
}
