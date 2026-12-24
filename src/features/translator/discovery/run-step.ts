/**
 * Capability: run one research step for one query (TR-62).
 * Input: the six fields of one business, the stage, and the exact query `steps.ts` wrote; and the
 * `WebSearchCall` (real from `ai/client.ts` in the route, the fake web in tests).
 * Output: the checked evidence, the searches used, the token usage and the retries; or a code.
 * Privacy: the call gets only the stage, the query and the instructions built from the six
 * fields. Never logs: the route logs a fixed code.
 *
 * How it goes:
 * 1. Build the instructions (`buildResearchInstructions()`) and call `webSearch` inside
 *    `withTimeout()` with `time.callTimeoutMs`.
 * 2. A failed call gives its code (`timeout`, `upstream`, `empty`). It still counts as one search:
 *    it may have been billed. No retry.
 * 3. A query the search changed (`queriesRun` isn't exactly our query) gives `query_changed`: its
 *    evidence isn't from our query, so it is never used (TR-57 question 1). The searches count. No retry.
 * 4. A reply that isn't valid JSON in `researchReplySchema` gets one retry with a format reminder,
 *    as `interview.ts` does. The retry searches again, so it counts as another search. A second bad
 *    reply gives `unusable`. With `canRetry: false` there is no retry: a bad reply gives `unusable`
 *    at once. The research loop (TR-63) sets it when fewer than 2 searches are left, so the retry
 *    never passes the search limit.
 * Every result, failures included, carries the searches and the usage so far, for the limits and
 * the cost (TR-63). It never throws: even a `webSearch` that throws becomes `upstream`.
 * This module is pure (no React, no I/O of its own).
 */
import { withTimeout } from "../ai/guardrails";
import { buildResearchInstructions } from "./instructions";
import { DISCOVERY_LIMITS } from "./limits";
import { fromResearchTransport, researchReplySchema, type ResearchSource } from "./reply-schema";
import { stepFor } from "./steps";
import type { DiscoveryInput, ResearchStage, WebSearchCall, WebSearchErrorCode, WebSearchResult, WebSearchUsage } from "./types";

export const RUN_STEP_TEXT = {
  /** Sent after the query on the one retry. Nothing else is added. */
  formatReminder:
    'Your last reply didn\'t match the required format. Run the same search and reply only with one JSON object with "sources" and "nothingFound".',
} as const;

/** Why a step gave no evidence: a failed call, a changed query, or a reply in the wrong format twice. */
export type ResearchStepErrorCode = WebSearchErrorCode | "query_changed" | "unusable";

export type ResearchStepInput = {
  input: DiscoveryInput;
  stage: ResearchStage;
  query: string;
  /** False when the format retry mustn't run (TR-63: fewer than 2 searches left). True unless given. */
  canRetry?: boolean;
};

/** What every result carries, so the limits and the cost count every call. */
type StepCounts = {
  /** Searches this step used, failed calls and the retry included. */
  searchesUsed: number;
  /** Tokens of every call that answered. */
  usage: WebSearchUsage;
  /** 1 when the format retry ran, else 0. */
  retries: number;
};

export type ResearchStepResult =
  | ({
      ok: true;
      /** The evidence the AI reported, checked by `researchReplySchema`. Still to be checked on its pages (TR-61, TR-63). */
      sources: ResearchSource[];
      /** The AI's claim that nothing was found. Never relied on alone. */
      nothingFound: boolean;
      /** The source page addresses the search itself returned (`action.sources`). */
      sourceUrls: string[];
    } & StepCounts)
  | ({ ok: false; code: ResearchStepErrorCode } & StepCounts);

const TIMED_OUT: WebSearchResult = { ok: false, code: "timeout" };
const UPSTREAM: WebSearchResult = { ok: false, code: "upstream" };

const NO_USAGE: WebSearchUsage = { inputTokens: 0, cachedInputTokens: 0, outputTokens: 0 };

const addUsage = (a: WebSearchUsage, b: WebSearchUsage): WebSearchUsage => ({
  inputTokens: a.inputTokens + b.inputTokens,
  cachedInputTokens: a.cachedInputTokens + b.cachedInputTokens,
  outputTokens: a.outputTokens + b.outputTokens,
});

/** True when the search ran our query, exactly, and nothing else. */
const keptQuery = (queriesRun: readonly string[], query: string) =>
  queriesRun.length > 0 && queriesRun.every((run) => run === query);

/** The reply's text parsed and checked, or null when it isn't in the format. */
function parseReply(raw: string) {
  let json: unknown;
  try {
    json = JSON.parse(raw);
  } catch {
    return null;
  }
  const parsed = researchReplySchema.safeParse(fromResearchTransport(json));
  return parsed.success ? parsed.data : null;
}

export async function runResearchStep(
  { input, stage, query, canRetry = true }: ResearchStepInput,
  webSearch: WebSearchCall, // real client in the route, the fake web in tests
): Promise<ResearchStepResult> {
  const instructions = buildResearchInstructions(stage, input);
  const allowedDomains = stepFor(stage).allowedDomains(input);
  const counts: StepCounts = { searchesUsed: 0, usage: NO_USAGE, retries: 0 };

  const attempt = async (formatReminder?: string): Promise<WebSearchResult> => {
    let result: WebSearchResult;
    try {
      const request = { stage, query, instructions, ...(allowedDomains ? { allowedDomains } : {}), ...(formatReminder ? { formatReminder } : {}) };
      result = await withTimeout(webSearch(request), DISCOVERY_LIMITS.time.callTimeoutMs, () => TIMED_OUT);
    } catch {
      result = UPSTREAM;
    }
    if (result.ok) {
      counts.searchesUsed += result.searchesUsed;
      counts.usage = addUsage(counts.usage, result.usage);
    } else {
      counts.searchesUsed += 1;
    }
    return result;
  };

  /** The step's result for one answered call, or "format" when the reply isn't in the format. */
  const settle = (result: WebSearchResult): ResearchStepResult | "format" => {
    if (!result.ok) return { ok: false, code: result.code, ...counts };
    if (!keptQuery(result.queriesRun, query)) return { ok: false, code: "query_changed", ...counts };
    const reply = parseReply(result.raw);
    if (reply === null) return "format";
    return { ok: true, sources: reply.sources, nothingFound: reply.nothingFound, sourceUrls: result.sources, ...counts };
  };

  const first = settle(await attempt());
  if (first !== "format") return first;
  if (!canRetry) return { ok: false, code: "unusable", ...counts };
  counts.retries = 1;
  const second = settle(await attempt(RUN_STEP_TEXT.formatReminder));
  return second === "format" ? { ok: false, code: "unusable", ...counts } : second;
}
