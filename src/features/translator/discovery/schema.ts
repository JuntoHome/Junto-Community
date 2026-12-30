/**
 * The shapes of contact discovery, each defined once as a zod schema (TR-58).
 *
 * Capability: the word lists (evidence labels, statuses, route types and scopes, research
 * stages) with the words shown to users; `normalizeWebsite()`; and the five shapes every later
 * ticket passes around: the input for one business, a piece of evidence, a contact route, a
 * search trace entry and the result envelope.
 * - Every object is strict at every level, so an extra key is refused.
 * - Every string and list has a cap, imported from `limits.ts`.
 * - Every type is `z.infer` of a schema here (re-exported by `types.ts`). Never write one out by hand.
 * - The labels and statuses are short machine values. The words shown to users live in one
 *   `..._WORDS` map per list, typed `Record<Value, string>`, so a new value without its words
 *   doesn't compile. The evidence labels and the statuses use the roadmap's words (#134,
 *   section 5) exactly.
 * Privacy: `discoveryInputSchema` is the server's check of the six fields that leave the browser
 * (`pickDiscoveryFields()`, `fields.ts`). It has no record ID, and refuses any other key.
 * This module is pure (zod only, no React, no I/O).
 */
import { z } from "zod";
import { looksLikeContactData } from "../ai/guardrails";
import { DISCOVERY_LIMITS } from "./limits";

const { research, sizes } = DISCOVERY_LIMITS;

// ---------------------------------------------------------------------------------------------
// Word lists shown to users
// ---------------------------------------------------------------------------------------------

/** How well a contact route is backed by its evidence. No High/Medium/Low, no percentages. */
export const EVIDENCE_LABELS = [
  "officially_published",
  "independently_corroborated",
  "published_not_fully_corroborated",
  "historical",
  "conflicting_unresolved",
] as const;
export type EvidenceLabel = (typeof EVIDENCE_LABELS)[number];
/** The roadmap's words (section 5), exactly. */
export const EVIDENCE_LABEL_WORDS = Object.freeze({
  officially_published: "officially published",
  independently_corroborated: "independently corroborated",
  published_not_fully_corroborated: "published, not fully corroborated",
  historical: "historical",
  conflicting_unresolved: "conflicting/unresolved",
} satisfies Record<EvidenceLabel, string>);

/** What was found for the person in the row. A Next Best Option never changes it. */
export const TARGET_STATUSES = [
  "accepted",
  "not_established",
  "unresolved_at_limit",
  "access_limited",
  "not_searched",
] as const;
export type TargetStatus = (typeof TARGET_STATUSES)[number];
/** The roadmap's words (section 5), except `access_limited`: "incomplete/access-limited" didn't say what was missing (2026-12-25). */
export const TARGET_STATUS_WORDS = Object.freeze({
  accepted: "accepted",
  not_established: "not established after the full search",
  unresolved_at_limit: "unresolved at the limit",
  access_limited: "not every step got an answer",
  not_searched: "not searched",
} satisfies Record<TargetStatus, string>);

/** How the business can be reached. */
export const PATHWAY_STATUSES = ["accepted_email", "qualified_lead_only", "other_route", "none_established"] as const;
export type PathwayStatus = (typeof PATHWAY_STATUSES)[number];
/** The roadmap's words (section 5), exactly. */
export const PATHWAY_STATUS_WORDS = Object.freeze({
  accepted_email: "accepted email",
  qualified_lead_only: "qualified email lead only",
  other_route: "other appropriate route",
  none_established: "none established",
} satisfies Record<PathwayStatus, string>);

/** The kinds of contact route. The roadmap has no words for these; the words below are ours. */
export const ROUTE_TYPES = [
  "intended_named",
  "alternative_named",
  "general",
  "department",
  "branch",
  "corporate",
  "other_address",
  "form",
  "phone",
  "named_link",
] as const;
export type RouteType = (typeof ROUTE_TYPES)[number];
export const ROUTE_TYPE_WORDS = Object.freeze({
  intended_named: "named contact (the person in your list)",
  alternative_named: "another named contact",
  general: "general inbox",
  department: "department inbox",
  branch: "branch inbox",
  corporate: "corporate inbox",
  other_address: "company address, reader not named",
  form: "contact form",
  phone: "phone",
  named_link: "named contact page",
} satisfies Record<RouteType, string>);

