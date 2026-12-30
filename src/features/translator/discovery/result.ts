/**
 * Capability: the result envelope for one business (TR-64): the one object the screen (TR-66) and
 * the Excel file (TR-67) show.
 * Input: named research's outcome (`researchBusiness()`), the Next Best Option's (or null when it
 * didn't run), and `meta`: the six fields and the time now (it dates the labels of forms and phones).
 * Output: a `ResultEnvelope` checked by `resultEnvelopeSchema`:
 * - **Routes** from `rankRoutes()`, in its fixed order, at most `sizes.routesPerBusiness`: the
 *   accepted target first, then recommended routes, then leads. Each has its evidence (one item
 *   per route and page, at most `sizes.evidencePerBusiness`, every route keeping its first), its
 *   label, a date note and a next action.
 * - **`primaryRouteId`**: the accepted target, else the best recommended route, else null. A lead
 *   is never primary. `otherRouteIds` are the other recommended routes; `leadIds` the leads, kept
 *   apart.
 * - **The pathway status**: `accepted_email` (the target, or a recommended email route), else
 *   `other_route` (a form or phone), else `qualified_lead_only` (leads only), else `none_established`.
 * - **The target status and the stop reason** are named research's, never changed. `limitsHit`
 *   holds the limits either part hit; the trace is named research's entries then the Next Best
 *   Option's; the cost is both together.
 * - **The explanation**: two or three sentences, written by code from `RESULT_TEXT`, never by the
 *   AI: the person, the next best option, then what limits the answer.
 * The person in the row is never replaced or hidden: their own address is only ever the target or
 * a lead (`intended_named`), and another person is always `alternative_named`.
 * **A website that may be another company's** (its addresses are only in other states than the
 * row's, and it never names the row's contact): every route becomes a lead, and the explanation says so.
 * Deterministic. This module is pure (no React, no I/O).
 */
import type { DEPARTMENT_LOCAL_PARTS } from "./evidence-check";
import { failedStages, isFailedSearch } from "./failed-searches";
import { DISCOVERY_LIMITS } from "./limits";
import { registrableDomain } from "./evidence-check";
import { rankRoutes, type CandidateSource, type NextBestOption, type RouteCandidate } from "./next-best-option";
import type { NamedResearch } from "./research";
import { LIMIT_KINDS, RESEARCH_STAGE_WORDS, resultEnvelopeSchema } from "./schema";
import { stateCode, stateName } from "./us-states";
import type { ContactRoute, DiscoveryInput, Evidence, LimitKind, PathwayStatus, ResearchStage, ResultEnvelope, RouteType } from "./types";

const { sizes } = DISCOVERY_LIMITS;

/** What a department inbox is for, by its local part. */
const DEPARTMENT_WORDS: Readonly<Record<(typeof DEPARTMENT_LOCAL_PARTS)[number], string>> = Object.freeze({
  sales: "sales",
  support: "support",
  orders: "orders",
  purchasing: "purchasing",
  billing: "billing",
  careers: "jobs",
  hr: "staff matters",
  service: "service",
  parts: "parts",
  marketing: "marketing",
  wholesale: "wholesale orders",
  accounting: "accounting",
  payables: "invoices and payments",
  shipping: "shipping",
  jobs: "jobs",
});

