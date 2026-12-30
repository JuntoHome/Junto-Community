/**
 * Capability: the machinery one business's research runs on (TR-63, shared since TR-64). Named
 * research (`research.ts`) and the Next Best Option (`next-best-option.ts`) each create a session
 * with their own budget, so both read, count, check and trace in exactly the same way.
 * A session:
 * - runs a query through `runResearchStep()` and reads the pages the AI reported (at most
 *   `pagesPerStep` new ones per search, `requestsPerDomain` requests per site, `wait` before a
 *   repeat request to one site), each page once by its key (`pageKey()`);
 * - reads one page directly (the homepage, a contact page linked from the business's own site);
 * - checks every reported email, and every email the business's own pages show, with
 *   `checkEvidence()`, and labels each address with `labelFor()` over all its accepted sources;
 * - approves a mail domain the business's own website shows as an `alternate` (T04), and one whose
 *   website leads to the business's own site (`verifyDomains()`): "acmebread.example" that redirects to
 *   the company's site is the company's. With no website in the row, a domain seen in the research
 *   that spells the company's name becomes its site only when its homepage names the company and its
 *   city or state. A domain is never guessed: only ones a page or the search showed are looked at;
 * - reads the contact, team and about pages the business's own site links to (`readContactPages()`);
 * - keeps the contact forms and phone numbers of the business's own pages, and the links to its
 *   contact pages (`extractContactChannels()`, TR-64);
 * - takes nothing from a page with text aimed at an AI (`findInjection()`): no approved domain, no
 *   channel, no link, and its trace entry gets the "possible injection" note with its address (TR-68);
 * - counts searches (failed calls and retries included), pages, tokens and cost, checks the
 *   budget, and keeps a trace entry per search and per page;
 * - runs its work inside `withTimeout()`: on the time limit nothing more is sent or read.
 * A session can start from what an earlier one found (`prior`): its addresses, approved domains,
 * pages read, requests per site and queries sent. Pages read before aren't read again; the
 * per-site limit and the trace counts go on from the earlier totals.
 * Never logs, never reads environment variables. This module is pure (every call goes through `deps`).
 */
import { withTimeout } from "../ai/guardrails";
import { costOf, pricesFor } from "./cost";
import {
  checkEvidence,
  COUNTED_FORMS,
  EVIDENCE_TEXT,
  findInjection,
  FREE_MAIL_DOMAINS,
  labelFor,
  registrableDomain,
  sameBusinessDomain,
  type EvidenceCheck,
  type EvidenceVerdict,
  looksLikePersonsAddress,
  type KnownDomain,
  type LabelSource,
  type MailboxKind,
} from "./evidence-check";
import { DISCOVERY_PROMPT_VERSION } from "./instructions";
import { DISCOVERY_LIMITS } from "./limits";
import { companyNames, companyWords, domainFitsCompany, domainStartsLikeCompany, personNames, wordsOf } from "./names";
import { contactLinkRank, extractContactChannels, extractPageText, pageDate, pageTitle, PHONE_IN_TEXT, phoneKey, unscrambled } from "./page-text";
import type { ResearchSource } from "./reply-schema";
import { runResearchStep } from "./run-step";
import { parsePublicUrl } from "./schema";
import { businessDomain } from "./steps";
import { readStates, stateCode } from "./us-states";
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
  TraceOutcome,
  WebSearchCall,
  WebSearchUsage,
} from "./types";

const { sizes, fetching } = DISCOVERY_LIMITS;

// ---------------------------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------------------------

/** The limits of one part of a business's research. `deps.limits` may lower any of them, never raise one. */
export type ResearchBudget = {
  /** Searches, failed calls and format retries included. */
  searches: number;
  /** Distinct pages our fetcher reads. */
  pages: number;
  /** New pages read for one search. Not a stop: the rest of that search's pages are skipped. */
  pagesPerStep: number;
  /** Requests to one site (registrable domain). Not a stop: further pages on that site are skipped. */
  requestsPerDomain: number;
  /** Requests to the business's own site. Not a stop. */
  ownSiteRequests: number;
  /** The wait before a repeat request to one site, in ms. */
  sameDomainDelayMs: number;
  /** The whole part, in ms. */
  timeMs: number;
  /** The most this part may cost, in USD. */
  costUsd: number;
};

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
  /** Named research only: called as each step starts. */
  onProgress?: (progress: ResearchProgress) => void;
  /** Lower limits, for a run's remaining budget (TR-65) or a test. A higher value is ignored. */
  limits?: Partial<ResearchBudget>;
  /** Waits `ms` before a repeat request to one site. The real timer unless given (tests pass one that records). */
  wait?: (ms: number) => Promise<void>;
  /** The free-mail domains. `FREE_MAIL_DOMAINS` unless given (tests pass a reserved test domain). */
  freeMailDomains?: readonly string[];
  /**
   * The route's: aborted when the browser goes away (Stop, leaving the page). Research then stops
   * as it does at the time limit: nothing more is sent or read, so a stopped business stops costing.
   */
  signal?: AbortSignal;
};