/** What a route's `value` holds, by route type. A new route type doesn't compile until it has one. */
export const ROUTE_VALUE_KINDS = Object.freeze({
  intended_named: "email",
  alternative_named: "email",
  general: "email",
  department: "email",
  branch: "email",
  corporate: "email",
  other_address: "email",
  form: "https_url",
  phone: "phone",
  named_link: "https_url",
} as const satisfies Record<RouteType, "email" | "https_url" | "phone">);

/** Which part of the business a route reaches. */
export const ROUTE_SCOPES = ["local", "firm", "corporate"] as const;
export type RouteScope = (typeof ROUTE_SCOPES)[number];
export const ROUTE_SCOPE_WORDS = Object.freeze({
  local: "local",
  firm: "firm",
  corporate: "corporate",
} satisfies Record<RouteScope, string>);

/** The six research steps, in order (roadmap section 4). The Next Best Option reuses them. */
export const RESEARCH_STAGES = [
  "website",
  "email_trail",
  "business_profiles",
  "professional_ecosystem",
  "public_records",
  "historical",
] as const;
export type ResearchStage = (typeof RESEARCH_STAGES)[number];
/** The roadmap's names for the steps (section 4). */
export const RESEARCH_STAGE_WORDS = Object.freeze({
  website: "company website",
  email_trail: "email trail",
  business_profiles: "business profiles",
  professional_ecosystem: "professional ecosystem",
  public_records: "public records",
  historical: "historical sources",
} satisfies Record<ResearchStage, string>);

// ---------------------------------------------------------------------------------------------
// Machine values (not shown to users as they are)
// ---------------------------------------------------------------------------------------------

/** What a piece of evidence proves. */
export const EVIDENCE_PROVES = ["address", "role", "identity", "purpose"] as const;
export type EvidenceProof = (typeof EVIDENCE_PROVES)[number];

/** Who published a source: the business itself (`first`) or someone else (`third`). */
export const EVIDENCE_PARTIES = ["first", "third"] as const;
export type EvidenceParty = (typeof EVIDENCE_PARTIES)[number];

/** Why a page couldn't be read. Every one is an access limit, never "not found". */
export const PAGE_FETCH_CODES = [
  "bad_url",
  "blocked_address",
  "blocked_site",
  "robots",
  "too_many_redirects",
  "too_big",
  "timeout",
  "wrong_type",
  "login_or_paywall",
  "http_error",
  "unreachable",
  /** The page answered, but holds no text: it is drawn by a script, a bot check, or a scanned PDF. */
  "no_text",
] as const;
export type PageFetchCode = (typeof PAGE_FETCH_CODES)[number];

/** What one search or page read gave. */
export const TRACE_OUTCOMES = ["email_found", "no_email", "access_limited", "query_changed", "failed"] as const;
export type TraceOutcome = (typeof TRACE_OUTCOMES)[number];

/** Why research on one business stopped. */
export const STOP_REASONS = [
  "target_accepted",
  "all_steps_done",
  "search_limit",
  "page_limit",
  "time_limit",
  "cost_limit",
] as const;
export type StopReason = (typeof STOP_REASONS)[number];

/** The limits research can hit. Hitting one is never proof that nothing exists. */
export const LIMIT_KINDS = ["searches", "pages", "time", "cost"] as const;
export type LimitKind = (typeof LIMIT_KINDS)[number];

// ---------------------------------------------------------------------------------------------
// Web addresses
// ---------------------------------------------------------------------------------------------

/** A host written as an IPv4 address. `URL` has already turned number forms (2130706433, 0x7f000001) into this. */
const IPV4_HOST = /^\d{1,3}(?:\.\d{1,3}){3}$/;
/** Host name endings that only work inside a private network. */
const PRIVATE_SUFFIXES = [".local", ".internal", ".localhost"] as const;
/** The longest host name DNS allows. */
const MAX_HOST_CHARS = 253;

/**
 * `value` parsed as a public http(s) address, or null. Refused: any other scheme, a user name or
 * password, a port other than 80 or 443, any IP address (IPv4 in any written form, IPv6),
 * `localhost`, hosts ending in `.local`, `.internal` or `.localhost`, and single-label hosts
 * (no dot). A bare domain is read as `https://`. One trailing dot on the host is dropped.
 * Also the first check of every address `fetch-page.ts` reads (TR-60), before its DNS check.
 */