/** Every word the envelope shows. Fixed text: the only values in it are the row's own contact name, a date and a department word. */
export const RESULT_TEXT = Object.freeze({
  found: {
    officially_published: (name: string) => `Found ${name}'s email on the company's own website.`,
    independently_corroborated: (name: string) => `Found ${name}'s email on two independent websites.`,
  },
  notFound: (name: string) => `Couldn't find an email for ${name}.`,
  /** An unverified address in their name is shown as a lead. */
  leadFound: (name: string) => `Couldn't verify an email for ${name}. A possible address is shown as a lead: check it before using it.`,
  noName: "Your list has no contact name we can search for at this business, so we looked for a way to reach the business itself.",
  conflict: (name: string) => `Found an email for ${name}, but the pages disagree about their role, so it isn't confirmed.`,
  notSearched: "This business wasn't searched: the budget had run out.",
  unconfirmed: "An address was reported but no page we could read showed it, so it isn't offered.",
  nextBest: {
    intended_named: "Your contact's own address is shown, with its sources.",
    alternative_named: "Another named person at the business is shown as the next best option, not in place of your contact.",
    branch: "The local branch publishes its own inbox, shown as the next best option.",
    department: "The company publishes a department inbox, shown as the next best option.",
    general: "The company publishes a general inbox, shown as the next best option.",
    corporate: "The head office publishes an inbox, shown as the next best option. It isn't the local branch.",
    other_address: "The company publishes another address, shown as the next best option. Its page doesn't say who reads it.",
    form: "The company's website has a contact form, shown as the next best option.",
    phone: "The company publishes a phone number, shown as the next best option.",
    named_link: "A contact page on the company's website is shown as the next best option.",
  } satisfies Record<RouteType, string>,
  /** Every address on the site is in other states and nothing on it fits the row: likely a company with the same name. */
  otherCompany: (states: readonly string[], state: string) =>
    `The website in your list may belong to another company: its addresses are in ${states.join(", ")}, not ${state}. Nothing found there counts as verified. Check the website first.`,
  leadsOnly: "Only unconfirmed leads were found: check them before using them.",
  /** After `leadFound`, which already says to check the person's lead. */
  otherLeadsToo: "The other contacts shown aren't confirmed either.",
  noRoute: "No other way to reach the business was established.",
  limit: {
    searches: "Stopped at the search limit before every step ran, so this isn't proof that no email exists.",
    pages: "Stopped at the page limit before every step ran, so this isn't proof that no email exists.",
    time: "Stopped at the time limit before every step ran, so this isn't proof that no email exists.",
    cost: "Stopped at the cost limit before every step ran, so this isn't proof that no email exists.",
  } satisfies Record<LimitKind, string>,
  /** What the user can do themselves is part of it: we never get past a login or robots.txt (T11, TR-68). */
  /** Every search of a step failed even after its retry (TR-68): that step wasn't done. */
  searchesFailed: (stages: readonly ResearchStage[]) =>
    `The web search didn't answer for ${stages.length === 1 ? "one step" : `${stages.length} steps`} (${stages.map((stage) => RESEARCH_STAGE_WORDS[stage]).join(", ")}), even when tried again. Search again later.`,
  /** Some searches failed, though their step got answers from others: said, but the search is complete. */
  someSearchesFailed: (count: number) => `${count === 1 ? "1 web search" : `${count} web searches`} didn't answer, even when tried again.`,
  ownSiteUnread: {
    blocked: "The company's own website refuses automated reading, so its pages weren't checked. You can visit it yourself.",
    no_text: "The company's own website is drawn by scripts we can't read, so its pages weren't checked. You can visit it yourself.",
    unreachable: "The company's own website didn't answer, so its pages weren't checked. You can try it yourself.",
  },
  someOwnUnread: "Some of the company's own pages couldn't be read, so check its website yourself too.",
  /** One source among many: said, but the search is complete. */
  othersBlocked: (count: number) =>
    `${count === 1 ? "1 other website" : `${count} other websites`} couldn't be read, so an address shown only there would be missed.`,
  nextBestLimit: "The search for another way in stopped at its limit.",
  nextAction: {
    target: "Write to your contact at this address.",
    alternative_named: "Another person at the business, not your contact. Write only if their role fits your request, and say who you hoped to reach.",
    branch: "The local branch's own inbox. Ask them to pass your message to the right person.",
    department: (words: string | null) =>
      words === null ? "A department's inbox. Ask them to pass your message to the right person." : `The ${words} inbox: use it for ${words}, or ask them to pass your message on.`,
    general: "The company's general inbox. Ask them to pass your message to the right person.",
    corporate: "The head office's inbox, not the local branch. Ask them to pass your message to the local branch.",
    other_address: "An address the company publishes. Its page doesn't say who reads it, so ask them to pass your message to the right person.",
    form: "Use the contact form on this page.",
    phone: "Call the company's public number.",
    named_link: "Use the contact details on this page.",
    leadConflict: "The pages disagree about this person's role. Check it before using this address.",
    leadHistorical: "Only old sources show this, so it may be out of date. Check it before using it.",
    lead: "Not confirmed: check this before using it.",
    leadOtherCompany: "This may belong to another company: check the website before using it.",
  },
  /** By month: a page's date is often only the web search's reading of it. */
  dated: (date: string) => `This page seems to be from ${new Date(date).toLocaleDateString("en-US", { month: "long", year: "numeric", timeZone: "UTC" })}.`,
  historical: "Only old sources show it, so it may be out of date.",
  roleDiffers: "This page gives the person another role than your list does.",
  /** Thrown when the envelope fails its own schema: a bug. Names no value. */
  invalid: "buildResultEnvelope: the envelope doesn't match resultEnvelopeSchema.",
});

