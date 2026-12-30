/**
 * The types of contact discovery (TR-58).
 *
 * - The shapes are inferred from the zod schemas in `schema.ts` and re-exported here, so the
 *   shared types stay in one place. Never write one out by hand.
 * - `WebSearchCall` and `PageFetcher` are the two dependencies the research code receives as
 *   parameters (code guide section 4). The real ones come from `ai/client.ts` (TR-62) and
 *   `fetch-page.ts` (TR-60); tests pass the fake web (TR-59). Their shapes follow what the web
 *   search check found the API really returns (TR-57, docs/translator/PHASE3-WEB-SEARCH-CHECK.md).
 * Both return a result, never throw: `{ ok: true, ... } | { ok: false, code }`, with a closed list
 * of codes. A code never carries a message (an error message can quote what was sent).
 * This module holds types only.
 */
import type { AiErrorCode } from "../ai/types";
import type { PageFetchCode, ResearchStage } from "./schema";

export type {
  ContactRoute,
  DiscoverErrorCode,
  DiscoverLine,
  DiscoveryInput,
  EvidenceLabel,
  Evidence,
  EvidenceParty,
  EvidenceProof,
  LimitKind,
  PageFetchCode,
  PathwayStatus,
  ResearchStage,
  ResultEnvelope,
  RouteScope,
  RouteType,
  SearchTraceEntry,
  StopReason,
  TargetStatus,
  TraceOutcome,
} from "./schema";

/** One web search our code asks for. Our code writes the query; the AI never does. */
export type WebSearchRequest = {
  stage: ResearchStage;
  /** The exact query, as our code wrote it (TR-62). */
  query: string;
  /** The research instructions for this call (TR-62). */
  instructions: string;
  /**
   * Keep results on these sites. Optional and an extra only: TR-57 (question 6) couldn't show
   * that the filter works. LinkedIn is always blocked by the client itself (TR-57 question 7).
   */
  allowedDomains?: readonly string[];
  /**
   * The one retry after a reply in the wrong format (TR-62): a short reminder, sent as a second
   * user line after the query. Fixed text from `RUN_STEP_TEXT`, never content.
   */
  formatReminder?: string;
};

/** Tokens one call used, as the Responses API reports them. Cost comes from these and the search count (TR-63). */
export type WebSearchUsage = {
  inputTokens: number;
  /** The part of `inputTokens` billed at the cached rate. */
  cachedInputTokens: number;
  outputTokens: number;
};

/** Why a web search call failed: Phase 2's codes (`timeout`, `no_credits`, `upstream`, `empty`). */
export type WebSearchErrorCode = AiErrorCode;

export type WebSearchResult =
  | {
      ok: true;
      /** The reply's text: the evidence JSON in the strict schema, still to be checked (TR-62). */
      raw: string;
      /**
       * Searches the call ran: the `web_search_call` items whose `action.type` is "search".
       * Not the number of items: one reply held an extra item with no action (TR-57 question 3).
       */
      searchesUsed: number;
      /**
       * The queries the search actually ran (`action.query` and `action.queries`), so the step can
       * check they equal the query it wrote. A changed query is a failed step (TR-57 question 1).
       */
      queriesRun: string[];
      /**
       * The source page addresses the search returned (`action.sources`, with the include option).
       * Our fetcher reads them itself; citations aren't used (TR-57 question 4).
       */
      sources: string[];
      usage: WebSearchUsage;
    }
  | { ok: false; code: WebSearchErrorCode };

/**
 * One web search call. There is no count of pages the AI opened: the API reported no
 * `open_page` action in 51 calls, so those reads can't be counted or capped (TR-57 question 3).
 * Pages are counted by our own fetcher.
 */
export type WebSearchCall = (request: WebSearchRequest) => Promise<WebSearchResult>;

export type PageFetchResult =
  | {
      ok: true;
      /** The address finally read, after any redirects (each one checked again, TR-60). */
      finalUrl: string;
      /** The HTTP status of the final response. */
      status: number;
      /** The body as text: HTML, or a plain text page. Turned into visible text by `page-text.ts` (TR-60). */
      html: string;
      /** When the page was read (ISO date and time, UTC). It becomes the evidence's `accessedAt`. */
      fetchedAt: string;
    }
  | { ok: false; code: PageFetchCode };

/** Reads one public page safely (code guide section 7). Every failure is an access limit, never "not found". */
export type PageFetcher = (url: string) => Promise<PageFetchResult>;