export function parsePublicUrl(value: string): { url: URL; host: string } | null {
  const text = value.trim();
  if (text === "" || /\s/.test(text)) return null;
  const withScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(text) ? text : `https://${text}`;
  let url: URL;
  try {
    url = new URL(withScheme);
  } catch {
    return null;
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") return null;
  if (url.username !== "" || url.password !== "") return null;
  // `URL` drops a scheme's own default port, but keeps 443 on http and 80 on https.
  if (url.port !== "" && url.port !== "80" && url.port !== "443") return null;
  const host = url.hostname.toLowerCase().replace(/\.$/, "");
  if (host === "" || host.length > MAX_HOST_CHARS) return null;
  if (host.startsWith("[") || IPV4_HOST.test(host)) return null;
  if (host === "localhost" || PRIVATE_SUFFIXES.some((suffix) => host.endsWith(suffix))) return null;
  const labels = host.split(".");
  if (labels.length < 2 || labels.some((label) => label === "")) return null;
  return { url, host };
}

/**
 * A business's website in its one canonical form, `https://<host>`, or null when it can't be
 * researched safely (TR-58). Used by `discoveryInputSchema` and `pickDiscoveryFields()`.
 * Accepts `http(s)://...` or a bare domain; lowercases the host and turns international names
 * into punycode (both by `URL`); drops the path, query, fragment and port 80 or 443. Null for
 * everything `parsePublicUrl()` refuses.
 */
export function normalizeWebsite(value: string): string | null {
  const parsed = parsePublicUrl(value);
  return parsed === null ? null : `https://${parsed.host}`;
}

/** True when `value` is a full public http(s) address (a page, not only a site). */
const isPageUrl = (value: string) => /^https?:\/\//i.test(value) && parsePublicUrl(value) !== null;

/** True when `value` is a full public https address. */
const isHttpsPageUrl = (value: string) => /^https:\/\//i.test(value) && parsePublicUrl(value) !== null;

/** Fewest and most digits a phone number has (E.164 allows 15). */
const PHONE_DIGITS = { min: 7, max: 15 } as const;
/** Digits with an optional leading `+`, and spaces, dots, dashes or round brackets between them. */
const PHONE_TEXT = /^\+?[\d\s().-]+$/;
const isPhone = (value: string) => {
  const digits = value.match(/\d/g)?.length ?? 0;
  return PHONE_TEXT.test(value) && digits >= PHONE_DIGITS.min && digits <= PHONE_DIGITS.max;
};

const EMAIL = z.email();
const isEmail = (value: string) => EMAIL.safeParse(value).success;

/** True when a route's `value` has the form its type needs (`ROUTE_VALUE_KINDS`). */
function routeValueFits(routeType: RouteType, value: string): boolean {
  switch (ROUTE_VALUE_KINDS[routeType]) {
    case "email":
      return isEmail(value);
    case "https_url":
      return isHttpsPageUrl(value);
    case "phone":
      return isPhone(value);
  }
}

// ---------------------------------------------------------------------------------------------
// Shared pieces
// ---------------------------------------------------------------------------------------------

const unique = (list: readonly unknown[]) => new Set(list).size === list.length;

/**
 * One of the five text fields sent for a business: 1 to 120 characters that don't look like
 * contact data (`looksLikeContactData()`, the Phase 2 rule). The website has its own rule.
 */
const fieldText = z
  .string()
  .trim()
  .min(1)
  .max(sizes.fieldChars)
  .refine((value) => !looksLikeContactData(value), "Looks like contact data.");

/** An evidence or route ID. */
const idSchema = z.string().min(1).max(sizes.idChars);
/** A short plain-text note. */
const noteText = z.string().trim().min(1).max(sizes.noteChars);
/** A full public http(s) page address. */
const pageUrl = z.string().max(sizes.urlChars).refine(isPageUrl, "Must be a public http or https address.");
/** A whole number from 0. */
const count = z.number().int().min(0);
const modelName = z.string().min(1).max(sizes.modelChars);
const promptVersion = z.string().min(1).max(sizes.promptVersionChars);

// ---------------------------------------------------------------------------------------------
// The shapes
// ---------------------------------------------------------------------------------------------

/**
 * The six fields sent for one business the user ticked and confirmed, and nothing else. No
 * record ID: the browser keeps it and matches the result itself. The website, when there is
 * one, must already be in `normalizeWebsite()`'s canonical form.
 */
export const discoveryInputSchema = z.strictObject({
  company: fieldText,
  city: fieldText.nullable(),
  state: fieldText.nullable(),
  website: z
    .string()
    .max(sizes.websiteChars)
    .refine((value) => normalizeWebsite(value) === value, "Must be a plain https://host web address.")
    .nullable(),
  contactName: fieldText.nullable(),
  contactTitle: fieldText.nullable(),
});

/** One source page and what it proves. */
export const evidenceSchema = z.strictObject({
  evidenceId: idSchema,
  /** The page's title, or null when it has none. */
  sourceTitle: z.string().trim().min(1).max(sizes.sourceTitleChars).nullable(),
  url: pageUrl,
  /** When the page says it was published (YYYY-MM-DD), or "unknown". */
  publishedDate: z.union([z.iso.date(), z.literal("unknown")]),
  /** When our fetcher read the page (ISO date and time, UTC). */
  accessedAt: z.iso.datetime(),
  proves: z
    .array(z.enum(EVIDENCE_PROVES))
    .min(1)
    .max(EVIDENCE_PROVES.length)
    .refine(unique, "Each proof once."),
  /** A short excerpt of the page around what it proves. */
  context: z.string().trim().min(1).max(sizes.contextChars),
  party: z.enum(EVIDENCE_PARTIES),
  conflictNote: noteText.nullable(),
});

/** One way to reach the business: an email, a form, a phone number or a named contact page. */
export const contactRouteSchema = z
  .strictObject({
    routeId: idSchema,
    routeType: z.enum(ROUTE_TYPES),
    /** An email, an https address or a phone number, as `ROUTE_VALUE_KINDS` says for the route type. */
    value: z.string().min(1).max(sizes.urlChars),
    recipientName: fieldText.nullable(),
    recipientRole: fieldText.nullable(),
    scope: z.enum(ROUTE_SCOPES),
    evidenceLabel: z.enum(EVIDENCE_LABELS),
    evidenceIds: z.array(idSchema).min(1).max(sizes.evidencePerBusiness).refine(unique, "Each evidence ID once."),
    dateNote: noteText.nullable(),
    nextAction: noteText,
  })
  .refine((route) => routeValueFits(route.routeType, route.value), {
    message: "The value doesn't fit the route type.",
    path: ["value"],
  });

/** The most searches and pages one business can use: named research plus the Next Best Option. */
const MAX_SEARCHES = research.namedSearches + research.nextBestSearches;
const MAX_PAGES = research.namedPages + research.nextBestPages;

/** One search or one page read, in the order research did them. */
export const searchTraceEntrySchema = z
  .strictObject({
    stage: z.enum(RESEARCH_STAGES),
    /** The exact query our code sent, or null for a page read. Not trimmed: it is the exact text. */
    query: z.string().min(1).max(sizes.queryChars).nullable(),
    /** The page read, or null for a search. */
    url: pageUrl.nullable(),
    outcome: z.enum(TRACE_OUTCOMES),
    /** Why the page couldn't be read, when the outcome is `access_limited`; otherwise null. */
    accessLimit: z.enum(PAGE_FETCH_CODES).nullable(),
    retries: count,
    searchesSoFar: count.max(MAX_SEARCHES),
    pagesSoFar: count.max(MAX_PAGES),
    reason: noteText.nullable(),
    model: modelName,
    promptVersion,
  })
  .refine((entry) => entry.query !== null || entry.url !== null, "A trace entry has a query or a page.")
  .refine(
    (entry) => (entry.outcome === "access_limited") === (entry.accessLimit !== null),
    { message: "An access limit goes with the access_limited outcome only.", path: ["accessLimit"] },
  );

/** Everything research found for one business. The browser adds the record ID it kept. */
export const resultEnvelopeSchema = z
  .strictObject({
    targetStatus: z.enum(TARGET_STATUSES),
    pathwayStatus: z.enum(PATHWAY_STATUSES),
    /** The route to use first, or null when none was established. */
    primaryRouteId: idSchema.nullable(),
    otherRouteIds: z.array(idSchema).max(sizes.routesPerBusiness),
    /** Routes that are leads only (an email not accepted on its page). */
    leadIds: z.array(idSchema).max(sizes.routesPerBusiness),
    routes: z.array(contactRouteSchema).max(sizes.routesPerBusiness),
    evidence: z.array(evidenceSchema).max(sizes.evidencePerBusiness),
    trace: z.array(searchTraceEntrySchema).max(sizes.traceEntriesPerBusiness),
    reasonForStop: z.enum(STOP_REASONS),
    limitsHit: z.array(z.enum(LIMIT_KINDS)).max(LIMIT_KINDS.length).refine(unique, "Each limit once."),
    /** Plain text: what was found and why research stopped. */
    explanation: z.string().trim().min(1).max(sizes.explanationChars),
    /** What researching this business cost, in USD. z.number() refuses Infinity and NaN. */
    costUsd: z.number().min(0),
    model: modelName,
    promptVersion,
  })
  .superRefine((result, ctx) => {
    const routeIds = result.routes.map((route) => route.routeId);
    const evidenceIds = result.evidence.map((item) => item.evidenceId);
    const knownRoutes = new Set(routeIds);
    const knownEvidence = new Set(evidenceIds);
    const problem = (message: string, path: (string | number)[]) => ctx.addIssue({ code: "custom", message, path });

    if (!unique(routeIds)) problem("Duplicate route ID.", ["routes"]);
    if (!unique(evidenceIds)) problem("Duplicate evidence ID.", ["evidence"]);
    if (!unique(result.otherRouteIds)) problem("Duplicate route ID.", ["otherRouteIds"]);
    if (!unique(result.leadIds)) problem("Duplicate route ID.", ["leadIds"]);

    if (result.primaryRouteId !== null && !knownRoutes.has(result.primaryRouteId)) {
      problem("Unknown route ID.", ["primaryRouteId"]);
    }
    result.otherRouteIds.forEach((id, index) => {
      if (!knownRoutes.has(id)) problem("Unknown route ID.", ["otherRouteIds", index]);
    });
    result.leadIds.forEach((id, index) => {
      if (!knownRoutes.has(id)) problem("Unknown route ID.", ["leadIds", index]);
    });
    result.routes.forEach((route, index) => {
      route.evidenceIds.forEach((id, at) => {
        if (!knownEvidence.has(id)) problem("Unknown evidence ID.", ["routes", index, "evidenceIds", at]);
      });
    });
  });

// ---------------------------------------------------------------------------------------------
// The route's lines (TR-65)
// ---------------------------------------------------------------------------------------------

/**
 * Why `/api/translator/discover` refused a request or stopped: the `code` of an error line. A
 * refused request (401 to 500) answers with one error line as JSON; a failure after the stream
 * started ends it with one error line.
 */
export const DISCOVER_ERROR_CODES = [
  "unauthorized",
  "forbidden",
  "unavailable",
  "bad_request",
  "too_large",
  "rate_limited",
  "no_credits",
  "server_error",
] as const;
export type DiscoverErrorCode = (typeof DISCOVER_ERROR_CODES)[number];

/**
 * One line of the route's NDJSON stream (one JSON object per line): `progress` as each research
 * step starts ("step 2 of 6"), then one `result`, or one `error`. The browser (TR-66) checks each
 * line with this schema.
 */
export const discoverLineSchema = z.discriminatedUnion("type", [
  z.strictObject({
    type: z.literal("progress"),
    step: z.number().int().min(1).max(RESEARCH_STAGES.length),
    of: z.literal(RESEARCH_STAGES.length),
    stage: z.enum(RESEARCH_STAGES),
  }),
  z.strictObject({ type: z.literal("result"), result: resultEnvelopeSchema }),
  z.strictObject({ type: z.literal("error"), code: z.enum(DISCOVER_ERROR_CODES), message: noteText }),
]);

/** The six fields sent for one business. */
export type DiscoveryInput = z.infer<typeof discoveryInputSchema>;
export type Evidence = z.infer<typeof evidenceSchema>;
export type ContactRoute = z.infer<typeof contactRouteSchema>;
export type SearchTraceEntry = z.infer<typeof searchTraceEntrySchema>;
export type ResultEnvelope = z.infer<typeof resultEnvelopeSchema>;
export type DiscoverLine = z.infer<typeof discoverLineSchema>;