export type ResultMeta = {
  /** The six fields of the business: the contact name and title go on the target's route and in the explanation. */
  input: DiscoveryInput;
  /** The time now (ISO date and time, UTC): it dates the labels of forms and phones. */
  now: string;
};

const EMAIL_TYPES: readonly RouteType[] = Object.freeze(["intended_named", "alternative_named", "branch", "department", "general", "corporate", "other_address"]);

/** At most this many states are named in the explanation. */
const STATES_NAMED = 3;

/**
 * The other states the row's website puts the business in, or null when the site fits the row or
 * says too little. An accepted target settles it: the site names the row's own contact.
 */
function otherCompanyStates(named: NamedResearch, nextBest: NextBestOption | null, input: DiscoveryInput): string[] | null {
  const { agrees, otherStates } = nextBest?.siteWhereabouts ?? named.siteWhereabouts;
  if (named.targetStatus === "accepted" || agrees || otherStates.length === 0 || input.state === null) return null;
  return otherStates.slice(0, STATES_NAMED).map(stateName);
}

function nextActionFor(candidate: RouteCandidate, otherCompany: boolean): string {
  const text = RESULT_TEXT.nextAction;
  if (otherCompany) return text.leadOtherCompany;
  if (candidate.standing === "target") return text.target;
  if (candidate.standing === "lead") {
    if (candidate.label === "conflicting_unresolved") return text.leadConflict;
    if (candidate.label === "historical") return text.leadHistorical;
    return text.lead;
  }
  switch (candidate.routeType) {
    case "department":
      return text.department(candidate.department === null ? null : DEPARTMENT_WORDS[candidate.department as keyof typeof DEPARTMENT_WORDS]);
    case "intended_named":
      return text.target;
    default:
      return text[candidate.routeType];
  }
}

function dateNoteFor(candidate: RouteCandidate): string | null {
  // Of the source shown with the route, never of another page.
  const [shown] = candidate.sources;
  if (shown.publishedDate !== "unknown") return RESULT_TEXT.dated(shown.publishedDate);
  // Old with no date: a web archive's copy.
  return candidate.label === "historical" ? RESULT_TEXT.historical : null;
}

/** One route's evidence item. */
function evidenceFor(id: string, source: CandidateSource): Evidence {
  return {
    evidenceId: id,
    sourceTitle: source.title,
    url: source.url,
    publishedDate: source.publishedDate as Evidence["publishedDate"],
    accessedAt: source.accessedAt,
    proves: [...source.proves],
    context: source.context,
    party: source.party,
    conflictNote: source.conflictNote ?? (source.roleDiffers ? RESULT_TEXT.roleDiffers : null),
  };
}

