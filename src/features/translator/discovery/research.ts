/**
 * Capability: the research loop for one business, named research only (TR-63).
 * Input: the six fields of one business (`discoveryInputSchema`), and the dependencies: the web
 * search call, the page fetcher, the clock, the model name, and optionally a progress callback,
 * lower limits, the wait between requests to one site and the free-mail list.
 * Output: `NamedResearch`: the target status, why research stopped and which limit was hit, every
 * address checked (with its sources, verdicts and label), the forms and phones of the business's
 * own pages and the links to its contact pages (TR-64), the access-limited pages, the approved
 * alternate mail domains, the trace, the searches, pages, tokens and cost. The Next Best Option
 * (`next-best-option.ts`) carries on from it, and `result.ts` turns both into the result envelope.
 *
 * How it goes (docs/translator/README.md, "The research loop"):
 * 1. The six steps run in order (`RESEARCH_STEPS`). `onProgress` is called as each starts.
 * 2. Step 1 first reads the business's homepage itself, then the contact, team and about pages it
 *    links to (people first), and checks every email they show. After each search, a mail domain that
 *    may be the business's is proven by reading its website (`verifyDomains()`).
 * 3. Each step's queries are built again before every search (`buildQueries()`), so a mail domain
 *    approved on the business's own pages adds its `"@domain" email` query (T04). A query is sent
 *    once per business. Each goes through `runResearchStep()` (TR-62).
 * 4. Every page the AI reported is read by our fetcher, at most `pagesPerStep` new pages per
 *    search, `requestsPerDomain` requests per site, with `sameDomainDelayMs` before a repeat
 *    request to one site. A page already read is reused: not read, counted or traced again.
 * 5. Each email the AI reported on a page, and every email shown on the business's own pages, is
 *    checked on the page our fetcher read (`checkEvidence()`, TR-61), and labelled from all its
 *    accepted sources (`labelFor()`).
 * 6. After the homepage and after each search, the target is accepted when the person's own
 *    address has an accepted source and the label `officially_published` or
 *    `independently_corroborated`. Research then stops: no new search. The rest of that search's
 *    pages were already checked, so a conflicting source in the same reply blocks it (T13, T14).
 *    A general inbox, a colleague, a lead, a conflict or a historical address never stops it.
 * 7. Before each search: the search budget and the cost cap. Before each new page: the page
 *    budget. The whole business runs inside `withTimeout()`: on the time limit, what was found
 *    so far is returned, and no further call is made.
 * 8. Nothing accepted and no limit hit: incomplete (`access_limited`) only for a real gap: none of
 *    the business's own pages could be read, or a whole step gave no answer because its searches
 *    failed even after a retry (`failedStages()`). One blocked directory among many sources isn't a
 *    gap: every step still ran. (Before 2026-12-25 any one of them made the search "incomplete".)
 * The reading, checking, counting and trace are `research-session.ts`, shared with the Next Best Option.
 *
 * Deterministic: the same input, the same fake web and the same clock give the same result, field
 * for field. Never logs and never reads environment variables: the route passes the model and the real calls.
 * This module is pure (no React, no I/O of its own: every call goes through `deps`).
 */
import type { KnownDomain } from "./evidence-check";
import { failedStages } from "./failed-searches";
import { DISCOVERY_PROMPT_VERSION } from "./instructions";
import { DISCOVERY_LIMITS } from "./limits";
import {
  budgetFrom,
  createResearchSession,
  LIMIT_OF,
  RESEARCH_TEXT,
  type AccessLimitedPage,
  type FoundAddress,
  type FoundChannel,
  type ResearchBudget,
  type ResearchDeps,
  type SiteWhereabouts,
} from "./research-session";
import { discoveryInputSchema } from "./schema";
import { RESEARCH_STEPS } from "./steps";
import type { DiscoveryInput, EvidenceLabel, LimitKind, SearchTraceEntry, StopReason, TargetStatus, WebSearchUsage } from "./types";

export {
  pageKey,
  RESEARCH_TEXT,
  type AccessLimitedPage,
  type FoundAddress,
  type FoundChannel,
  type FoundSource,
  type ResearchBudget,
  type ResearchDeps,
  type ResearchProgress,
  type SiteWhereabouts,
} from "./research-session";

const { research, time, cost, fetching } = DISCOVERY_LIMITS;

/** The named research budget, from `limits.ts`. */
export const NAMED_RESEARCH_BUDGET: Readonly<ResearchBudget> = Object.freeze({
  searches: research.namedSearches,
  pages: research.namedPages,
  pagesPerStep: research.pagesPerStep,
  requestsPerDomain: fetching.requestsPerDomain,
  ownSiteRequests: fetching.ownSiteRequests,
  sameDomainDelayMs: fetching.sameDomainDelayMs,
  timeMs: time.businessTimeoutMs,
  costUsd: cost.businessCapUsd,
});

