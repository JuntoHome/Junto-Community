/**
 * Capability: the research loop for one business, named research only (TR-63).
 * Input: the six fields of one business (`discoveryInputSchema`), and the dependencies: the web
 * search call, the page fetcher, the clock, the model name, and optionally a progress callback,
 * lower limits, the wait between requests to one site and the free-mail list.
 * Output: `NamedResearch`: the target status, why research stopped and which limit was hit, every
 * address checked (with its sources, verdicts and label), the access-limited pages, the approved
 * alternate mail domains, the trace, the searches, pages, tokens and cost. TR-64 turns it into the
 * result envelope (routes, evidence IDs, the Next Best Option, the explanation).
 *
 * How it goes (docs/translator/README.md, "The research loop"):
 * 1. The six steps run in order (`RESEARCH_STEPS`). `onProgress` is called as each starts.
 * 2. Step 1 first reads the business's homepage itself, and checks every email it shows.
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
 *
 * Deterministic: the same input, the same fake web and the same clock give the same result, field
 * for field. Never logs and never reads environment variables: the route passes the model and the real calls.
 * This module is pure (no React, no I/O of its own: every call goes through `deps`).
 */
import { withTimeout } from "../ai/guardrails";
import { costOf, pricesFor } from "./cost";
import {
  checkEvidence,
  COUNTED_FORMS,
  FREE_MAIL_DOMAINS,
  labelFor,
  registrableDomain,
  sameBusinessDomain,
  type EvidenceCheck,
  type EvidenceVerdict,
  type KnownDomain,
  type LabelSource,
  type MailboxKind,
} from "./evidence-check";
import { DISCOVERY_PROMPT_VERSION } from "./instructions";
import { DISCOVERY_LIMITS } from "./limits";
import { extractPageText } from "./page-text";
import type { ResearchSource } from "./reply-schema";
import { runResearchStep } from "./run-step";
import { discoveryInputSchema, parsePublicUrl } from "./schema";
import { businessDomain, RESEARCH_STEPS } from "./steps";
import type {
  DiscoveryInput,
  EvidenceLabel,
  LimitKind,
  PageFetchCode,
  PageFetcher,
  PageFetchResult,
  ResearchStage,
  SearchTraceEntry,
  StopReason,
  TargetStatus,
  TraceOutcome,
  WebSearchCall,
  WebSearchUsage,
} from "./types";

const { research, time, cost, fetching, sizes } = DISCOVERY_LIMITS;

// ---------------------------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------------------------

/** The limits of one business's named research. `deps.limits` may lower any of them, never raise one. */
export type ResearchBudget = {
  /** Searches, failed calls and format retries included. */
  searches: number;
  /** Distinct pages our fetcher reads, the homepage included. */
  pages: number;
  /** New pages read for one search. Not a stop: the rest of that search's pages are skipped. */
  pagesPerStep: number;
  /** Requests to one site (registrable domain). Not a stop: further pages on that site are skipped. */
  requestsPerDomain: number;
  /** The wait before a repeat request to one site, in ms. */
  sameDomainDelayMs: number;
  /** The whole business, in ms. */
  timeMs: number;
  /** The most the business may cost, in USD. */
  costUsd: number;
};

/** The named research budget, from `limits.ts`. */
export const NAMED_RESEARCH_BUDGET: Readonly<ResearchBudget> = Object.freeze({
  searches: research.namedSearches,
  pages: research.namedPages,
  pagesPerStep: research.pagesPerStep,
  requestsPerDomain: fetching.requestsPerDomain,
  sameDomainDelayMs: fetching.sameDomainDelayMs,
  timeMs: time.businessTimeoutMs,
  costUsd: cost.businessCapUsd,
});

/** Sent as each step starts: "Step 2 of 6: Email trail". */
export type ResearchProgress = { stage: ResearchStage; stepNumber: number; of: number };

