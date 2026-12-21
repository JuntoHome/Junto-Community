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
 * - approves a mail domain the business's own website shows as an `alternate` (T04);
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
  type KnownDomain,
  type LabelSource,
  type MailboxKind,
} from "./evidence-check";
import { DISCOVERY_PROMPT_VERSION } from "./instructions";
import { DISCOVERY_LIMITS } from "./limits";
import { extractContactChannels, extractPageText } from "./page-text";
import type { ResearchSource } from "./reply-schema";
import { runResearchStep } from "./run-step";
import { parsePublicUrl } from "./schema";
import { businessDomain } from "./steps";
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

const { sizes } = DISCOVERY_LIMITS;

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

/** A contact form or phone number on one of the business's own pages (TR-64). */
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
  /** The page's visible text around the form or number. */
  context: string;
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

/** What an earlier session found, for a session that carries on from it. */
export type PriorResearch = {
  addresses: readonly FoundAddress[];
  channels: readonly FoundChannel[];
  knownDomains: readonly KnownDomain[];
  trace: readonly SearchTraceEntry[];
  searchesUsed: number;
  pagesRead: number;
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

/** Thrown inside the work when the time limit has passed, so no further call is made. */
const TIME_UP = Symbol("time up");

/** One page our fetcher read (or tried to). */
type ReadPage = {
  /** The address our fetcher was asked for. */
  url: string;
  result: PageFetchResult;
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
  const ownDomain = businessDomain(input);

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
    return ownDomain !== null && host !== undefined && registrableDomain(host) === ownDomain;
  };

  /**
   * A mail domain shown on the business's own website (not an alias), other than its own and not
   * free mail, is approved as an alternate (T04). Earlier checks are redone with it.
   */
  const approveDomains = (page: ReadPage) => {
    if (!page.result.ok || page.injection || ownDomain === null || !onOwnWebsite(page.result.finalUrl)) return;
    for (const email of page.shownEmails) {
      const domain = registrableDomain(mailDomain(email));
      if (domain === ownDomain || isFreeMail(domain) || knownDomains.some((known) => known.domain === domain)) continue;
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
  // The per-site limit is per business, across its research (code guide section 7): the requests
  // an earlier session made count here too. Before TR-68 the Next Best Option started from zero,
  // so a business could make twice `requestsPerDomain` requests to one site.
  for (const entry of prior?.trace ?? []) {
    const key = entry.query === null && entry.url !== null ? pageKey(entry.url) : null;
    if (key !== null) siteRequests.set(siteOf(key), (siteRequests.get(siteOf(key)) ?? 0) + 1);
  }

  /** Keeps the forms and phones of one of the business's own pages, and its links to contact pages on the same site. */
  const noteChannels = (stage: ResearchStage, page: ReadPage, info: SourceInfo) => {
    if (!page.result.ok || page.injection || !sameBusinessDomain(page.result.finalUrl, input, knownDomains)) return;
    const { finalUrl, fetchedAt, html } = page.result;
    const found = extractContactChannels(html, finalUrl);
    const base = { url: page.url, finalUrl, stage, title: info.title, publishedDate: info.publishedDate, accessedAt: fetchedAt };
    const keep = (channel: FoundChannel) => {
      const id = `${channel.kind}|${channel.kind === "phone" ? channel.value.replace(/\D/g, "") : pageKey(channel.value)}`;
      if (channelKeys.has(id) || (prior?.channels ?? []).some((known) => known.kind === channel.kind && known.value === channel.value)) return;
      channelKeys.add(id);
      channels.push(channel);
    };
    if (found.form !== null) keep({ kind: "form", value: finalUrl, context: found.form.context, ...base });
    for (const phone of found.phones) keep({ kind: "phone", value: phone.value, context: phone.context, ...base });
    if (!onOwnWebsite(finalUrl)) return;
    for (const link of found.links) {
      const key = pageKey(link);
      if (key !== null && onOwnWebsite(link) && !pages.has(key) && !priorPages.has(key) && !contactLinks.some((known) => pageKey(known) === key)) {
        contactLinks.push(link);
      }
    }
  };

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
    const pageText = result.ok ? extractPageText(result.html, result.finalUrl) : null;
    const shown = pageText === null ? [] : pageText.emails.filter((email) => COUNTED_FORMS.includes(email.foundAs));
    const shownEmails = [...new Map(shown.map((email) => [email.value.toLowerCase(), email.value])).values()];
    // The same test `checkEvidence()` uses, so a page it rejects is never followed either (TR-68).
    const injection = result.ok && pageText !== null && (findInjection(pageText.text) || findInjection(result.html));
    const page: ReadPage = { url, result, shownEmails, injection };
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
  const recordPage = (stage: ResearchStage, key: string, page: ReadPage, reported: readonly string[], info: SourceInfo) => {
    const record = (email: string) =>
      addRecord({ email, key, stage, title: info.title, publishedDate: info.publishedDate, namesSeen: [...info.namesSeen], rolesSeen: [...info.rolesSeen] });
    for (const email of reported) record(email.trim());
    if (page.result.ok && sameBusinessDomain(page.result.finalUrl, input, knownDomains)) {
      for (const email of page.shownEmails) record(email);
    }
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
    if ((siteRequests.get(siteOf(key)) ?? 0) >= budget.requestsPerDomain) return null;
    const page = await readPage(stage, url, key);
    noteAccessLimit(stage, key, page, true);
    recordPage(stage, key, page, [], DIRECT);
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
      // Read by an earlier session: what it showed then was checked then.
      if (priorPages.has(key)) continue;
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
      recordPage(stage, key, page, source.emailsSeen, {
        title: source.title ?? null,
        publishedDate: source.publishedDate,
        namesSeen: source.namesSeen,
        rolesSeen: source.rolesSeen,
      });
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
    const result = await settled(runResearchStep({ input, stage, query, canRetry }, deps.webSearch));
    searchesUsed += result.searchesUsed - 1;
    usage = addUsage(usage, result.usage);
    dearestSearchUsd = Math.max(dearestSearchUsd, costOf({ ...result.usage, searches: result.searchesUsed }, prices));
    entry.outcome = result.ok ? "no_email" : result.code === "query_changed" ? "query_changed" : "failed";
    entry.retries = result.retries;
    entry.searchesSoFar = (prior?.searchesUsed ?? 0) + searchesUsed;
    return result.ok ? readSources(stage, result.sources, entry) : null;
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
    runQuery,
    searchLimit,
    wasSent,
    addresses,
    /** Links to contact pages on the business's own website, seen but not read yet. */
    contactLinks: () => contactLinks.filter((link) => !pages.has(pageKey(link) as string)),
    /** The approved alternate domains, as mail domains for `buildQueries()`. */
    observedMailDomains: () => knownDomains.map((known) => known.domain),
    /** What this session found and spent, copied, so a result never changes after it is returned. */
    snapshot: () => ({
      addresses: addresses(),
      channels: [...(prior?.channels ?? []), ...channels].map((channel) => ({ ...channel })),
      contactLinks: contactLinks.filter((link) => !pages.has(pageKey(link) as string)),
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
