/**
 * Capability: the Next Best Option (TR-64): the best other way into a business when the person's
 * own email wasn't accepted, kept apart from them and labelled, never put in their place.
 *
 * - `rankRoutes(input, addresses, channels, targetEmail, now)` turns what research found into
 *   route candidates, in a fixed order, each with the pages that support it. `result.ts` uses it
 *   for the envelope, and the Next Best Option uses it to know when it has found enough.
 * - `findNextBestOption(input, named, deps)` runs only when the target wasn't accepted:
 *   1. What named research found comes first. An accepted email route (another named person, a
 *      branch, department, general or corporate inbox) is enough: nothing more is searched.
 *   2. Otherwise it reads the contact pages the business's own site links to (no search), then
 *      sends `nextBestQueries()`, one by one, until an accepted email route turns up.
 *   3. Its own budget (`research.nextBestSearches`, `nextBestPages`, its own requests per site);
 *      the cost cap is shared with named research (it gets what named research left). After a
 *      named stop at the cost or time limit it only reuses what was found.
 *   It reads, checks, counts and traces through `research-session.ts`, as named research does,
 *   and never changes the target status.
 *
 * The order of routes (the ticket's fallback order): another named person, a branch inbox, a
 * department inbox, a general inbox, a corporate inbox, a contact form, a phone. Stronger evidence
 * moves a route up: routes are ranked by their label first (officially published, then
 * independently corroborated, then the rest), then by that order.
 * - A route is **recommended** when its address is accepted with an accepting label, a form or
 *   phone is on the business's own current pages, and, for another named person, their name and
 *   role (as the AI reported them) are in the page's own text near the address. Anything weaker is
 *   a **lead**. An address no page we read shows (the AI's claim only, or an unread page) is
 *   neither: it has no evidence to show (`unconfirmed` counts them).
 * - Inboxes: a `branch` route (scope `local`) when its local part or its page's path is the row's
 *   city (T06's `mesa@`, T13's `sedona@`); `corporate` (scope `corporate`) for a head office or
 *   parent mailbox (T06); otherwise `department` or `general` (scope `firm`), or `other_address` when
 *   nothing on the page says who reads it ("omar@"): never called a general inbox.
 * - One form, the contact page's own when there is one, and each phone number once however it is written.
 * Deterministic, never logs. This module is pure (every call goes through `deps`).
 */
import { cutText, sanitizeSummaryValue } from "../ai/guardrails";
import { DEPARTMENT_LOCAL_PARTS, labelFor } from "./evidence-check";
import { DISCOVERY_LIMITS } from "./limits";
import { companyNames, companyWords } from "./names";
import { contactLinkRank, phoneKey } from "./page-text";
import { ACCEPTING_LABELS, type NamedResearch } from "./research";
import {
  budgetFrom,
  createResearchSession,
  LIMIT_OF,
  type AccessLimitedPage,
  type FoundAddress,
  type FoundChannel,
  type FoundSource,
  type ResearchBudget,
  type ResearchDeps,
  type SiteWhereabouts,
} from "./research-session";
import { nextBestQueries } from "./steps";
import type { KnownDomain } from "./evidence-check";
import type {
  DiscoveryInput,
  EvidenceLabel,
  EvidenceParty,
  EvidenceProof,
  LimitKind,
  RouteScope,
  RouteType,
  SearchTraceEntry,
  StopReason,
  WebSearchUsage,
} from "./types";

const { research, time, cost, fetching, evidence, sizes } = DISCOVERY_LIMITS;

// ---------------------------------------------------------------------------------------------
// Route candidates
// ---------------------------------------------------------------------------------------------

/** One page that supports a route: an evidence item without its ID. */
export type CandidateSource = {
  url: string;
  title: string | null;
  publishedDate: string;
  accessedAt: string;
  proves: EvidenceProof[];
  context: string;
  party: EvidenceParty;
  /** The page gives the person another role than the row's (T13). */
  roleDiffers: boolean;
  /** `EVIDENCE_TEXT.possibleInjection`, or null. */
  conflictNote: string | null;
};

/** Where a candidate stands: the person's accepted address, a recommended route, or a lead only. */
export type RouteStanding = "target" | "recommended" | "lead";