/** The evidence of every route: first each route's first source, then the rest in route order, up to the cap. */
function assignEvidence(candidates: readonly RouteCandidate[]) {
  const evidence: Evidence[] = [];
  const ids: string[][] = candidates.map(() => []);
  const take = (routeIndex: number, sourceIndex: number) => {
    if (evidence.length >= sizes.evidencePerBusiness) return;
    const id = `ev-${evidence.length + 1}`;
    evidence.push(evidenceFor(id, candidates[routeIndex].sources[sourceIndex]));
    ids[routeIndex].push(id);
  };
  candidates.forEach((_, routeIndex) => take(routeIndex, 0));
  candidates.forEach((candidate, routeIndex) => candidate.sources.slice(1).forEach((_, at) => take(routeIndex, at + 1)));
  return { evidence, ids };
}

function pathwayOf(candidates: readonly RouteCandidate[]): PathwayStatus {
  const established = candidates.filter((candidate) => candidate.standing !== "lead");
  if (established.some((candidate) => EMAIL_TYPES.includes(candidate.routeType))) return "accepted_email";
  if (established.length > 0) return "other_route";
  if (candidates.length > 0) return "qualified_lead_only";
  return "none_established";
}

/** The explanation: the person, then the next best option, then what limits the answer. */
function explain(named: NamedResearch, nextBest: NextBestOption | null, candidates: readonly RouteCandidate[], unconfirmed: number, input: DiscoveryInput, otherStates: string[] | null): string {
  const name = input.contactName;
  const target = candidates.find((candidate) => candidate.standing === "target");
  if (target !== undefined && name !== null && (target.label === "officially_published" || target.label === "independently_corroborated")) {
    return RESULT_TEXT.found[target.label](name);
  }
  const elsewhere = otherStates === null ? [] : [RESULT_TEXT.otherCompany(otherStates, stateName(stateCode(input.state ?? "") ?? ""))];
  if (named.targetStatus === "not_searched") return [RESULT_TEXT.notSearched, ...elsewhere].join(" ");

  const sentences: string[] = [];
  const conflicted = candidates.some((candidate) => candidate.routeType === "intended_named" && candidate.label === "conflicting_unresolved");
  const personLead = candidates.some((candidate) => candidate.routeType === "intended_named");
  sentences.push(
    name === null ? RESULT_TEXT.noName : conflicted ? RESULT_TEXT.conflict(name) : personLead ? RESULT_TEXT.leadFound(name) : RESULT_TEXT.notFound(name),
  );
  sentences.push(...elsewhere);
  if (unconfirmed > 0 && !personLead) sentences.push(RESULT_TEXT.unconfirmed);

  const primary = candidates.find((candidate) => candidate.standing === "recommended");
  if (primary !== undefined) sentences.push(RESULT_TEXT.nextBest[primary.routeType]);
  else if (candidates.some((candidate) => candidate.standing === "lead" && candidate.routeType !== "intended_named")) sentences.push(personLead ? RESULT_TEXT.otherLeadsToo : RESULT_TEXT.leadsOnly);
  else sentences.push(RESULT_TEXT.noRoute);

  if (named.limitsHit.length > 0) sentences.push(RESULT_TEXT.limit[named.limitsHit[0]]);
  if (named.ownSiteUnread) sentences.push(RESULT_TEXT.ownSiteUnread[unreadKind(named)]);
  else if (named.accessLimits.some((page) => page.keyPage && page.code !== "http_error" && page.code !== "too_big" && page.code !== "wrong_type")) sentences.push(RESULT_TEXT.someOwnUnread);
  // The search the time limit cut off was sent once: it didn't fail "even when tried again".
  const cutOff = named.limitsHit.includes("time") ? named.trace.findLast((entry) => entry.query !== null && entry.retries === 0 && isFailedSearch(entry)) : undefined;
  const failed = failedStages(named.trace.filter((entry) => entry !== cutOff));
  if (failed.length > 0) sentences.push(RESULT_TEXT.searchesFailed(failed));
  else if (named.limitsHit.length === 0) {
    const count = named.trace.filter(isFailedSearch).length;
    if (count > 0) sentences.push(RESULT_TEXT.someSearchesFailed(count));
  }
  if (named.limitsHit.length === 0 && (nextBest?.limitsHit.length ?? 0) > 0) sentences.push(RESULT_TEXT.nextBestLimit);
  const blocked = new Set(
    [...named.accessLimits, ...(nextBest?.accessLimits ?? [])]
      .filter((page) => !page.keyPage)
      .map((page) => registrableDomain(new URL(page.url).hostname)),
  );
  if (blocked.size > 0) sentences.push(RESULT_TEXT.othersBlocked(blocked.size));
  return sentences.join(" ");
}

