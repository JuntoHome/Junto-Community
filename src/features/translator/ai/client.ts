import "server-only";

/**
 * The OpenAI client for the Translator's AI. Server only: the build fails if browser code
 * imports this file. It is the only Translator file that imports `openai` or reads `process.env`.
 * Privacy: sends what the capability gives it and asks OpenAI not to store the response
 * (`store: false`). Never logs, and never returns an error's message: it can quote what was sent.
 * Phase 3 (TR-62) adds contact discovery's switch, model and web search call next to the Phase 2
 * call, which doesn't change.
 */
import OpenAI, { APIConnectionTimeoutError } from "openai";
import { DISCOVERY_LIMITS } from "../discovery/limits";
import { RESEARCH_REPLY_FORMAT_NAME, researchReplyJsonSchema } from "../discovery/reply-schema";
import type { WebSearchCall, WebSearchRequest, WebSearchResult, WebSearchUsage } from "../discovery/types";
import { AI_ATTEMPT_TIMEOUT_MS } from "./guardrails";
import type { AiCall, AiErrorCode, AiFormat } from "./types";

/**
 * gpt-6-luna since 2026-12-30. OpenAI shuts down gpt-4.1 and gpt-4.1-mini on 2027-01-14 and names
 * gpt-6-luna as the replacement for both (developers.openai.com/api/docs/deprecations). Not yet
 * compared live with the seven conversations below: the OpenAI account had no credits that day.
 *
 * Before: gpt-4.1 since prompt 2.1. In side-by-side runs of the same seven synthetic conversations (live,
 * 2026-12-01) it followed the conversation rules far better than gpt-4.1-mini: one question per
 * message, no recaps or extra questions, a clean "ready" ending, and the right answer when asked to
 * put a city first. It was also faster (about 1 to 2 seconds a reply against 2 to 4), and it never
 * put its reply in the "refusal" field, which gpt-4.1-mini did about once in 15 calls (the patron
 * then saw "The AI didn't respond"). It costs about five times as much per token: a few cents per
 * chat. Before that, gpt-4.1-mini (prompt 2.0) and gpt-4o-mini. `OPENAI_MODEL` still overrides it.
 */
const DEFAULT_MODEL = "gpt-6-luna";

/**
 * gpt-6-luna reasons at "medium" unless told otherwise, which is slow for a chat with a 12-second
 * limit per attempt. OpenAI's guide for moving from GPT-4.x says to start with "none". Sent for the
 * default model only: a model chosen with `OPENAI_MODEL` may refuse the setting.
 */
const DEFAULT_MODEL_REASONING = { reasoning: { effort: "none" as const } };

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

/**
 * True unless `TRANSLATOR_FILE_GATE` is "off" (any case, trimmed). Off: the file gate
 * (`import/file-gate.ts`) accepts any workbook, not only the allowlisted synthetic ones, so a
 * client can test with their own files. Set it only on a test deployment, with the project
 * lead's approval. Read here because this is the only Translator file that reads the environment.
 */
export function fileGateEnabled(): boolean {
  return process.env.TRANSLATOR_FILE_GATE?.trim().toLowerCase() !== "off";
}

/** The model to use: `OPENAI_MODEL`, or gpt-6-luna when it is empty. */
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
 * OpenAI's code when the account's credits are used up (developers.openai.com/api/docs/guides/error-codes).
 * It comes as a 429, as rate and spending limits do, so only the code tells them apart.
 */
const NO_CREDITS_CODE = "credit_balance_exhausted";

/** The fixed code for an error the SDK threw. Reads the error's type and code, never its message. */
function errorCode(error: unknown): AiErrorCode {
  if (error instanceof APIConnectionTimeoutError) return "timeout";
  return isRecord(error) && error.code === NO_CREDITS_CODE ? "no_credits" : "upstream";
}

/**
 * The real AiCall. One request, no retries (the SDK's default 2 retries would turn the
 * 12-second attempt limit into more than half a minute). Never throws: a timeout, an API error,
 * a refusal or an empty reply becomes `{ ok: false, code }`.
 */
export function createOpenAiCall(): AiCall {
  return async ({ instructions, messages, format }) => {
    try {
      const client = new OpenAI({ apiKey: process.env.OPENAI_API_KEY, timeout: AI_ATTEMPT_TIMEOUT_MS, maxRetries: 0 });
      const model = aiModel();
      const response = await client.responses.create({
        model,
        ...(model === DEFAULT_MODEL ? DEFAULT_MODEL_REASONING : {}),
        instructions,
        input: messages.map(({ role, content }) => ({ role, content })),
        store: false,
        ...textOption(format),
      });
      if (refused(response.output)) return { ok: false, code: "empty" };
      const value = response.output_text?.trim() ?? "";
      return value ? { ok: true, value } : { ok: false, code: "empty" };
    } catch (error) {
      return { ok: false, code: errorCode(error) };
    }
  };
}

// ---------------------------------------------------------------------------------------------
// Contact discovery (Phase 3, TR-62)
// ---------------------------------------------------------------------------------------------

/**
 * gpt-5.4-mini, TR-57's first choice (docs/translator/PHASE3-WEB-SEARCH-CHECK.md, question 12):
 * with the quote line in the prompt it kept the exact query 18 times in 19, it returns source
 * addresses, and it was the cheapest model that kept the query (about $0.014 and 3 s a call). The
 * gpt-4.1 models put a backslash before every quote mark, so Phase 2's model can't be used.
 * `OPENAI_DISCOVERY_MODEL` overrides it (TR-57's fallback: gpt-6.2-sol).
 */
