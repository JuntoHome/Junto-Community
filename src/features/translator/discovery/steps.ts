/**
 * Capability: the six research steps, in order, and the exact search queries for each (TR-62).
 * Input: the six fields of one business, and what earlier steps observed (`QueryContext`).
 * Output: `RESEARCH_STEPS`, each with its stage, label, purpose and `buildQueries()`, which gives
 * the exact query strings in order. Our code writes every query; the AI never does.
 *
 * Query rules (every template lives in this file):
 * - Double quotes and backslashes are removed from values before they go in, so a value can't
 *   open or close a quoted phrase. Spaces are collapsed.
 * - The company is searched without its legal ending ("Acme Baking Company", not "..., Inc."), and
 *   a row with two names ("A / B") is searched by each: a page rarely shows the row's whole text.
 *   The person is searched without middle initials (`names.ts`).
 * - The city and state are added when the row has them, and left out when it doesn't.
 * - A query is skipped when a value it needs is missing, or when it would be longer than
 *   `sizes.queryChars` (skipped, not cut, so a quote is never left open).
 * - The domain is the registrable domain of the website (`registrableDomain()`, TR-61), so
 *   `www.` is dropped. With no website, every domain query is skipped and step 1 looks for the
 *   company's own site instead (`research-session.ts` proves it before using it).
 * - `"@{domain}" email` keeps the quotes, the `@` and the full domain, and is never filtered by
 *   the person's name (TR-57 question 1: the exact query is kept, `@` included).
 * - Step 1 uses `site:{domain}`, which TR-57 found is always kept exactly, with the domain as an
 *   allowed domain only as an extra: TR-57 (question 6) couldn't show that filter works. The
 *   research loop (TR-63) also reads the website itself.
 * - `context.observedMailDomains` holds mail domains seen on fetched pages in earlier steps
 *   (T04), so a later query can follow observed evidence. It holds domains only: a value with an
 *   `@`, or anything else that isn't a domain, is dropped, so a guessed address can never reach
 *   a query.
 * - The Next Best Option (TR-64) has its own few queries, `nextBestQueries(input)`, for other ways
 *   into the business: contact and staff pages, other inboxes on the domain, the local phone and
 *   email. Each belongs to a stage, so it goes with that stage's prompt and domain filter.
 * Privacy: uses only the six fields. This module is pure (no React, no I/O).
 */
import { registrableDomain } from "./evidence-check";
import { DISCOVERY_LIMITS } from "./limits";
import { companyNames, searchName } from "./names";
import { RESEARCH_STAGES, RESEARCH_STAGE_WORDS, type ResearchStage } from "./schema";
import type { DiscoveryInput } from "./types";

const { sizes } = DISCOVERY_LIMITS;

/** What earlier steps observed that a later query may use. Evidence only, never a guess. */
export type QueryContext = {
  /** Mail domains seen in emails on pages our fetcher read, such as an alternate domain (T04). */
  observedMailDomains: readonly string[];
};

/** The context before any step has run. */
export const EMPTY_QUERY_CONTEXT: QueryContext = Object.freeze({ observedMailDomains: Object.freeze([]) });

export type ResearchStep = {
  stage: ResearchStage;
  /** Shown in the progress line, for example "Company website". */
  label: string;
  /** What the step looks for. Also the step's paragraph in the research prompt. */
  purpose: string;
  /** The exact queries, in order. Empty when the business lacks every value the step needs. */
  buildQueries: (input: DiscoveryInput, context: QueryContext) => string[];
  /** Sites to keep the search on, as an extra only (TR-57 question 6), or undefined. */
  allowedDomains: (input: DiscoveryInput) => string[] | undefined;
};

/** Characters removed from a value: double quotes of every kind, and backslashes. */
const UNSAFE_IN_QUERY = /["“”„‟″\\]/g;

/** A value made safe to put in a query, or null when nothing is left. */
function clean(value: string | null): string | null {
  if (value === null) return null;
  const text = value.replace(UNSAFE_IN_QUERY, " ").replace(/\s+/g, " ").trim();
  return text === "" ? null : text;
}

/** A domain: dot-separated labels of letters, digits and inner hyphens, ending in letters. */
const DOMAIN = /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z][a-z0-9-]{0,61}[a-z0-9]$/;
/** The longest host name DNS allows. */
const MAX_DOMAIN_CHARS = 253;

/** The business's registrable domain, from its canonical `https://host` website, or null. */
export function businessDomain(input: DiscoveryInput): string | null {
  if (input.website === null) return null;
  return registrableDomain(new URL(input.website).hostname);
}

/** The observed mail domains that are real domains and not the business's own, lowercased, once each. */
function observedDomains(input: DiscoveryInput, context: QueryContext): string[] {
  const own = businessDomain(input);
  const domains = context.observedMailDomains
    .map((domain) => domain.trim().toLowerCase())
    .filter((domain) => domain.length <= MAX_DOMAIN_CHARS && DOMAIN.test(domain) && domain !== own);
  return [...new Set(domains)];
}

/** One query template: the text, or null when a value it needs is missing. */
type Template = string | null;

/** `"value"`, or null. */
const quoted = (value: string | null) => (value === null ? null : `"${value}"`);

/** The parts joined with spaces, or null when any part is missing. */
const join = (...parts: (string | null)[]): Template => (parts.some((part) => part === null) ? null : parts.join(" "));

