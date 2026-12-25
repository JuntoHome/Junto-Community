/**
 * Only these six fields are sent for contact discovery. Do not add fields without the project lead.
 *
 * Capability: pick what may leave the browser for one business the user ticked (TR-58). It is
 * the third privacy boundary, after the file summary (TR-40) and the intro fields (TR-48).
 * Input: one ranked row (`RankedRow`, `ShortlistRow`) or anything with its normalized record.
 * Output: the six fields, which pass `discoveryInputSchema`, or the reason there are none.
 * Privacy: built field by field from the normalized display values, never by spreading the
 * record. Never reads the record ID, email, phone, address, ZIP, employees, employee range,
 * NAICS, industry, other executives or source values. Never logs.
 * This module is pure (no React, no I/O).
 */
import { sanitizeSummaryValue } from "../ai/guardrails";
import type { NormalizedRecord } from "../normalize/types";
import { DISCOVERY_LIMITS } from "./limits";
import { splitContact } from "./names";
import { normalizeWebsite, type DiscoveryInput } from "./schema";

// The reasons a business can't be researched. Plain language, no em-dashes.
export const FIELDS_TEXT = {
  noCompany: "This business has no company name in the file, so we can't look for its contacts.",
} as const;

/** What `pickDiscoveryFields()` reads: a ranked row or anything with its normalized record. */
export type DiscoverySource = { record: { normalized: NormalizedRecord } };

export type PickedDiscoveryFields = { ok: true; fields: DiscoveryInput } | { ok: false; reason: string };

/**
 * A text value's display `value`, cleaned by `sanitizeSummaryValue()` (line breaks and control
 * characters removed, spaces collapsed, anything that looks like an email, phone or website
 * dropped, cut to 120 characters), or null when unknown or dropped.
 */
function fieldText(field: NormalizedRecord["company"]): string | null {
  return field.known ? sanitizeSummaryValue(field.value, DISCOVERY_LIMITS.sizes.fieldChars) : null;
}

/** The website as `https://host` (`normalizeWebsite()`), or null when unknown or not safe to research. */
function website(field: NormalizedRecord["website"]): string | null {
  return field.known ? normalizeWebsite(field.value) : null;
}

/**
 * The six discovery fields of one row. A website that isn't a plain public address becomes null
 * and the row can still be researched. With no company name left, there is nothing to research,
 * so the result is the `noCompany` reason.
 */
export function pickDiscoveryFields(row: DiscoverySource): PickedDiscoveryFields {
  const record = row.record.normalized;
  const company = fieldText(record.company);
  if (company === null) return { ok: false, reason: FIELDS_TEXT.noCompany };
  // Some files hold "Dana Ruiz, Owner" in the name column: as one phrase it would match no page.
  const contact = splitContact(fieldText(record.name), fieldText(record.title));
  const fields: DiscoveryInput = {
    company,
    city: fieldText(record.city),
    state: fieldText(record.state),
    website: website(record.website),
    contactName: contact.name,
    contactTitle: contact.title,
  };
  return { ok: true, fields };
}