const DEFAULT_DISCOVERY_MODEL = "gpt-5.4-mini";

/**
 * True when contact discovery may run: Chat with AI is on (`aiEnabled()`: the key is set and
 * `TRANSLATOR_AI` isn't "off") and `TRANSLATOR_DISCOVERY` isn't "off". So `TRANSLATOR_AI=off`
 * turns discovery off too, and `TRANSLATOR_DISCOVERY=off` turns off discovery only.
 */
export function discoveryEnabled(): boolean {
  const switchedOff = process.env.TRANSLATOR_DISCOVERY?.trim().toLowerCase() === "off";
  return aiEnabled() && !switchedOff;
}

/** The model for contact discovery: `OPENAI_DISCOVERY_MODEL`, or gpt-5.4-mini when it is empty. */
export function discoveryModel(): string {
  return process.env.OPENAI_DISCOVERY_MODEL?.trim() || DEFAULT_DISCOVERY_MODEL;
}

/**
 * The web search tool with TR-57's settings: results for the US, and LinkedIn blocked on every
 * call (question 7). `blocked_domains` isn't in the SDK's types (the OpenAI guide says so), so the
 * tool is typed here and handed over as the SDK's tool type. `allowedDomains` is an extra only
 * (question 6).
 */
function webSearchTool(allowedDomains: readonly string[] | undefined) {
  const tool = {
    type: "web_search" as const,
    user_location: { type: "approximate" as const, country: "US" },
    filters: {
      blocked_domains: ["linkedin.com"],
      ...(allowedDomains && allowedDomains.length > 0 ? { allowed_domains: [...allowedDomains] } : {}),
    },
  };
  return tool as OpenAI.Responses.WebSearchTool;
}

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null;
const isText = (value: unknown): value is string => typeof value === "string" && value !== "";

/**
 * The searches, queries and source addresses from a response's output (TR-57 question 3). Only
 * `web_search_call` items whose `action.type` is "search" count: one reply held an extra item with
 * no action. The queries come from `action.query` and `action.queries`, the sources from
 * `action.sources` (the include option), never from citations.
 */
function readSearches(output: unknown): Pick<Extract<WebSearchResult, { ok: true }>, "searchesUsed" | "queriesRun" | "sources"> {
  let searchesUsed = 0;
  const queriesRun = new Set<string>();
  const sources = new Set<string>();
  for (const item of Array.isArray(output) ? output : []) {
    if (!isRecord(item) || item.type !== "web_search_call" || !isRecord(item.action) || item.action.type !== "search") continue;
    const { query, queries, sources: found } = item.action;
    searchesUsed += 1;
    if (isText(query)) queriesRun.add(query);
    for (const extra of Array.isArray(queries) ? queries : []) if (isText(extra)) queriesRun.add(extra);
    for (const source of Array.isArray(found) ? found : []) {
      if (isRecord(source) && isText(source.url) && /^https?:\/\//i.test(source.url)) sources.add(source.url);
    }
  }
  return { searchesUsed, queriesRun: [...queriesRun], sources: [...sources] };
}

/** A whole number of tokens, or 0. */
const tokens = (value: unknown) => (typeof value === "number" && Number.isInteger(value) && value >= 0 ? value : 0);

/** The tokens one call used, from the response's `usage`. */
function readUsage(usage: unknown): WebSearchUsage {
  const record = isRecord(usage) ? usage : {};
  const details = isRecord(record.input_tokens_details) ? record.input_tokens_details : {};
  const inputTokens = tokens(record.input_tokens);
  return {
    inputTokens,
    cachedInputTokens: Math.min(tokens(details.cached_tokens), inputTokens),
    outputTokens: tokens(record.output_tokens),
  };
}

/** The user lines: the exact query, then the format reminder on the one retry. */
function searchInput({ query, formatReminder }: WebSearchRequest) {
  return [
    { role: "user" as const, content: query },
    ...(formatReminder ? [{ role: "user" as const, content: formatReminder }] : []),
  ];
}

/**
 * The real WebSearchCall, built as TR-57 recommends: the Responses API with the `web_search`
 * tool, `tool_choice: "required"` and `max_tool_calls: 1` (exactly one search), the source
 * addresses included, strict structured output with `researchReplyJsonSchema`, `store: false`,
 * no retries (`maxRetries: 0`) and `time.callTimeoutMs`. Never throws, never logs and never
 * returns an error's message: a timeout, an API error, a refusal or an empty reply becomes
 * `{ ok: false, code }`.
 */
export function createWebSearchCall(): WebSearchCall {
  return async (request) => {
    try {
      const client = new OpenAI({
        apiKey: process.env.OPENAI_API_KEY,
        timeout: DISCOVERY_LIMITS.time.callTimeoutMs,
        maxRetries: 0,
      });
      const response = await client.responses.create({
        model: discoveryModel(),
        instructions: request.instructions,
        input: searchInput(request),
        tools: [webSearchTool(request.allowedDomains)],
        tool_choice: "required",
        max_tool_calls: 1,
        include: ["web_search_call.action.sources"],
        store: false,
        text: {
          format: { type: "json_schema", name: RESEARCH_REPLY_FORMAT_NAME, schema: researchReplyJsonSchema, strict: true },
        },
      });
      if (refused(response.output)) return { ok: false, code: "empty" };
      const raw = response.output_text?.trim() ?? "";
      if (!raw) return { ok: false, code: "empty" };
      return { ok: true, raw, ...readSearches(response.output), usage: readUsage(response.usage) };
    } catch (error) {
      return { ok: false, code: errorCode(error) };
    }
  };
}
