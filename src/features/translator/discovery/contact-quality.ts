/**
 * Capability: how far a business's contacts can be trusted, for the Results table and the Excel
 * file: whether a route is verified, what kind of contact it is in a few words, and how many of
 * the sources the search tried could be read.
 * Input: a result envelope and its routes, as research returned them.
 * Output: fixed words and counts. Nothing here judges a route again: "verified" only reads the
 * evidence label and the lead list that `evidence-check.ts` and `next-best-option.ts` decided.
 * This module is pure (no React, no I/O).
 */
import { isFailedSearch } from "./failed-searches";
import type { ContactRoute, ResultEnvelope, RouteType } from "./types";

/** Verified: published on the company's own website, or on two independent ones. Everything else is unverified. */
export type Verification = "verified" | "unverified";

export const VERIFICATION_WORDS = Object.freeze({
  verified: "Verified",
  unverified: "Not verified",
} satisfies Record<Verification, string>);

const VERIFIED_LABELS: ReadonlySet<ContactRoute["evidenceLabel"]> = new Set(["officially_published", "independently_corroborated"]);

/** A lead is never verified, whatever its label says. */
export function routeVerification(route: ContactRoute, result: Pick<ResultEnvelope, "leadIds">): Verification {
  return VERIFIED_LABELS.has(route.evidenceLabel) && !result.leadIds.includes(route.routeId) ? "verified" : "unverified";
}

/** What each route type is called where there is little room ("Personal", "General inbox"). */
export const ROUTE_KIND_WORDS = Object.freeze({
  intended_named: "Personal",
  alternative_named: "Personal",
  general: "General inbox",
  department: "Department",
  branch: "Branch inbox",
  corporate: "Corporate inbox",
  other_address: "Company address",
  form: "Contact form",
  phone: "Phone",
  named_link: "Contact page",
} satisfies Record<RouteType, string>);

/** How many of the searches and pages a business's research tried gave an answer. */
export type SearchCoverage = { checked: number; total: number };

/**
 * A source is one web search or one page read in the trace. It was checked when it answered, with
 * or without an email on it; a failed search and a page that couldn't be read weren't.
 */
export function searchCoverage(result: Pick<ResultEnvelope, "trace">): SearchCoverage {
  const checked = result.trace.filter((entry) => !isFailedSearch(entry) && entry.outcome !== "access_limited" && entry.outcome !== "failed").length;
  return { checked, total: result.trace.length };
}