export type RouteCandidate = {
  routeType: RouteType;
  /** An email, an https page (a form) or a phone number, as `ROUTE_VALUE_KINDS` says. */
  value: string;
  scope: RouteScope;
  standing: RouteStanding;
  label: EvidenceLabel;
  /** Another named person's name and role, from the page's own text (T05). Null for the rest. */
  recipientName: string | null;
  recipientRole: string | null;
  /** A department inbox's local part, one of `DEPARTMENT_LOCAL_PARTS` (sales, orders...), or null. */
  department: string | null;
  /** At least one: the business's own pages first, then in the order found. */
  sources: CandidateSource[];
};

export type RankedRoutes = {
  /** The target first, then recommended routes, then leads, each in order. Not capped. */
  candidates: RouteCandidate[];
  /** Addresses reported but shown on no page we could read (T08's snippet, T12's unread page): not offered. */
  unconfirmed: number;
};

/** The ticket's fallback order. `intended_named` is only ever the target or a lead, which go first. */
const TYPE_ORDER: readonly RouteType[] = Object.freeze([
  "intended_named",
  "alternative_named",
  "branch",
  "department",
  "general",
  "corporate",
  "other_address",
  "form",
  "phone",
  "named_link",
]);

/** Stronger evidence first: this is how a route moves up the order. */
const labelTier = (label: EvidenceLabel) => (label === "officially_published" ? 0 : label === "independently_corroborated" ? 1 : 2);

const EMAIL_TYPES: readonly RouteType[] = Object.freeze(["intended_named", "alternative_named", "branch", "department", "general", "corporate", "other_address"]);

/** True when `candidates` hold an accepted email route: the target, or a recommended inbox or person. */
export const hasEmailRoute = (candidates: readonly RouteCandidate[]) =>
  candidates.some((candidate) => candidate.standing !== "lead" && EMAIL_TYPES.includes(candidate.routeType));

/** Letters and digits only, lowercased: "Casa Grande" and "casa-grande" are both "casagrande". */
const squash = (text: string) => text.toLowerCase().replace(/[^a-z0-9]/g, "");

const localPartOf = (email: string) => email.slice(0, Math.max(0, email.lastIndexOf("@"))).toLowerCase();

/** True when the inbox is the row's city's: its local part, or a segment of its page's path, is the city. */
function namesCity(email: string, sources: readonly FoundSource[], city: string | null): boolean {
  if (city === null || squash(city) === "") return false;
  const wanted = squash(city);
  if (squash(localPartOf(email).split("+")[0]) === wanted) return true;
  return sources.some((source) => {
    if (source.finalUrl === null) return false;
    return new URL(source.finalUrl).pathname.split("/").some((segment) => squash(decodeURIComponentSafe(segment)) === wanted);
  });
}

function decodeURIComponentSafe(text: string): string {
  try {
    return decodeURIComponent(text);
  } catch {
    return text;
  }
}

/** The department a local part names (`sales`, `orders`...), or null. */
function departmentOf(email: string): string | null {
  const parts = localPartOf(email).split("+")[0].split(/[._-]/);
  return DEPARTMENT_LOCAL_PARTS.find((department) => parts.includes(department)) ?? null;
}

/** Where `needle` is in `haystack` as whole words, ignoring case, or -1. */
function wordIndex(haystack: string, needle: string): number {
  const escaped = needle.trim().replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/\s+/g, "\\s+");
  if (escaped === "") return -1;
  return haystack.search(new RegExp(`(?<![\\p{L}\\p{N}])${escaped}(?![\\p{L}\\p{N}])`, "iu"));
}

/**
 * Of `seen` (what the AI reported), the one the page's own text shows nearest the address, within
 * `evidence.nearbyChars`, made safe to show; or null. `skip` leaves out the row's own person.
 */
function nearestShown(context: string, email: string, seen: readonly string[], skip: string | null): string | null {
  const at = context.toLowerCase().indexOf(email.toLowerCase());
  if (at < 0) return null;
  let best: { text: string; distance: number } | null = null;
  for (const text of seen) {
    if (skip !== null && text.trim().toLowerCase() === skip.trim().toLowerCase()) continue;
    const index = wordIndex(context, text);
    if (index < 0) continue;
    const distance = index < at ? at - (index + text.length) : index - (at + email.length);
    if (distance > evidence.nearbyChars || (best !== null && distance >= best.distance)) continue;
    const safe = sanitizeSummaryValue(text, sizes.fieldChars);
    if (safe !== null) best = { text: safe, distance };
  }
  return best?.text ?? null;
}