/** What named research found for one business. */
export type NamedResearch = {
  targetStatus: TargetStatus;
  reasonForStop: StopReason;
  /** The limit that stopped research, or none. Hitting one is never proof that nothing exists. */
  limitsHit: LimitKind[];
  /** The person's accepted address when `targetStatus` is `accepted`, else null. */
  targetEmail: string | null;
  /** True when an address's sources give the person another role (`conflicting_unresolved`). Never accepted. */
  conflict: boolean;
  /** Every address checked, in the order first seen: inboxes, colleagues, leads and rejects included. */
  addresses: FoundAddress[];
  /** Contact forms and phone numbers on the business's own pages (TR-64). */
  channels: FoundChannel[];
  /** Links to contact pages on the business's own website that weren't read yet (TR-64). */
  contactLinks: string[];
  accessLimits: AccessLimitedPage[];
  /** The business's site: the row's, or one proven during the research, or null. */
  siteDomain: string | null;
  /** None of the business's own pages could be read, though we tried. */
  ownSiteUnread: boolean;
  /** Whether the row's website fits its state or contact, or shows addresses in other states only. */
  siteWhereabouts: SiteWhereabouts;
  /** Alternate mail domains approved on the business's own pages (T04), or proven by where their website leads. */
  knownDomains: KnownDomain[];
  /** One entry per search and per page read, in order. */
  trace: SearchTraceEntry[];
  searchesUsed: number;
  pagesRead: number;
  usage: WebSearchUsage;
  costUsd: number;
  model: string;
  promptVersion: string;
};

/** Labels that accept an address as current: the target, or a recommended route (TR-64). A single uncorroborated listing stays a lead (T07). */
export const ACCEPTING_LABELS: readonly EvidenceLabel[] = Object.freeze(["officially_published", "independently_corroborated"]);

/** The person's accepted address, or undefined. */
const targetIn = (found: readonly FoundAddress[]) =>
  found.find(
    (address) =>
      address.label !== null &&
      ACCEPTING_LABELS.includes(address.label) &&
      address.sources.some((source) => source.check.verdict === "accepted" && source.check.mailboxKind === "named_person"),
  );

export async function researchBusiness(input: DiscoveryInput, deps: ResearchDeps): Promise<NamedResearch> {
  if (!discoveryInputSchema.safeParse(input).success) throw new Error(RESEARCH_TEXT.badInput);
  const session = createResearchSession(input, deps, budgetFrom(NAMED_RESEARCH_BUDGET, deps.limits));

  const work = async (): Promise<StopReason> => {
    for (const [index, step] of RESEARCH_STEPS.entries()) {
      deps.onProgress?.({ stage: step.stage, stepNumber: index + 1, of: RESEARCH_STEPS.length });
      if (index === 0 && input.website !== null) {
        const stop = await session.readDirect(step.stage, input.website);
        if (targetIn(session.addresses())) return "target_accepted";
        if (stop !== null) return stop;
        await session.verifyDomains(step.stage);
        const pagesStop = await session.readContactPages(step.stage);
        if (targetIn(session.addresses())) return "target_accepted";
        if (pagesStop !== null) return pagesStop;
      }
      for (;;) {
        const query = step.buildQueries(input, { observedMailDomains: session.observedMailDomains() }).find((text) => !session.wasSent(text));
        if (query === undefined) break;
        const limit = session.searchLimit();
        if (limit !== null) return limit;
        const stop = await session.runQuery(step.stage, query);
        if (targetIn(session.addresses())) return "target_accepted";
        if (stop !== null) return stop;
      }
    }
    return "all_steps_done";
  };

  const reasonForStop = await session.run(work);
  const found = session.snapshot();
  const target = reasonForStop === "target_accepted" ? targetIn(found.addresses) : undefined;
  const limit = LIMIT_OF[reasonForStop];
  const targetStatus: TargetStatus =
    target !== undefined
      ? "accepted"
      : found.searchesUsed === 0
        ? "not_searched"
        : limit !== undefined
          ? "unresolved_at_limit"
          : found.ownSiteUnread || failedStages(found.trace).length > 0
            ? "access_limited"
            : "not_established";
  return {
    targetStatus,
    reasonForStop,
    limitsHit: limit === undefined ? [] : [limit],
    targetEmail: target?.email ?? null,
    conflict: found.addresses.some((address) => address.label === "conflicting_unresolved"),
    ...found,
    model: deps.model,
    promptVersion: DISCOVERY_PROMPT_VERSION,
  };
}