export type ResearchDeps = {
  /** The real call from `ai/client.ts` in the route; the fake web in tests. */
  webSearch: WebSearchCall;
  /** The real fetcher from `fetch-page.ts` in the route; the fake web in tests. */
  fetchPage: PageFetcher;
  /** The time now (ISO date and time, UTC). Read once: it dates the labels (historical sources). */
  now: () => string;
  /** The model the web search call uses (`discoveryModel()`): it goes in the trace and sets the prices. */
  model: string;
  onProgress?: (progress: ResearchProgress) => void;
  /** Lower limits, for a run's remaining budget (TR-65) or a test. A higher value is ignored. */
  limits?: Partial<ResearchBudget>;
  /** Waits `ms` before a repeat request to one site. The real timer unless given (tests pass one that records). */
  wait?: (ms: number) => Promise<void>;
  /** The free-mail domains. `FREE_MAIL_DOMAINS` unless given (tests pass a reserved test domain). */
  freeMailDomains?: readonly string[];
};

/** One page an address was checked on. */
export type FoundSource = {
  /** The page address as reported (or the homepage), as our fetcher was asked for it. */
  url: string;
  stage: ResearchStage;
  /** The page's title as the AI reported it, or null. */
  title: string | null;
  /** The page's date as the AI reported it (YYYY-MM-DD), or "unknown". */
  publishedDate: string;
  /** When our fetcher read the page, or null when it couldn't. */
  accessedAt: string | null;
  /** Our check of this address on this page, with the alternate domains known at the end. */
  check: EvidenceCheck;
};

/** One address research checked, with every page it was checked on. Kept whatever its verdict, for TR-64. */
export type FoundAddress = {
  /** As first written on a page or by the AI. Never built or completed by our code. */
  email: string;
  /** The best verdict of its sources: accepted, then lead, then access_limited, then rejected. */
  verdict: EvidenceVerdict;
  /** The mailbox kind of the source with the best verdict. */
  mailboxKind: MailboxKind;
  /** The label from its accepted sources (`labelFor()`), or null when none accepted it. */
  label: EvidenceLabel | null;
  sources: FoundSource[];
};

/** A page our fetcher couldn't read. Every failure is an access limit, never "not found". */
export type AccessLimitedPage = {
  url: string;
  stage: ResearchStage;
  code: PageFetchCode;
  /**
   * A key page: the homepage, a page on the business's own site, or a page the AI reported with
   * an email or the person's name. A key page that couldn't be read makes the target
   * `access_limited` when no limit was hit.
   */
  keyPage: boolean;
};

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
  accessLimits: AccessLimitedPage[];
  /** Alternate mail domains approved on the business's own pages (T04). */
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

/** Fixed text the loop writes. Never content from a page or the AI. */
export const RESEARCH_TEXT = Object.freeze({
  /** Thrown for input `discoveryInputSchema` refuses: a bug, since the route checks it first. Names no value. */
  badInput: "researchBusiness: the input doesn't match discoveryInputSchema.",
  overStepLimit: (count: number, limit: number) => `${pagesWord(count)} not read: a search reads at most ${limit} new pages.`,
  overSiteLimit: (count: number, limit: number) => `${pagesWord(count)} not read: at most ${limit} requests to one site.`,
  notPublic: (count: number) => `${pagesWord(count)} not read: not a public web address.`,
});

function pagesWord(count: number): string {
  return count === 1 ? "1 page" : `${count} pages`;
}

// ---------------------------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------------------------

/** Labels that accept the target. A single uncorroborated listing stays a lead (T07). */
const TARGET_LABELS: readonly EvidenceLabel[] = Object.freeze(["officially_published", "independently_corroborated"]);

const VERDICT_RANK: Readonly<Record<EvidenceVerdict, number>> = Object.freeze({ accepted: 3, lead: 2, access_limited: 1, rejected: 0 });

/** The limit each stop reason stands for. */
const LIMIT_OF: Readonly<Partial<Record<StopReason, LimitKind>>> = Object.freeze({
  search_limit: "searches",
  page_limit: "pages",
  time_limit: "time",
  cost_limit: "cost",
});

const NO_USAGE: WebSearchUsage = Object.freeze({ inputTokens: 0, cachedInputTokens: 0, outputTokens: 0 });