/** One page an address was checked on. */
export type FoundSource = {
  /** The page address as reported (or as linked), as our fetcher was asked for it. */
  url: string;
  /** The address finally read, after any redirects, or null when the page couldn't be read. */
  finalUrl: string | null;
  stage: ResearchStage;
  /** The page's title as the AI reported it, or null. */
  title: string | null;
  /** The page's date as the AI reported it (YYYY-MM-DD), or "unknown". */
  publishedDate: string;
  /** When our fetcher read the page, or null when it couldn't. */
  accessedAt: string | null;
  /** The names and roles the AI reported for this page: claims only, used where the page's own text shows them (TR-64). */
  namesSeen: string[];
  rolesSeen: string[];
  /** Our check of this address on this page. */
  check: EvidenceCheck;
};

/** One address research checked, with every page it was checked on. Kept whatever its verdict. */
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

/** A contact form or phone number on one of the business's own pages (TR-64), or a phone another site shows next to the company's name. */
export type FoundChannel = {
  kind: "form" | "phone";
  /** The phone number as written; for a form, the address of its page after redirects. */
  value: string;
  /** The page, as our fetcher was asked for it, and as finally read. */
  url: string;
  finalUrl: string;
  stage: ResearchStage;
  title: string | null;
  publishedDate: string;
  accessedAt: string;
  /** Who published the page. A form is only ever the business's own. */
  party: "first" | "third";
  /** The page's visible text around the form or number. */
  context: string;
};

/** A page our fetcher couldn't read. Every failure is an access limit, never "not found". */
export type AccessLimitedPage = {
  url: string;
  stage: ResearchStage;
  code: PageFetchCode;
  /**
   * A page of the business's own site. When none of them could be read, the search has a real gap
   * (`ownSiteUnread`). Any other site is one source among many: it is counted and said, but it
   * never makes the search incomplete.
   */
  keyPage: boolean;
};

/** Whether the row's own website fits the row, and the other states its addresses are in. */
export type SiteWhereabouts = {
  /** A page writes the row's state or the contact's name. */
  agrees: boolean;
  /** Two-letter codes of the states in the site's addresses, other than the row's. */
  otherStates: string[];
};

/** What an earlier session found, for a session that carries on from it. */
export type PriorResearch = {
  siteWhereabouts: SiteWhereabouts;
  addresses: readonly FoundAddress[];
  channels: readonly FoundChannel[];
  knownDomains: readonly KnownDomain[];
  trace: readonly SearchTraceEntry[];
  searchesUsed: number;
  pagesRead: number;
  /** The business's site, from the row or proven during the research, or null. */
  siteDomain: string | null;
};

/** Fixed text the loop writes. Never content from a page or the AI. */
export const RESEARCH_TEXT = Object.freeze({
  /** Thrown for input `discoveryInputSchema` refuses: a bug, since the route checks it first. Names no value. */
  badInput: "researchBusiness: the input doesn't match discoveryInputSchema.",
  overStepLimit: (count: number, limit: number) => `${pagesWord(count)} not read: a search reads at most ${limit} new pages.`,
  overSiteLimit: (count: number, limit: number) => `${pagesWord(count)} not read: at most ${limit} requests to one site.`,
  siteRefused: (count: number) => `${pagesWord(count)} not read: the site had already refused or not answered.`,
  notPublic: (count: number) => `${pagesWord(count)} not read: not a public web address.`,
});

function pagesWord(count: number): string {
  return count === 1 ? "1 page" : `${count} pages`;
}

// ---------------------------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------------------------

const VERDICT_RANK: Readonly<Record<EvidenceVerdict, number>> = Object.freeze({ accepted: 3, lead: 2, access_limited: 1, rejected: 0 });