/** The pages that may stand as evidence: read, with the address shown and what it proves. The business's own first: the source shown is the one its label rests on. */
function evidenceSources(sources: readonly FoundSource[], acceptedOnly: boolean): CandidateSource[] {
  const ownFirst = [...sources].sort((a, b) => Number(b.check.party === "first") - Number(a.check.party === "first"));
  return ownFirst.flatMap((source): CandidateSource[] => {
    const { check } = source;
    const usable = check.verdict === "accepted" || (!acceptedOnly && check.verdict === "lead");
    if (!usable || check.context === null || check.proves.length === 0 || source.finalUrl === null || source.accessedAt === null) return [];
    return [
      {
        url: source.finalUrl,
        title: source.title,
        publishedDate: source.publishedDate,
        accessedAt: source.accessedAt,
        proves: [...check.proves],
        context: cutText(check.context, sizes.contextChars),
        party: check.party,
        roleDiffers: check.roleSeen === "differs",
        conflictNote: check.conflictNote,
      },
    ];
  });
}

const isCompanyName = (text: string, company: string) =>
  companyNames(company).some((name) => ` ${companyWords(text).join(" ")} `.includes(` ${companyWords(name).join(" ")} `));

/**
 * A lead's label. No page accepted it, so it is never better than "not fully corroborated"; when
 * every page that shows it is old, it is historical, as a phone from the same page is.
 */
function leadLabel(email: string, sources: readonly CandidateSource[], now: string): EvidenceLabel {
  const [first, ...rest] = sources.map(({ url, party, publishedDate, context }) => ({ url, party, publishedDate, context, roleSeen: "not_shown" as const }));
  return labelFor({ email, sources: [first, ...rest], now }) === "historical" ? "historical" : "published_not_fully_corroborated";
}

/** One address as a candidate, or null when it is rejected, unrelated, private or has no page to show. */
function addressCandidate(input: DiscoveryInput, address: FoundAddress, targetEmail: string | null, now: string): RouteCandidate | null {
  const kind = address.mailboxKind;
  if (address.verdict === "rejected" || kind === "unrelated" || kind === "private") return null;
  const isTarget = targetEmail !== null && address.email.toLowerCase() === targetEmail.toLowerCase();
  const accepting = address.verdict === "accepted" && address.label !== null && ACCEPTING_LABELS.includes(address.label);
  let standing: RouteStanding = isTarget ? "target" : accepting ? "recommended" : "lead";
  let sources = evidenceSources(address.sources, standing !== "lead");
  if (sources.length === 0) return null;
  const label = address.label ?? leadLabel(address.email, sources, now);
  const base = { value: address.email, label, recipientName: null, recipientRole: null, department: null };

  if (kind === "named_person") {
    return { ...base, routeType: "intended_named", scope: "firm", standing: isTarget ? "target" : "lead", sources };
  }
  if (kind === "other_named_person") {
    let name: string | null = null;
    let role: string | null = null;
    for (const source of address.sources) {
      if (source.check.verdict !== "accepted" || source.check.context === null) continue;
      // The AI sometimes reports the company's own name as a person's.
      const people = source.namesSeen.filter((seen) => !isCompanyName(seen, input.company));
      name ??= nearestShown(source.check.context, address.email, people, input.contactName);
      role ??= nearestShown(source.check.context, address.email, source.rolesSeen, null);
    }
    if (standing === "recommended" && (name === null || role === null)) {
      standing = "lead";
      sources = evidenceSources(address.sources, false);
    }
    return { ...base, routeType: "alternative_named", scope: "firm", standing, recipientName: name, recipientRole: role, sources };
  }
  if (kind === "corporate") return { ...base, routeType: "corporate", scope: "corporate", standing, sources };
  if (namesCity(address.email, address.sources, input.city)) return { ...base, routeType: "branch", scope: "local", standing, sources };
  if (kind === "department") return { ...base, routeType: "department", scope: "firm", standing, department: departmentOf(address.email), sources };
  return { ...base, routeType: kind === "unnamed" ? "other_address" : "general", scope: "firm", standing, sources };
}

/** One form or phone, with every page that shows it, as a candidate. */
function channelCandidate(found: readonly [FoundChannel, ...FoundChannel[]], now: string): RouteCandidate {
  // The business's own page first: it is the source shown.
  const pages = [...found].sort((a, b) => Number(b.party === "first") - Number(a.party === "first"));
  const [channel] = pages;
  const labelSource = (page: FoundChannel) => ({ url: page.finalUrl, party: page.party, publishedDate: page.publishedDate, context: page.context, roleSeen: "not_shown" as const });
  const label = labelFor({ email: channel.value, sources: [labelSource(channel), ...pages.slice(1).map(labelSource)], now });
  return {
    routeType: channel.kind,
    value: channel.value,
    scope: "firm",
    standing: ACCEPTING_LABELS.includes(label) ? "recommended" : "lead",
    label,
    recipientName: null,
    recipientRole: null,
    department: null,
    sources: pages.map((page) => ({
      url: page.finalUrl,
      title: page.title,
      publishedDate: page.publishedDate,
      accessedAt: page.accessedAt,
      proves: ["purpose"],
      context: cutText(page.context, sizes.contextChars),
      party: page.party,
      roleDiffers: false,
      conflictNote: null,
    })),
  };
}