/** The parts that are known, joined with spaces, or null when the first (the one the query is about) is missing. */
const joinKnown = (first: string | null, ...rest: (string | null)[]): Template =>
  first === null ? null : [first, ...rest.filter((part) => part !== null)].join(" ");

/** The templates that could be built and fit the cap, in order, each once. */
function finish(templates: Template[]): string[] {
  const queries = templates.filter((query): query is string => query !== null && query.length <= sizes.queryChars);
  return [...new Set(queries)];
}

/** The cleaned values every template may use. */
function valuesOf(input: DiscoveryInput) {
  const written = clean(input.company);
  const companies = written === null ? [] : companyNames(written);
  const person = clean(input.contactName);
  return {
    /** The company's main name, and every name the row gives it. */
    company: companies[0] ?? null,
    companies,
    city: clean(input.city),
    state: clean(input.state),
    name: person === null ? null : searchName(person),
    domain: businessDomain(input),
  };
}

/** "Company website", from the roadmap's words for the stage. */
const labelOf = (stage: ResearchStage) => {
  const words = RESEARCH_STAGE_WORDS[stage];
  return words.charAt(0).toUpperCase() + words.slice(1);
};

const noFilter = () => undefined;

/** Each stage's step. Keyed by stage, so a new stage fails to compile until it has a step. */
const STEPS: Record<ResearchStage, Omit<ResearchStep, "stage" | "label">> = {
  website: {
    purpose:
      "Look at the company's own website: its contact, staff, location and leadership pages, and relevant articles. If the site has many similar articles, look at no more than 3 of them, then move on.",
    buildQueries: (input) => {
      const { domain, name, company, city, state } = valuesOf(input);
      if (domain === null) return finish([joinKnown(quoted(company), city, state, "official website")]);
      const site = `site:${domain}`;
      return finish([join(site, "contact"), join(site, "team"), join(site, quoted(name))]);
    },
    allowedDomains: (input) => {
      const domain = businessDomain(input);
      return domain === null ? undefined : [domain];
    },
  },
  email_trail: {
    purpose: "Look for email addresses published on the company's domain, and pages that name the company or the person with an email.",
    buildQueries: (input, context) => {
      const { companies, name, domain } = valuesOf(input);
      return finish([
        join(quoted(domain === null ? null : `@${domain}`), "email"),
        ...companies.map((company) => join(quoted(company), "email")),
        join(quoted(name), quoted(domain)),
        ...observedDomains(input, context).map((observed) => join(quoted(`@${observed}`), "email")),
      ]);
    },
    allowedDomains: noFilter,
  },
  business_profiles: {
    purpose: "Look at public professional and business profile pages for the company. Never use a page that needs a login.",
    buildQueries: (input) => {
      const { company, city, state } = valuesOf(input);
      return finish([joinKnown(quoted(company), city, state, "contact")]);
    },
    allowedDomains: noFilter,
  },
  professional_ecosystem: {
    purpose:
      "Look at chambers of commerce, trade and member directories, resource guides, event programs and speaker pages that list the company.",
    buildQueries: (input) => {
      const { company } = valuesOf(input);
      return finish([join(quoted(company), "chamber OR directory OR member")]);
    },
    allowedDomains: noFilter,
  },
  public_records: {
    purpose: "Look at public business records, only for the company's identity or its business contact details.",
    buildQueries: (input) => {
      const { company, state } = valuesOf(input);
      return finish([joinKnown(quoted(company), state, "business")]);
    },
    allowedDomains: noFilter,
  },
  historical: {
    purpose:
      "Last resort: look for older pages that name the person at the company. Keep each page's date, and treat old details as uncertain.",
    buildQueries: (input) => {
      const { company, name } = valuesOf(input);
      return finish([join(quoted(name), quoted(company))]);
    },
    allowedDomains: noFilter,
  },
};

/** The six research steps, in the roadmap's order (section 4, `RESEARCH_STAGES`). */
export const RESEARCH_STEPS: readonly ResearchStep[] = Object.freeze(
  RESEARCH_STAGES.map((stage) => Object.freeze({ stage, label: labelOf(stage), ...STEPS[stage] })),
);

/** The step for `stage`. */
export const stepFor = (stage: ResearchStage): ResearchStep => ({ stage, label: labelOf(stage), ...STEPS[stage] });

/** One Next Best Option query, with the stage whose prompt and domain filter it goes with. */
export type NextBestQuery = { stage: ResearchStage; query: string };

/**
 * The Next Best Option's queries, in order (TR-64): other ways into the business, not the person.
 * The same rules as the steps' queries: a query missing a value is skipped, none is cut.
 */
export function nextBestQueries(input: DiscoveryInput): NextBestQuery[] {
  const { company, city, state, domain } = valuesOf(input);
  const site = domain === null ? null : `site:${domain}`;
  const templates: [ResearchStage, Template][] = [
    ["website", join(site, quoted("contact us"))],
    ["website", join(site, "staff OR team OR leadership OR about")],
    ["email_trail", join(quoted(domain === null ? null : `@${domain}`), "contact OR info OR office OR sales")],
    ["business_profiles", joinKnown(quoted(company), city, state, "phone")],
    ["business_profiles", joinKnown(quoted(company), city, state, "email")],
  ];
  const queries: NextBestQuery[] = [];
  for (const [stage, query] of templates) {
    if (query !== null && query.length <= sizes.queryChars && !queries.some((known) => known.query === query)) queries.push({ stage, query });
  }
  return queries;
}