/** The limit each stop reason stands for. */
export const LIMIT_OF: Readonly<Partial<Record<StopReason, LimitKind>>> = Object.freeze({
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
 * One page's key: the address with the host and the path in lower case, no fragment and no
 * trailing slash, so the same page reported twice is read once. The path's case is ignored since
 * TR-68's real-web check: business sites answer `/About-Us/Contact` and `/about-us/contact` with
 * the same page, which was read and offered twice. The query keeps its case. Null for an address
 * `parsePublicUrl()` refuses.
 */
export function pageKey(url: string): string | null {
  if (!/^https?:\/\//i.test(url.trim())) return null;
  const parsed = parsePublicUrl(url);
  if (parsed === null) return null;
  const { url: address, host } = parsed;
  const port = address.port === "" ? "" : `:${address.port}`;
  return `${address.protocol}//${host}${port}${address.pathname.replace(/\/+$/, "").toLowerCase()}${address.search}`;
}

/** The lower of each limit and its override. */
export function budgetFrom(defaults: Readonly<ResearchBudget>, limits: Partial<ResearchBudget> | undefined): ResearchBudget {
  const budget = { ...defaults };
  for (const key of Object.keys(budget) as (keyof ResearchBudget)[]) {
    const value = limits?.[key];
    if (typeof value === "number" && Number.isFinite(value) && value >= 0) budget[key] = Math.min(budget[key], value);
  }
  return budget;
}

/** The email's domain, lowercased. */
const mailDomain = (email: string) => email.slice(email.lastIndexOf("@") + 1).toLowerCase();

const sameText = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

/** A page about the companies that sell a business's products: its addresses and phones are theirs. */
const OTHER_COMPANIES_PATH = /dealer|distributor|retailer|reseller|stockist|where-to-buy|store-locator/i;
const listsOtherCompanies = (url: string) => OTHER_COMPANIES_PATH.test(new URL(url).pathname);

/** Failures that mean the whole site won't answer us, so its other pages aren't asked for. */
const SITE_REFUSED: readonly PageFetchCode[] = Object.freeze(["login_or_paywall", "timeout", "unreachable", "blocked_site"]);

/** Thrown inside the work when the time limit has passed, so no further call is made. */
const TIME_UP = Symbol("time up");

/** One page our fetcher read (or tried to). */
type ReadPage = {
  /** The address our fetcher was asked for. */
  url: string;
  result: PageFetchResult;
  /** The address after redirects, also when the page then had no text; null when nothing answered. */
  landedOn: string | null;
  /** The emails the page shows to visitors (text, email links, Cloudflare), once each. */
  shownEmails: string[];
  /** True when the page holds text aimed at an AI: nothing on it is followed or kept (TR-68). */
  injection: boolean;
};

/** One address to check on one page. */
type CheckRecord = {
  email: string;
  key: string;
  stage: ResearchStage;
  title: string | null;
  publishedDate: string;
  namesSeen: string[];
  rolesSeen: string[];
};

/** What the page's source said about it: the AI's report, or nothing for a page read directly. */
type SourceInfo = { title: string | null; publishedDate: string; namesSeen: readonly string[]; rolesSeen: readonly string[] };

const DIRECT: SourceInfo = Object.freeze({ title: null, publishedDate: "unknown", namesSeen: [], rolesSeen: [] });

// ---------------------------------------------------------------------------------------------
// The session
// ---------------------------------------------------------------------------------------------

export type ResearchSession = ReturnType<typeof createResearchSession>;

export function createResearchSession(input: DiscoveryInput, deps: ResearchDeps, budget: ResearchBudget, prior?: PriorResearch) {
  const now = deps.now();
  const wait = deps.wait ?? realWait;
  const freeMailDomains = deps.freeMailDomains ?? FREE_MAIL_DOMAINS;
  const prices = pricesFor(deps.model);
  /** The business's own site: the row's, or one proven during the research (`verifyDomains()`). */
  let siteDomain = businessDomain(input) ?? prior?.siteDomain ?? null;
  let ownPagesRead = 0;
  let ownPagesFailed = 0;
  let contactPagesRead = 0;
  /** What the pages of the row's own website say about who and where the business is (`noteWhereabouts()`). */
  const whereabouts: SiteWhereabouts = { agrees: prior?.siteWhereabouts.agrees ?? false, otherStates: [...(prior?.siteWhereabouts.otherStates ?? [])] };
  /** Domains to look at, in the order seen, and those already looked at. */
  const candidateDomains = new Set<string>();
  const checkedDomains = new Set<string>();

  let over = false;
  let searchesUsed = 0;
  let pagesRead = 0;
  let usage: WebSearchUsage = NO_USAGE;
  /** The dearest single search so far: the next one may cost as much, so the cap is checked with it. */
  let dearestSearchUsd = 0;
  const sentQueries = new Set<string>();
  /** Keys of pages an earlier session read: never read again. */
  const priorPages = new Set<string>();
  for (const entry of prior?.trace ?? []) {
    if (entry.query !== null) sentQueries.add(entry.query);
    const key = entry.url === null ? null : pageKey(entry.url);
    if (key !== null) priorPages.add(key);
  }
  const pages = new Map<string, ReadPage>();
  const siteRequests = new Map<string, number>();
  /** Other sites that refused us or didn't answer: asked once, not again. */
  const refusedSites = new Set<string>();
  const records: CheckRecord[] = [];
  const recordKeys = new Set<string>();
  const checks = new Map<number, EvidenceCheck>();
  const accessLimits = new Map<string, AccessLimitedPage>();
  const knownDomains: KnownDomain[] = (prior?.knownDomains ?? []).map((known) => ({ ...known }));
  const channels: FoundChannel[] = [];
  const channelKeys = new Set<string>();
  const contactLinks: string[] = [];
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
    searchesSoFar: (prior?.searchesUsed ?? 0) + searchesUsed,
    pagesSoFar: (prior?.pagesRead ?? 0) + pagesRead,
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

  /** True when `url` is on the business's own website domain (not an alias). */
  const onOwnWebsite = (url: string) => {
    const host = parsePublicUrl(url)?.host;
    return siteDomain !== null && host !== undefined && registrableDomain(host) === siteDomain;
  };

  /**
   * A mail domain shown on the business's own website (not an alias), other than its own and not
   * free mail, is approved as an alternate (T04). One that doesn't start like the company's name is
   * approved only when it is the page's only other domain, no other is known, and the page isn't a
   * list of dealers: a dealer's address on the company's site is still the dealer's (seen live,
   * 2026-12-25). Earlier checks are redone with it.
   */
  const approveDomains = (page: ReadPage) => {
    if (!page.result.ok || page.injection || siteDomain === null || !onOwnWebsite(page.result.finalUrl)) return;
    const outside = new Set(page.shownEmails.map((email) => registrableDomain(mailDomain(email))).filter((domain) => domain !== siteDomain && !isFreeMail(domain)));
    const alone = outside.size === 1 && knownDomains.length === 0 && !listsOtherCompanies(page.result.finalUrl);
    for (const domain of outside) {
      if (knownDomains.some((known) => known.domain === domain)) continue;
      if (!alone && !domainStartsLikeCompany(domain, input.company)) continue;
      knownDomains.push({ domain, relation: "alternate" });
      checks.clear();
    }
  };

  /** Every address: an earlier session's sources first, then this session's, labelled over all accepted sources. */
  const addresses = (): FoundAddress[] => {
    const groups = new Map<string, FoundSource[]>();
    const firstSpelling = new Map<string, string>();
    const add = (email: string, source: FoundSource) => {
      const key = email.toLowerCase();
      if (!firstSpelling.has(key)) firstSpelling.set(key, email);
      groups.set(key, [...(groups.get(key) ?? []), source]);
    };
    for (const address of prior?.addresses ?? []) for (const source of address.sources) add(address.email, source);
    records.forEach((record, index) => {
      const page = pages.get(record.key) as ReadPage;
      add(record.email, {
        url: page.url,
        finalUrl: page.result.ok ? page.result.finalUrl : null,
        stage: record.stage,
        title: record.title,
        publishedDate: record.publishedDate,
        accessedAt: page.result.ok ? page.result.fetchedAt : null,
        namesSeen: record.namesSeen,
        rolesSeen: record.rolesSeen,
        check: checkOf(index),
      });
    });
    return [...groups.entries()].map(([key, sources]) => {
      const email = firstSpelling.get(key) as string;
      const labelSources = sources.flatMap((source): LabelSource[] =>
        source.check.verdict === "accepted" && source.finalUrl !== null
          ? [{ url: source.finalUrl, party: source.check.party, publishedDate: source.publishedDate, context: source.check.context ?? "", roleSeen: source.check.roleSeen }]
          : [],
      );
      const best = sources.reduce((top, source) => (VERDICT_RANK[source.check.verdict] > VERDICT_RANK[top.check.verdict] ? source : top));
      const [first, ...rest] = labelSources;
      const label = first === undefined ? null : labelFor({ email, sources: [first, ...rest], now });
      return { email, verdict: best.check.verdict, mailboxKind: best.check.mailboxKind, label, sources: sources.map((source) => ({ ...source })) };
    });
  };

  // --- Pages -----------------------------------------------------------------------------------

  const siteOf = (key: string) => registrableDomain(parsePublicUrl(key)?.host ?? key);
  /** True when no more requests may go to this page's site. */
  const siteFull = (key: string, planned = 0) => {
    const site = siteOf(key);
    return (siteRequests.get(site) ?? 0) + planned >= (site === siteDomain ? budget.ownSiteRequests : budget.requestsPerDomain);
  };
  /**
   * True when the company's name comes before `value` in `context`, within `evidence.nearbyChars`,
   * with no other number between them: in a directory, a number after another company's belongs to that one.
   */
  const isNextToCompany = (context: string, value: string) => {
    const at = context.indexOf(value);
    if (at < 0) return false;
    const { nearbyChars } = DISCOVERY_LIMITS.evidence;
    const before = context.slice(Math.max(0, at - nearbyChars), at).split(PHONE_IN_TEXT).at(-1) as string;
    const near = ` ${wordsOf(before).filter((word) => word !== "and").join(" ")} `;
    return companyNames(input.company).some((name) => near.includes(` ${companyWords(name).join(" ")} `));
  };
  // The per-site limit is per business, across its research (code guide section 7): the requests
  // an earlier session made count here too. Before TR-68 the Next Best Option started from zero,
  // so a business could make twice `requestsPerDomain` requests to one site.
  for (const entry of prior?.trace ?? []) {
    const key = entry.query === null && entry.url !== null ? pageKey(entry.url) : null;
    if (key === null) continue;
    siteRequests.set(siteOf(key), (siteRequests.get(siteOf(key)) ?? 0) + 1);
    if (entry.accessLimit !== null && siteOf(key) !== siteDomain && SITE_REFUSED.includes(entry.accessLimit)) refusedSites.add(siteOf(key));
  }

  /** Keeps the forms and phones of one of the business's own pages, and its links to contact pages on the same site. */
  const noteChannels = (stage: ResearchStage, page: ReadPage, info: SourceInfo) => {
    if (!page.result.ok || page.injection) return;
    const { finalUrl, fetchedAt, html } = page.result;
    const own = sameBusinessDomain(finalUrl, input, knownDomains);
    const found = extractContactChannels(html, finalUrl);
    const base = { url: page.url, finalUrl, stage, title: info.title, publishedDate: info.publishedDate, accessedAt: fetchedAt, party: own ? ("first" as const) : ("third" as const) };
    const keep = (channel: FoundChannel) => {
      // One number per site: a second site showing it is a second source (`rankRoutes()` joins them).
      const idOf = ({ kind, value, finalUrl: page }: FoundChannel) =>
        kind === "phone" ? `phone|${phoneKey(value)}|${registrableDomain(new URL(page).hostname)}` : `form|${pageKey(value)}`;
      const id = idOf(channel);
      if (channelKeys.has(id) || (prior?.channels ?? []).some((known) => idOf(known) === id)) return;
      channelKeys.add(id);
      channels.push(channel);
    };
    if (!own) {
      // A directory lists many numbers: only one right beside the company's name is the company's.
      for (const phone of found.phones) if (isNextToCompany(phone.context, phone.value)) keep({ kind: "phone", value: phone.value, context: phone.context, ...base });
      return;
    }
    if (found.form !== null) keep({ kind: "form", value: finalUrl, context: found.form.context, ...base });
    for (const phone of listsOtherCompanies(finalUrl) ? [] : found.phones) keep({ kind: "phone", value: phone.value, context: phone.context, ...base });
    if (!onOwnWebsite(finalUrl)) return;
    for (const link of found.links) {
      const key = pageKey(link);
      if (key !== null && onOwnWebsite(link) && !pages.has(key) && !priorPages.has(key) && !contactLinks.some((known) => pageKey(known) === key)) {
        contactLinks.push(link);
      }
    }
  };

  /** Asks for one page: the count for its site, the wait and the fetch. Nothing is kept yet. */
  const fetchOne = async (url: string, key: string): Promise<PageFetchResult> => {
    const site = siteOf(key);
    const requests = siteRequests.get(site) ?? 0;
    siteRequests.set(site, requests + 1);
    if (requests > 0) await settled(wait(budget.sameDomainDelayMs));
    try {
      return await settled(deps.fetchPage(url));
    } catch (error) {
      if (error === TIME_UP) throw error;
      return { ok: false, code: "unreachable" };
    }
  };

  /**
   * Notes whether a page of the row's own website fits the row: it writes the row's state, or shows
   * the contact's name. Otherwise the states of its addresses are kept: a site whose addresses are
   * all in other states may be another company with the same name (seen live, 2026-12-30).
   */
  const noteWhereabouts = (text: string) => {
    const state = input.state === null ? null : stateCode(input.state);
    if (state === null || input.website === null || whereabouts.agrees) return;
    const { addresses: states, named } = readStates(text);
    const words = ` ${wordsOf(text).join(" ")} `;
    const showsContact = input.contactName !== null && personNames(input.contactName).some((name) => wordsOf(name).length >= 2 && words.includes(` ${wordsOf(name).join(" ")} `));
    whereabouts.agrees = showsContact || states.includes(state) || named.includes(state);
    for (const other of states) if (other !== state && !whereabouts.otherStates.includes(other)) whereabouts.otherStates.push(other);
  };

  /** Reads one new page: the fetch, then `keepPage()`. */
  const readPage = async (stage: ResearchStage, url: string, key: string): Promise<ReadPage> => keepPage(stage, url, key, await fetchOne(url, key));

  /** Keeps one fetched page: the count, its emails and the trace entry. */
  const keepPage = (stage: ResearchStage, url: string, key: string, fetched: PageFetchResult): ReadPage => {
    let result = fetched;
    pagesRead += 1;
    const pageText = result.ok ? extractPageText(result.html, result.finalUrl) : null;
    /** Where the address led, whether or not the page had text: a redirect to the business's site is proof on its own. */
    const landedOn = result.ok ? result.finalUrl : null;
    // A page a script draws, or a bot check, answers with no text at all. That isn't "no email on it".
    if (pageText !== null && pageText.text === "" && pageText.emails.length === 0) result = { ok: false, code: "no_text" };
    const shown = pageText === null ? [] : pageText.emails.filter((email) => COUNTED_FORMS.includes(email.foundAs));
    const shownEmails = [...new Map(shown.map((email) => [email.value.toLowerCase(), email.value])).values()];
    // The same test `checkEvidence()` uses, so a page it rejects is never followed either (TR-68).
    const injection = result.ok && pageText !== null && (findInjection(pageText.text) || findInjection(result.html));
    const page: ReadPage = { url, result, landedOn, shownEmails, injection };
    pages.set(key, page);
    const entry = traceEntry({
      stage,
      query: null,
      url,
      outcome: !result.ok ? "access_limited" : shownEmails.length > 0 ? "email_found" : "no_email",
      accessLimit: result.ok ? null : result.code,
    });
    if (injection && result.ok) entry.reason = EVIDENCE_TEXT.possibleInjection(result.finalUrl);
    trace.push(entry);
    if (!result.ok && !onOwnWebsite(url) && SITE_REFUSED.includes(result.code)) refusedSites.add(siteOf(key));
    if (result.ok && pageText !== null && !injection && onOwnWebsite(result.finalUrl)) noteWhereabouts(pageText.text);
    if (onOwnWebsite(url)) {
      if (result.ok) ownPagesRead += 1;
      else ownPagesFailed += 1;
    }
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

  /** Records the emails to check on a page (the reported ones, then every one the business's own page shows) and its channels. */
  const recordPage = (stage: ResearchStage, key: string, page: ReadPage, emailsSeen: readonly string[], report: SourceInfo) => {
    const reported = emailsSeen.map(unscrambled);
    const info: SourceInfo = page.result.ok
      ? { ...report, title: report.title ?? pageTitle(page.result.html), publishedDate: pageDate(page.result.html, report.publishedDate, now) }
      : report;
    const record = (email: string) =>
      addRecord({ email, key, stage, title: info.title, publishedDate: info.publishedDate, namesSeen: [...info.namesSeen], rolesSeen: [...info.rolesSeen] });
    // A list of dealers holds their addresses, not the business's: only ones on its own domains count there.
    const dealers = page.result.ok && listsOtherCompanies(page.result.finalUrl);
    const isOurs = (email: string) => {
      const domain = registrableDomain(mailDomain(email));
      return domain === siteDomain || knownDomains.some((known) => known.domain === domain);
    };
    for (const email of reported) if (!dealers || isOurs(email.trim())) record(email.trim());
    if (page.result.ok && !page.injection) {
      const own = sameBusinessDomain(page.result.finalUrl, input, knownDomains);
      for (const email of page.shownEmails) {
        // On another site, only what may be this business's: the AI often misses a protected address.
        const domain = registrableDomain(mailDomain(email));
        const mayBeOurs = isOurs(email) || (own && !dealers) || domainFitsCompany(domain, input.company);
        if (mayBeOurs) record(email);
      }
    }
    for (const email of [...reported, ...page.shownEmails]) noteDomain(mailDomain(email), looksLikePersonsAddress(email, input));
    if (siteDomain === null) noteDomain(parsePublicUrl(page.url)?.host ?? "", false);
    noteChannels(stage, page, info);
  };

  /**
   * Reads one page directly (no search): the homepage, or a contact page the business's own site
   * links to. Gives "page_limit" when no page is left; skips a page already read or past the site's limit.
   */
  const readDirect = async (stage: ResearchStage, url: string): Promise<StopReason | null> => {
    const key = pageKey(url);
    if (key === null || pages.has(key) || priorPages.has(key)) return null;
    if (pagesRead >= budget.pages) return "page_limit";
    if (siteFull(key)) return null;
    const page = await readPage(stage, url, key);
    noteAccessLimit(stage, key, page, true);
    recordPage(stage, key, page, [], DIRECT);
    return null;
  };

  /** Remembers a domain worth one look: it starts like the company's name, or the person's address is on it. */
  const noteDomain = (host: string, personsAddress: boolean) => {
    const domain = registrableDomain(host);
    if (parsePublicUrl(domain) === null || domain === siteDomain || isFreeMail(domain)) return;
    if (personsAddress || domainStartsLikeCompany(domain, input.company)) candidateDomains.add(domain);
  };

  /** True when a homepage is this business's: it names the company, and its city or state. */
  const isBusinessHomepage = (page: ReadPage) => {
    if (!page.result.ok || page.injection) return false;
    const { text } = extractPageText(page.result.html, page.result.finalUrl);
    const words = ` ${wordsOf(text).filter((word) => word !== "and").join(" ")} `;
    const shows = (list: readonly string[]) => list.length > 0 && words.includes(` ${list.join(" ")} `);
    if (!companyNames(input.company).some((name) => shows(companyWords(name)))) return false;
    const { city, state } = input;
    // A two-letter state counts only as an address writes it (", CA"): "OR" and "IN" are also words.
    const inState = state !== null && (/^[a-z]{2}$/i.test(state) ? new RegExp(`,\\s*${state.toUpperCase()}\\b`).test(text) : shows(wordsOf(state)));
    return (city === null && state === null) || (city !== null && shows(wordsOf(city))) || inState;
  };

  /**
   * Looks at the website behind each domain noted so far, at most `fetching.domainChecks` for the
   * business. It becomes the business's when it leads to the business's own site, or, with no site
   * known, when its homepage is the business's. Its addresses are then checked again.
   */
  const verifyDomains = async (stage: ResearchStage) => {
    for (const domain of candidateDomains) {
      if (checkedDomains.has(domain) || domain === siteDomain || knownDomains.some((known) => known.domain === domain)) continue;
      if (checkedDomains.size >= fetching.domainChecks || pagesRead >= budget.pages) return;
      checkedDomains.add(domain);
      const url = `https://${domain}`;
      const key = pageKey(url) as string;
      if (priorPages.has(key) || (!pages.has(key) && siteFull(key))) continue;
      const page = pages.get(key) ?? (await readPage(stage, url, key));
      const landed = page.landedOn === null ? null : registrableDomain(new URL(page.landedOn).hostname);
      if (siteDomain === null && landed !== null && isBusinessHomepage(page)) {
        siteDomain = landed;
        ownPagesRead += 1;
        for (const found of new Set([domain, landed])) knownDomains.push({ domain: found, relation: "alternate" });
        checks.clear();
        approveDomains(page);
        recordPage(stage, key, page, [], DIRECT);
      } else if (siteDomain !== null && landed === siteDomain) {
        knownDomains.push({ domain, relation: "alternate" });
        checks.clear();
      }
    }
  };

  /** Reads the contact, team and about pages the business's own site links to, people first, at most `fetching.ownContactPages`. */
  const readContactPages = async (stage: ResearchStage): Promise<StopReason | null> => {
    while (contactPagesRead < fetching.ownContactPages) {
      const [link] = unreadContactLinks();
      if (link === undefined || siteFull(pageKey(link) as string)) return null;
      contactPagesRead += 1;
      const stop = await readDirect(stage, link);
      if (stop !== null) return stop;
    }
    return null;
  };

  const unreadContactLinks = () =>
    contactLinks
      .filter((link) => !pages.has(pageKey(link) as string))
      .map((link, index) => ({ link, index, rank: contactLinkRank(link) }))
      .sort((a, b) => a.rank - b.rank || a.index - b.index)
      .map(({ link }) => link);

  /** Reads and checks the pages of one search's reply. Gives "page_limit" when the page budget ran out. */
  const readSources = async (stage: ResearchStage, sources: readonly ResearchSource[], entry: SearchTraceEntry): Promise<StopReason | null> => {
    let overStep = 0;
    let overSite = 0;
    let siteLimit = budget.requestsPerDomain;
    let refused = 0;
    let notPublic = 0;
    let stop: StopReason | null = null;

    // First choose the pages, in the order reported, within every limit.
    const chosen = new Map<string, string>();
    const perSite = new Map<string, number>();
    const usable: { source: ResearchSource; key: string }[] = [];
    for (const source of sources) {
      const key = pageKey(source.url);
      if (key === null) {
        notPublic += 1;
        continue;
      }
      // Read by an earlier session: what it showed then was checked then.
      if (priorPages.has(key)) continue;
      if (!pages.has(key) && !chosen.has(key)) {
        const site = siteOf(key);
        if (refusedSites.has(site)) {
          refused += 1;
          continue;
        }
        if (chosen.size >= budget.pagesPerStep) {
          overStep += 1;
          continue;
        }
        if (pagesRead + chosen.size >= budget.pages) {
          stop = "page_limit";
          break;
        }
        if (siteFull(key, perSite.get(site) ?? 0)) {
          overSite += 1;
          siteLimit = site === siteDomain ? budget.ownSiteRequests : budget.requestsPerDomain;
          continue;
        }
        perSite.set(site, (perSite.get(site) ?? 0) + 1);
        chosen.set(key, source.url);
      }
      usable.push({ source, key });
    }

    // Then read them: different sites at once, one site's pages one after the other with the wait.
    const fetched = new Map<string, PageFetchResult>();
    await Promise.all(
      [...perSite.keys()].map(async (site) => {
        for (const [key, url] of chosen) if (siteOf(key) === site) fetched.set(key, await fetchOne(url, key));
      }),
    );
    // Kept in the order reported, so the same web gives the same result whichever site answers first.
    for (const [key, url] of chosen) keepPage(stage, url, key, fetched.get(key) as PageFetchResult);

    for (const { source, key } of usable) {
      const page = pages.get(key) as ReadPage;
      if (page.shownEmails.length > 0) entry.outcome = "email_found";
      noteAccessLimit(stage, key, page, onOwnWebsite(source.url));
      recordPage(stage, key, page, source.emailsSeen, {
        title: source.title ?? null,
        publishedDate: source.publishedDate,
        namesSeen: source.namesSeen,
        rolesSeen: source.rolesSeen,
      });
    }
    const notes = [
      overStep > 0 ? RESEARCH_TEXT.overStepLimit(overStep, budget.pagesPerStep) : null,
      refused > 0 ? RESEARCH_TEXT.siteRefused(refused) : null,
      overSite > 0 ? RESEARCH_TEXT.overSiteLimit(overSite, siteLimit) : null,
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

  /** True when `query` was sent before, in this session or an earlier one. */
  const wasSent = (query: string) => sentQueries.has(query);

  /**
   * Sends one query (the caller checked `searchLimit()` first) and reads its pages. The search is
   * traced and counted as it is sent, as a failed search: if the time limit cuts it off, it stays
   * in the trace and the count, since it may have been billed (TR-68). Its answer then fills in
   * the outcome, the retries and the searches it really used.
   */
  const runQuery = async (stage: ResearchStage, query: string): Promise<StopReason | null> => {
    sentQueries.add(query);
    const canRetry = budget.searches - searchesUsed >= 2;
    searchesUsed += 1;
    const entry = traceEntry({ stage, query, url: null, outcome: "failed" });
    trace.push(entry);
    const result = await settled(runResearchStep({ input, stage, query, canRetry, wait }, deps.webSearch));
    searchesUsed += result.searchesUsed - 1;
    usage = addUsage(usage, result.usage);
    dearestSearchUsd = Math.max(dearestSearchUsd, costOf({ ...result.usage, searches: result.searchesUsed }, prices));
    entry.outcome = result.ok ? "no_email" : result.code === "query_changed" ? "query_changed" : "failed";
    entry.retries = result.retries;
    entry.searchesSoFar = (prior?.searchesUsed ?? 0) + searchesUsed;
    if (!result.ok) return null;
    const stop = await readSources(stage, result.sources, entry);
    if (stop !== null) return stop;
    await verifyDomains(stage);
    return readContactPages(stage);
  };

  /**
   * Runs `work` inside the time limit. On the limit: "time_limit", and nothing more is sent or read.
   * An abort (`deps.signal`: the browser went away) ends it the same way, at once.
   */
  const run = <R extends string>(work: () => Promise<R>): Promise<R | "time_limit"> => {
    const { signal } = deps;
    if (signal?.aborted) {
      over = true;
      return Promise.resolve("time_limit" as const);
    }
    const timed = withTimeout<R | "time_limit", "time_limit">(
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
    if (signal === undefined) return timed;
    return new Promise<R | "time_limit">((resolve, reject) => {
      const onAbort = () => {
        over = true;
        resolve("time_limit");
      };
      signal.addEventListener("abort", onAbort, { once: true });
      timed.then(resolve, reject).finally(() => signal.removeEventListener("abort", onAbort));
    });
  };

  return {
    run,
    readDirect,
    readContactPages,
    verifyDomains,
    runQuery,
    searchLimit,
    wasSent,
    addresses,
    /** Links to contact pages on the business's own website, seen but not read yet. */
    contactLinks: unreadContactLinks,
    /** The approved alternate domains, as mail domains for `buildQueries()`. */
    observedMailDomains: () => knownDomains.map((known) => known.domain),
    /** What this session found and spent, copied, so a result never changes after it is returned. */
    snapshot: () => ({
      addresses: addresses(),
      channels: [...(prior?.channels ?? []), ...channels].map((channel) => ({ ...channel })),
      contactLinks: unreadContactLinks(),
      siteDomain,
      /** Pages of the business's own site were tried and none could be read: a real gap in the search. */
      ownSiteUnread: ownPagesFailed > 0 && ownPagesRead === 0,
      siteWhereabouts: { agrees: whereabouts.agrees, otherStates: [...whereabouts.otherStates] },
      accessLimits: [...accessLimits.values()].map((page) => ({ ...page })),
      knownDomains: knownDomains.map((known) => ({ ...known })),
      trace: trace.map((entry) => ({ ...entry })),
      searchesUsed,
      pagesRead,
      usage: { ...usage },
      costUsd: costSoFar(),
    }),
  };
}