/** The channels to offer, each with its pages: the best form (an https page, a contact page first), then each phone number once. */
function groupChannels(channels: readonly FoundChannel[]): [FoundChannel, ...FoundChannel[]][] {
  const forms = channels.filter((channel) => channel.kind === "form" && /^https:\/\//i.test(channel.value));
  const form = forms.find((channel) => contactLinkRank(channel.value) === 1) ?? forms[0];
  const phones = new Map<string, [FoundChannel, ...FoundChannel[]]>();
  for (const channel of channels) {
    if (channel.kind !== "phone") continue;
    const known = phones.get(phoneKey(channel.value));
    if (known === undefined) phones.set(phoneKey(channel.value), [channel]);
    else known.push(channel);
  }
  // With a number of its own, the business's number on another site adds nothing but the risk of a wrong one.
  const groups = [...phones.values()];
  const own = groups.filter((group) => group.some((channel) => channel.party === "first"));
  return [...(form === undefined ? [] : [[form] as [FoundChannel]]), ...(own.length > 0 ? own : groups)];
}

/**
 * Departments that can pass a message to a decision-maker, or handle business enquiries. The rest
 * (invoices, parts, jobs, shipping...) come after a general inbox: they are the wrong door.
 */
const FRONT_DEPARTMENTS: readonly string[] = Object.freeze(["sales", "marketing", "wholesale", "purchasing"]);
const typeOrder = (candidate: RouteCandidate) =>
  candidate.routeType === "department" && !FRONT_DEPARTMENTS.includes(candidate.department ?? "") ? TYPE_ORDER.indexOf("general") + 0.5 : TYPE_ORDER.indexOf(candidate.routeType);

const STANDING_ORDER: Readonly<Record<RouteStanding, number>> = Object.freeze({ target: 0, recommended: 1, lead: 2 });

/** Every route research found, in the fixed order. `targetEmail` is the accepted target's, or null. */
export function rankRoutes(
  input: DiscoveryInput,
  addresses: readonly FoundAddress[],
  channels: readonly FoundChannel[],
  targetEmail: string | null,
  now: string,
): RankedRoutes {
  let unconfirmed = 0;
  const found: RouteCandidate[] = [];
  for (const address of addresses) {
    const candidate = addressCandidate(input, address, targetEmail, now);
    if (candidate !== null) found.push(candidate);
    else if (address.verdict === "lead" || address.verdict === "access_limited") unconfirmed += 1;
  }
  for (const group of groupChannels(channels)) found.push(channelCandidate(group, now));
  const order = (candidate: RouteCandidate) => [
    STANDING_ORDER[candidate.standing],
    candidate.standing === "recommended" ? labelTier(candidate.label) : 0,
    typeOrder(candidate),
  ];
  const candidates = found
    .map((candidate, index) => ({ candidate, index, key: order(candidate) }))
    .sort((a, b) => a.key[0] - b.key[0] || a.key[1] - b.key[1] || a.key[2] - b.key[2] || a.index - b.index)
    .map(({ candidate }) => candidate);
  return { candidates, unconfirmed };
}

// ---------------------------------------------------------------------------------------------
// The search
// ---------------------------------------------------------------------------------------------

/** The Next Best Option's own budget, from `limits.ts`. Its cost cap is what named research left of the business's. */
export const NEXT_BEST_BUDGET: Readonly<ResearchBudget> = Object.freeze({
  searches: research.nextBestSearches,
  pages: research.nextBestPages,
  pagesPerStep: research.pagesPerStep,
  requestsPerDomain: fetching.requestsPerDomain,
  ownSiteRequests: fetching.ownSiteRequests,
  sameDomainDelayMs: fetching.sameDomainDelayMs,
  timeMs: time.businessTimeoutMs,
  costUsd: cost.businessCapUsd,
});

/**
 * Why the Next Best Option stopped:
 * - `target_accepted`: it didn't run (the person's email was accepted);
 * - `earlier_findings`: named research had already found an accepted email route, or had stopped at
 *   the cost or time limit: nothing more was read or searched;
 * - `route_found`: an accepted email route turned up;
 * - `all_queries_done`: every page and query was tried;
 * - a limit: `search_limit`, `page_limit`, `time_limit`, `cost_limit`.
 */
export type NextBestStop = "target_accepted" | "earlier_findings" | "route_found" | "all_queries_done" | Extract<StopReason, `${string}_limit`>;

export type NextBestOption = {
  /** False when the target was accepted: nothing ran. */
  ran: boolean;
  reasonForStop: NextBestStop;
  /** The limit it hit, or none. */
  limitsHit: LimitKind[];
  /** Every address, named research's and its own, labelled over all their sources. */
  addresses: FoundAddress[];
  /** Every form and phone, named research's and its own. */
  channels: FoundChannel[];
  /** Pages it couldn't read (named research's are in `NamedResearch`). */
  accessLimits: AccessLimitedPage[];
  knownDomains: KnownDomain[];
  /** Named research's, with what its own pages add. */
  siteWhereabouts: SiteWhereabouts;
  /** Its own trace entries, after named research's. */
  trace: SearchTraceEntry[];
  /** Its own searches, pages, tokens and cost. */
  searchesUsed: number;
  pagesRead: number;
  usage: WebSearchUsage;
  costUsd: number;
};

/** The result when nothing is read or searched: named research's findings, nothing spent. */
function reuseOnly(named: NamedResearch, ran: boolean, reasonForStop: NextBestStop): NextBestOption {
  return {
    ran,
    reasonForStop,
    limitsHit: [],
    addresses: named.addresses.map((address) => ({ ...address, sources: address.sources.map((source) => ({ ...source })) })),
    channels: named.channels.map((channel) => ({ ...channel })),
    accessLimits: [],
    knownDomains: named.knownDomains.map((known) => ({ ...known })),
    siteWhereabouts: { agrees: named.siteWhereabouts.agrees, otherStates: [...named.siteWhereabouts.otherStates] },
    trace: [],
    searchesUsed: 0,
    pagesRead: 0,
    usage: { inputTokens: 0, cachedInputTokens: 0, outputTokens: 0 },
    costUsd: 0,
  };
}

export async function findNextBestOption(input: DiscoveryInput, named: NamedResearch, deps: ResearchDeps): Promise<NextBestOption> {
  if (named.targetStatus === "accepted") return reuseOnly(named, false, "target_accepted");
  const now = deps.now();
  const enough = (addresses: readonly FoundAddress[]) => hasEmailRoute(rankRoutes(input, addresses, [], null, now).candidates);
  if (enough(named.addresses) || named.limitsHit.includes("cost") || named.limitsHit.includes("time")) {
    return reuseOnly(named, true, "earlier_findings");
  }

  const budget = budgetFrom(NEXT_BEST_BUDGET, deps.limits);
  budget.costUsd = Math.max(0, budget.costUsd - named.costUsd);
  const session = createResearchSession(input, deps, budget, named);

  const work = async (): Promise<NextBestStop | StopReason> => {
    const tried = new Set<string>();
    for (;;) {
      const link = [...named.contactLinks, ...session.contactLinks()].find((url) => !tried.has(url));
      if (link === undefined) break;
      tried.add(link);
      const stop = await session.readDirect("website", link);
      if (stop !== null) return stop;
    }
    if (enough(session.addresses())) return "route_found";
    for (const { stage, query } of nextBestQueries(input)) {
      if (session.wasSent(query)) continue;
      const limit = session.searchLimit();
      if (limit !== null) return limit;
      const stop = await session.runQuery(stage, query);
      if (enough(session.addresses())) return "route_found";
      if (stop !== null) return stop;
    }
    return "all_queries_done";
  };

  const stopped = await session.run(work);
  const limit = LIMIT_OF[stopped as StopReason];
  const reasonForStop: NextBestStop = limit !== undefined ? (stopped as NextBestStop) : stopped === "route_found" ? "route_found" : "all_queries_done";
  const found = session.snapshot();
  return {
    ran: true,
    reasonForStop,
    limitsHit: limit === undefined ? [] : [limit],
    addresses: found.addresses,
    channels: found.channels,
    accessLimits: found.accessLimits,
    knownDomains: found.knownDomains,
    siteWhereabouts: found.siteWhereabouts,
    trace: found.trace,
    searchesUsed: found.searchesUsed,
    pagesRead: found.pagesRead,
    usage: found.usage,
    costUsd: found.costUsd,
  };
}