const addUsage = (a: WebSearchUsage, b: WebSearchUsage): WebSearchUsage => ({
  inputTokens: a.inputTokens + b.inputTokens,
  cachedInputTokens: a.cachedInputTokens + b.cachedInputTokens,
  outputTokens: a.outputTokens + b.outputTokens,
});

const realWait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/**
 * One page's key: the address with the host in lower case, no fragment and no trailing slash, so
 * the same page reported twice is read once. Null for an address `parsePublicUrl()` refuses.
 */
export function pageKey(url: string): string | null {
  if (!/^https?:\/\//i.test(url.trim())) return null;
  const parsed = parsePublicUrl(url);
  if (parsed === null) return null;
  const { url: address, host } = parsed;
  const port = address.port === "" ? "" : `:${address.port}`;
  return `${address.protocol}//${host}${port}${address.pathname.replace(/\/+$/, "")}${address.search}`;
}

/** The lower of each limit and its override. */
function budgetFrom(limits: Partial<ResearchBudget> | undefined): ResearchBudget {
  const budget = { ...NAMED_RESEARCH_BUDGET };
  for (const key of Object.keys(budget) as (keyof ResearchBudget)[]) {
    const value = limits?.[key];
    if (typeof value === "number" && Number.isFinite(value) && value >= 0) budget[key] = Math.min(budget[key], value);
  }
  return budget;
}

/** The email's domain, lowercased. */
const mailDomain = (email: string) => email.slice(email.lastIndexOf("@") + 1).toLowerCase();

const sameText = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

/** Thrown inside the loop when the time limit has passed, so no further call is made. */
const TIME_UP = Symbol("time up");

/** One page our fetcher read (or tried to). */
type ReadPage = {
  /** The address our fetcher was asked for. */
  url: string;
  result: PageFetchResult;
  /** The emails the page shows to visitors (text, email links, Cloudflare), once each. */
  shownEmails: string[];
};

/** One address to check on one page. */
type CheckRecord = { email: string; key: string; stage: ResearchStage; title: string | null; publishedDate: string };

// ---------------------------------------------------------------------------------------------
// The loop
// ---------------------------------------------------------------------------------------------

export async function researchBusiness(input: DiscoveryInput, deps: ResearchDeps): Promise<NamedResearch> {
  if (!discoveryInputSchema.safeParse(input).success) throw new Error(RESEARCH_TEXT.badInput);

  const budget = budgetFrom(deps.limits);
  const now = deps.now();
  const wait = deps.wait ?? realWait;
  const freeMailDomains = deps.freeMailDomains ?? FREE_MAIL_DOMAINS;
  const prices = pricesFor(deps.model);
  const ownDomain = businessDomain(input);

  let over = false;
  let searchesUsed = 0;
  let pagesRead = 0;
  let usage: WebSearchUsage = NO_USAGE;
  /** The dearest single search so far: the next one may cost as much, so the cap is checked with it. */
  let dearestSearchUsd = 0;
  const sentQueries = new Set<string>();
  const pages = new Map<string, ReadPage>();
  const siteRequests = new Map<string, number>();
  const records: CheckRecord[] = [];
  const recordKeys = new Set<string>();
  const checks = new Map<number, EvidenceCheck>();
  const accessLimits = new Map<string, AccessLimitedPage>();
  const knownDomains: KnownDomain[] = [];
  const trace: SearchTraceEntry[] = [];

  /** `promise`'s value, unless the time limit passed while waiting: then nothing more happens. */
  const settled = async <T>(promise: Promise<T>): Promise<T> => {
    const value = await promise;
    if (over) throw TIME_UP;
    return value;
  };

  const costSoFar = () => costOf({ ...usage, searches: searchesUsed }, prices);

  const traceEntry = (entry: {
    stage: ResearchStage;
    query: string | null;
    url: string | null;
    outcome: TraceOutcome;
    accessLimit?: PageFetchCode | null;
    retries?: number;
  }): SearchTraceEntry => ({
    stage: entry.stage,
    query: entry.query,
    url: entry.url,
    outcome: entry.outcome,
    accessLimit: entry.accessLimit ?? null,
    retries: entry.retries ?? 0,
    searchesSoFar: searchesUsed,
    pagesSoFar: pagesRead,
    reason: null,
    model: deps.model,
    promptVersion: DISCOVERY_PROMPT_VERSION,
  });

  // --- Checks ----------------------------------------------------------------------------------

  const addRecord = (record: CheckRecord) => {
    const id = `${record.email.toLowerCase()}|${record.key}`;
    if (recordKeys.has(id)) return;
    recordKeys.add(id);
    records.push(record);
  };

  /** Our check of one record, with the alternate domains known now. */
  const checkOf = (index: number): EvidenceCheck => {
    const cached = checks.get(index);
    if (cached !== undefined) return cached;
    const record = records[index];
    const page = pages.get(record.key) as ReadPage;
    const check = checkEvidence({ claim: { url: page.url, email: record.email }, page: page.result, business: input, knownDomains, freeMailDomains });
    checks.set(index, check);
    return check;
  };

  const isFreeMail = (domain: string) => freeMailDomains.some((free) => sameText(free, domain) || sameText(free, registrableDomain(domain)));

  /**
   * A mail domain shown on the business's own website (not an alias), other than its own and not
   * free mail, is approved as an alternate (T04). Earlier checks are redone with it.
   */
  const approveDomains = (page: ReadPage) => {
    if (!page.result.ok || ownDomain === null) return;
    const host = parsePublicUrl(page.result.finalUrl)?.host;
    if (host === undefined || registrableDomain(host) !== ownDomain) return;
    for (const email of page.shownEmails) {
      const domain = registrableDomain(mailDomain(email));
      if (domain === ownDomain || isFreeMail(domain) || knownDomains.some((known) => known.domain === domain)) continue;
      knownDomains.push({ domain, relation: "alternate" });
      checks.clear();
    }
  };

  const addresses = (): FoundAddress[] => {
    const groups = new Map<string, number[]>();
    records.forEach((record, index) => {
      const email = record.email.toLowerCase();
      groups.set(email, [...(groups.get(email) ?? []), index]);
    });
    return [...groups.values()].map((indexes) => {
      const email = records[indexes[0]].email;
      const sources: FoundSource[] = [];
      const labelSources: LabelSource[] = [];
      for (const index of indexes) {
        const record = records[index];
        const page = pages.get(record.key) as ReadPage;
        const check = checkOf(index);
        sources.push({
          url: page.url,
          stage: record.stage,
          title: record.title,
          publishedDate: record.publishedDate,
          accessedAt: page.result.ok ? page.result.fetchedAt : null,
          check,
        });
        if (check.verdict === "accepted" && page.result.ok) {
          labelSources.push({ url: page.result.finalUrl, party: check.party, publishedDate: record.publishedDate, context: check.context ?? "", roleSeen: check.roleSeen });
        }
      }
      const best = sources.reduce((top, source) => (VERDICT_RANK[source.check.verdict] > VERDICT_RANK[top.check.verdict] ? source : top));
      const [first, ...rest] = labelSources;
      const label = first === undefined ? null : labelFor({ email, sources: [first, ...rest], now });
      return { email, verdict: best.check.verdict, mailboxKind: best.check.mailboxKind, label, sources };
    });
  };

  /** The person's accepted address, or undefined. */
  const targetIn = (found: readonly FoundAddress[]) =>
    found.find(
      (address) =>
        address.label !== null &&
        TARGET_LABELS.includes(address.label) &&
        address.sources.some((source) => source.check.verdict === "accepted" && source.check.mailboxKind === "named_person"),
    );

  // --- Pages -----------------------------------------------------------------------------------

  const siteOf = (key: string) => registrableDomain(parsePublicUrl(key)?.host ?? key);

  /** Reads one new page: the wait for its site, the fetch, the count and the trace entry. */
  const readPage = async (stage: ResearchStage, url: string, key: string): Promise<ReadPage> => {
    const site = siteOf(key);
    const requests = siteRequests.get(site) ?? 0;
    if (requests > 0) await settled(wait(budget.sameDomainDelayMs));
    siteRequests.set(site, requests + 1);
    let result: PageFetchResult;
    try {
      result = await settled(deps.fetchPage(url));
    } catch (error) {
      if (error === TIME_UP) throw error;
      result = { ok: false, code: "unreachable" };
    }
    pagesRead += 1;
    const shown = result.ok
      ? extractPageText(result.html, result.finalUrl).emails.filter((email) => COUNTED_FORMS.includes(email.foundAs))
      : [];
    const shownEmails = [...new Map(shown.map((email) => [email.value.toLowerCase(), email.value])).values()];
    const page: ReadPage = { url, result, shownEmails };
    pages.set(key, page);
    trace.push(
      traceEntry({
        stage,
        query: null,
        url,
        outcome: !result.ok ? "access_limited" : shownEmails.length > 0 ? "email_found" : "no_email",
        accessLimit: result.ok ? null : result.code,
      }),
    );
    approveDomains(page);
    return page;
  };

  /** Notes a page that couldn't be read. A page counts as key if any report of it makes it one. */
  const noteAccessLimit = (stage: ResearchStage, key: string, page: ReadPage, keyPage: boolean) => {
    if (page.result.ok) return;
    const known = accessLimits.get(key);
    if (known !== undefined) known.keyPage ||= keyPage;
    else accessLimits.set(key, { url: page.url, stage, code: page.result.code, keyPage });
  };

  /** Records the emails to check on a page: the reported ones, then every one the business's own page shows. */
  const recordEmails = (stage: ResearchStage, key: string, page: ReadPage, reported: readonly string[], title: string | null, publishedDate: string) => {
    for (const email of reported) addRecord({ email: email.trim(), key, stage, title, publishedDate });
    if (page.result.ok && sameBusinessDomain(page.result.finalUrl, input, knownDomains)) {
      for (const email of page.shownEmails) addRecord({ email, key, stage, title, publishedDate });
    }
  };

  /** Reads the business's homepage and records every email it shows. Gives "page_limit" when no page is left. */
  const readHomepage = async (stage: ResearchStage): Promise<StopReason | null> => {
    if (input.website === null) return null;
    const key = pageKey(input.website);
    if (key === null) return null;
    if (pagesRead >= budget.pages) return "page_limit";
    if ((siteRequests.get(siteOf(key)) ?? 0) >= budget.requestsPerDomain) return null;
    const page = await readPage(stage, input.website, key);
    noteAccessLimit(stage, key, page, true);
    recordEmails(stage, key, page, [], null, "unknown");
    return null;
  };

  /** Reads and checks the pages of one search's reply. Gives "page_limit" when the page budget ran out. */
  const readSources = async (stage: ResearchStage, sources: readonly ResearchSource[], entry: SearchTraceEntry): Promise<StopReason | null> => {
    let newPages = 0;
    let overStep = 0;
    let overSite = 0;
    let notPublic = 0;
    let stop: StopReason | null = null;
    for (const source of sources) {
      const key = pageKey(source.url);
      if (key === null) {
        notPublic += 1;
        continue;
      }
      let page = pages.get(key);
      if (page === undefined) {
        if (newPages >= budget.pagesPerStep) {
          overStep += 1;
          continue;
        }
        if (pagesRead >= budget.pages) {
          stop = "page_limit";
          break;
        }
        if ((siteRequests.get(siteOf(key)) ?? 0) >= budget.requestsPerDomain) {
          overSite += 1;
          continue;
        }
        page = await readPage(stage, source.url, key);
        newPages += 1;
      }
      if (page.shownEmails.length > 0) entry.outcome = "email_found";
      const namesPerson = input.contactName !== null && source.namesSeen.some((name) => sameText(name, input.contactName as string));
      const keyPage = sameBusinessDomain(source.url, input, knownDomains) || source.emailsSeen.length > 0 || namesPerson;
      noteAccessLimit(stage, key, page, keyPage);
      recordEmails(stage, key, page, source.emailsSeen, source.title ?? null, source.publishedDate);
    }
    const notes = [
      overStep > 0 ? RESEARCH_TEXT.overStepLimit(overStep, budget.pagesPerStep) : null,
      overSite > 0 ? RESEARCH_TEXT.overSiteLimit(overSite, budget.requestsPerDomain) : null,
      notPublic > 0 ? RESEARCH_TEXT.notPublic(notPublic) : null,
    ].filter((note): note is string => note !== null);
    if (notes.length > 0) entry.reason = notes.join(" ").slice(0, sizes.noteChars);
    return stop;
  };

  // --- Searches --------------------------------------------------------------------------------

  /** The limit that stops the next search, or null. */
  const searchLimit = (): StopReason | null => {
    if (searchesUsed >= budget.searches) return "search_limit";
    const spent = costSoFar();
    if (spent >= budget.costUsd || spent + dearestSearchUsd > budget.costUsd) return "cost_limit";
    return null;
  };

  const runQuery = async (stage: ResearchStage, query: string): Promise<StopReason | null> => {
    const canRetry = budget.searches - searchesUsed >= 2;
    const result = await settled(runResearchStep({ input, stage, query, canRetry }, deps.webSearch));
    searchesUsed += result.searchesUsed;
    usage = addUsage(usage, result.usage);
    dearestSearchUsd = Math.max(dearestSearchUsd, costOf({ ...result.usage, searches: result.searchesUsed }, prices));
    const outcome: TraceOutcome = result.ok ? "no_email" : result.code === "query_changed" ? "query_changed" : "failed";
    const entry = traceEntry({ stage, query, url: null, outcome, retries: result.retries });
    trace.push(entry);
    return result.ok ? readSources(stage, result.sources, entry) : null;
  };

  const work = async (): Promise<StopReason> => {
    for (const [index, step] of RESEARCH_STEPS.entries()) {
      deps.onProgress?.({ stage: step.stage, stepNumber: index + 1, of: RESEARCH_STEPS.length });
      if (index === 0) {
        const stop = await readHomepage(step.stage);
        if (targetIn(addresses())) return "target_accepted";
        if (stop !== null) return stop;
      }
      for (;;) {
        const query = step.buildQueries(input, { observedMailDomains: knownDomains.map((known) => known.domain) }).find((text) => !sentQueries.has(text));
        if (query === undefined) break;
        const limit = searchLimit();
        if (limit !== null) return limit;
        sentQueries.add(query);
        const stop = await runQuery(step.stage, query);
        if (targetIn(addresses())) return "target_accepted";
        if (stop !== null) return stop;
      }
    }
    return "all_steps_done";
  };

  // --- The result ------------------------------------------------------------------------------

  const resultFor = (reasonForStop: StopReason): NamedResearch => {
    const found = addresses();
    const target = reasonForStop === "target_accepted" ? targetIn(found) : undefined;
    const limit = LIMIT_OF[reasonForStop];
    const limitedPages = [...accessLimits.values()];
    const targetStatus: TargetStatus =
      target !== undefined
        ? "accepted"
        : searchesUsed === 0
          ? "not_searched"
          : limit !== undefined
            ? "unresolved_at_limit"
            : limitedPages.some((page) => page.keyPage)
              ? "access_limited"
              : "not_established";
    return {
      targetStatus,
      reasonForStop,
      limitsHit: limit === undefined ? [] : [limit],
      targetEmail: target?.email ?? null,
      conflict: found.some((address) => address.label === "conflicting_unresolved"),
      addresses: found,
      accessLimits: limitedPages.map((page) => ({ ...page })),
      knownDomains: knownDomains.map((known) => ({ ...known })),
      trace: trace.map((entry) => ({ ...entry })),
      searchesUsed,
      pagesRead,
      usage: { ...usage },
      costUsd: costSoFar(),
      model: deps.model,
      promptVersion: DISCOVERY_PROMPT_VERSION,
    };
  };

  const reason = await withTimeout(
    work().catch((error: unknown) => {
      if (error === TIME_UP) return "time_limit" as const;
      throw error;
    }),
    budget.timeMs,
    () => {
      over = true;
      return "time_limit" as const;
    },
  );
  return resultFor(reason);
}