/** Why the business's own site couldn't be read, from its first page tried. */
function unreadKind(named: NamedResearch): keyof typeof RESULT_TEXT.ownSiteUnread {
  const code = named.accessLimits.find((page) => page.keyPage)?.code;
  if (code === "no_text") return "no_text";
  return code === "robots" || code === "login_or_paywall" || code === "blocked_site" ? "blocked" : "unreachable";
}

export function buildResultEnvelope(named: NamedResearch, nextBest: NextBestOption | null, meta: ResultMeta): ResultEnvelope {
  const { input, now } = meta;
  const addresses = nextBest?.addresses ?? named.addresses;
  const channels = nextBest?.channels ?? named.channels;
  const targetEmail = named.targetStatus === "accepted" ? named.targetEmail : null;
  const ranked = rankRoutes(input, addresses, channels, targetEmail, now);
  // A website that may be another company's proves nothing about this one: all it gave are leads.
  const otherStates = otherCompanyStates(named, nextBest, input);
  const candidates = ranked.candidates
    .slice(0, sizes.routesPerBusiness)
    .map((candidate): RouteCandidate => (otherStates === null ? candidate : { ...candidate, standing: "lead" }));
  const { evidence, ids } = assignEvidence(candidates);

  const routes: ContactRoute[] = candidates.map((candidate, index) => ({
    routeId: `route-${index + 1}`,
    routeType: candidate.routeType,
    value: candidate.value,
    recipientName: candidate.routeType === "intended_named" ? input.contactName : candidate.recipientName,
    recipientRole: candidate.routeType === "intended_named" ? input.contactTitle : candidate.recipientRole,
    scope: candidate.scope,
    evidenceLabel: candidate.label,
    evidenceIds: ids[index],
    dateNote: dateNoteFor(candidate),
    nextAction: nextActionFor(candidate, otherStates !== null),
  }));
  const idsWith = (standing: RouteCandidate["standing"][]) => routes.filter((_, index) => standing.includes(candidates[index].standing)).map((route) => route.routeId);
  const established = idsWith(["target", "recommended"]);
  const limitsHit = LIMIT_KINDS.filter((kind) => named.limitsHit.includes(kind) || (nextBest?.limitsHit ?? []).includes(kind));

  const envelope: ResultEnvelope = {
    targetStatus: named.targetStatus,
    pathwayStatus: pathwayOf(candidates),
    primaryRouteId: established[0] ?? null,
    otherRouteIds: established.slice(1),
    leadIds: idsWith(["lead"]),
    routes,
    evidence,
    trace: [...named.trace, ...(nextBest?.trace ?? [])].map((entry) => ({ ...entry })),
    reasonForStop: named.reasonForStop,
    limitsHit,
    explanation: explain(named, nextBest, candidates, ranked.unconfirmed, input, otherStates),
    costUsd: named.costUsd + (nextBest?.costUsd ?? 0),
    model: named.model,
    promptVersion: named.promptVersion,
  };
  if (!resultEnvelopeSchema.safeParse(envelope).success) throw new Error(RESULT_TEXT.invalid);
  return envelope;
}
