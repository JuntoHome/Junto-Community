import {
  type ContactRoute,
  DISCOVERY_TEXT,
  type FailedBusiness,
  RESULT_WORDS,
  resultKind,
  resultSearchState,
  resultStatusText,
  ROUTE_VALUE_KINDS,
  routeSource,
  routeVerification,
  SEARCH_STATE_WORDS,
  type SearchedBusiness,
  VERIFICATION_WORDS,
} from "../discovery";
import type { MappingRow } from "../import/describe-mapping";
import type { Executive } from "../import/fields";
import type { Text } from "../normalize/types";
import type { RankResult, ShortlistRow } from "../ranking";
import { MISSING_SEPARATOR, missingFields } from "../ranking/missing";

/**
 * The Shortlist sheet as plain data (TR-25): one header per column and one row of cell values
 * per shortlist row, in shortlist order. `workbook.ts` turns it into the Excel sheet; this file
 * knows nothing about ExcelJS, so the content can be checked without building a file.
 *
 * The sheet is exactly `rankResult.shortlist`, so it has the same rows, order, scores, reasons
 * and Missing values as the screen, and its length is the counts summary's "exported" figure.
 * Omitted rows aren't on it: the Criteria sheet (TR-26) lists them with the overrides.
 *
 * The last eleven columns are what Find contacts found for the row, and stay empty for a
 * row that wasn't searched: how far the search got ("Partially completed"), the result in the
 * screen's words ("Next best option", or "Couldn't search" for a failed or stopped search), the
 * person's status, the person on the route to use first, that route's type ("General inbox"), so an
 * inbox never reads as the person's own email, its email, whether the route is verified, and the
 * page it was found on. Then the result card's three groups, one route per line in a cell: Leads (not
 * verified), Next Best Option (the route to use first, empty when the person's own email was
 * accepted: they are in Found contact and Found email) and Other Ways In. The Contacts sheet (`contacts-rows.ts`) has every route and lead.
 *
 * Pure and deterministic: no React, no I/O, no logging.
 */

/** A cell's value. `null` is a value the row doesn't have: the cell is left empty, never "" or "Unknown". */
export type CellValue = string | number | null;

/** How a column is stored. Only Rank, Source row, Employees and Score are numbers; everything else is text. */
export type CellKind = "text" | "number";

/** The sheet's columns, in order. */
export const SHORTLIST_COLUMNS = [
  { key: "rank", header: "Rank", kind: "number" },
  { key: "recordId", header: "Record ID", kind: "text" },
  { key: "duplicateIds", header: "Duplicate IDs", kind: "text" },
  { key: "sourceRow", header: "Source row", kind: "number" },
  { key: "company", header: "Company", kind: "text" },
  { key: "name", header: "Name", kind: "text" },
  { key: "title", header: "Title", kind: "text" },
  { key: "city", header: "City", kind: "text" },
  { key: "state", header: "State", kind: "text" },
  { key: "industry", header: "Industry", kind: "text" },
  { key: "employees", header: "Employees", kind: "number" },
  { key: "employeeRange", header: "Employee range", kind: "text" },
  { key: "email", header: "Email", kind: "text" },
  { key: "phone", header: "Phone", kind: "text" },
  { key: "website", header: "Website", kind: "text" },
  { key: "otherExecutives", header: "Other executives", kind: "text" },
  { key: "score", header: "Score", kind: "number" },
  { key: "reasons", header: "Reasons", kind: "text" },
  { key: "missing", header: "Missing", kind: "text" },
  { key: "override", header: "Override", kind: "text" },
  { key: "searchStatus", header: "Search status", kind: "text" },
  { key: "contactResult", header: "Find contacts result", kind: "text" },
  { key: "contactStatus", header: "Contact status", kind: "text" },
  { key: "foundContact", header: "Found contact", kind: "text" },
  { key: "foundRouteType", header: "Found route type", kind: "text" },
  { key: "foundEmail", header: "Found email", kind: "text" },
  { key: "foundVerification", header: "Verification", kind: "text" },
  { key: "foundSource", header: "Source URL", kind: "text" },
  { key: "leads", header: "Leads", kind: "text" },
  { key: "nextBestOption", header: "Next Best Option", kind: "text" },
  { key: "otherWaysIn", header: "Other Ways In", kind: "text" },
] as const satisfies readonly { key: string; header: string; kind: CellKind }[];

export type ShortlistColumn = (typeof SHORTLIST_COLUMNS)[number];
export type ShortlistColumnKey = ShortlistColumn["key"];

/** What the Override column says for a pinned row. Other rows leave it empty. */
export const OVERRIDE_TEXT = { pinned: "Pinned" } as const;

/** Joins Duplicate IDs. */
const ID_SEPARATOR = ", ";
/** Joins Other executives. */
const EXECUTIVE_SEPARATOR = "; ";
/** Joins the routes of Leads and Other Ways In: a line break, so each is on its own line in the cell. */
const ROUTE_SEPARATOR = "\n";

export type ShortlistTable = { columns: readonly ShortlistColumn[]; rows: CellValue[][] };

/** A value's tidy text, or null when the row doesn't have it. */
const known = (text: Text): string | null => (text.known ? text.value : null);

/** Joined with `separator`, or null when there is nothing to join, so the cell stays empty. */
const joined = (items: readonly string[], separator: string): string | null =>
  items.length > 0 ? items.join(separator) : null;

/** "Name (Title)", "Name" when the title is blank, "(Title)" when the name is. Null when both are blank. */
function executiveText({ name, title }: Executive): string | null {
  if (name === null && title === null) return null;
  if (title === null) return name;
  return name === null ? `(${title})` : `${name} (${title})`;
}

type FoundKey =
  | "searchStatus"
  | "contactResult"
  | "contactStatus"
  | "foundContact"
  | "foundRouteType"
  | "foundEmail"
  | "foundVerification"
  | "foundSource"
  | "leads"
  | "nextBestOption"
  | "otherWaysIn";
type FoundCells = Pick<Record<ShortlistColumnKey, CellValue>, FoundKey>;

/** Labels that need no mention: the route is as published as it looks. Any other is shown after it. */
const PLAIN_LABELS: ReadonlySet<ContactRoute["evidenceLabel"]> = new Set(["officially_published", "independently_corroborated"]);

/**
 * One route on one line: "Another named contact: Ray Kim, Practice Manager, ray@example.invalid",
 * "Phone: (602) 555-0142", with a cautionary label after it ("(Historical)"). Its source page is
 * on the Contacts sheet.
 */
function routeLine(route: ContactRoute): string {
  // Short here: the Contacts sheet and Found route type say "(the person in your list)".
  const type = route.routeType === "intended_named" ? "Named contact" : RESULT_WORDS.routeType(route.routeType);
  const parts = [route.recipientName, route.recipientRole, route.value].filter((part) => part !== null);
  const label = PLAIN_LABELS.has(route.evidenceLabel) ? "" : ` (${RESULT_WORDS.evidenceLabel(route.evidenceLabel)})`;
  return `${type}: ${parts.join(", ")}${label}`;
}

/** The Find contacts columns for one searched business. */
function foundCells({ result }: SearchedBusiness): FoundCells {
  const primary = result.routes.find((route) => route.routeId === result.primaryRouteId);
  const lines = (ids: readonly string[]) =>
    joined(ids.flatMap((id) => result.routes.filter((route) => route.routeId === id).map(routeLine)), ROUTE_SEPARATOR);
  return {
    searchStatus: SEARCH_STATE_WORDS[resultSearchState(result)],
    contactResult: resultStatusText(result),
    contactStatus: RESULT_WORDS.targetStatus(result.targetStatus),
    foundContact: primary ? executiveText({ name: primary.recipientName, title: primary.recipientRole }) : null,
    foundRouteType: primary ? RESULT_WORDS.routeType(primary.routeType) : null,
    foundEmail: primary && ROUTE_VALUE_KINDS[primary.routeType] === "email" ? primary.value : null,
    foundVerification: primary ? VERIFICATION_WORDS[routeVerification(primary, result)] : null,
    foundSource: primary ? (routeSource(primary, result)?.url ?? null) : null,
    leads: lines(result.leadIds),
    // The person's own accepted email is the contact found, not a next best option.
    nextBestOption: primary && resultKind(result) !== "found" ? routeLine(primary) : null,
    otherWaysIn: lines(result.otherRouteIds),
  };
}

const NOT_SEARCHED: FoundCells = Object.freeze({
  searchStatus: null,
  contactResult: null,
  contactStatus: null,
  foundContact: null,
  foundRouteType: null,
  foundEmail: null,
  foundVerification: null,
  foundSource: null,
  leads: null,
  nextBestOption: null,
  otherWaysIn: null,
});

/** A business Find contacts couldn't search (failed or stopped): only the status and the result say so; the Contacts sheet has why. */
const COULD_NOT_SEARCH: FoundCells = Object.freeze({
  ...NOT_SEARCHED,
  searchStatus: SEARCH_STATE_WORDS.failed,
  contactResult: DISCOVERY_TEXT.status.failed,
});

function rowCells(
  row: ShortlistRow,
  mapping: readonly MappingRow[],
  searched: SearchedBusiness | undefined,
  failed: FailedBusiness | undefined,
): Record<ShortlistColumnKey, CellValue> {
  const { record } = row;
  const r = record.normalized;
  return {
    rank: row.rank,
    recordId: r.recordId,
    duplicateIds: joined(record.duplicateIds, ID_SEPARATOR),
    sourceRow: record.sourceRow,
    company: known(r.company),
    name: known(r.name),
    title: known(r.title),
    city: known(r.city),
    state: known(r.state),
    industry: known(r.industry),
    // Only an actual count is a number. A count read from the size range is in Employee range instead.
    employees: r.employees.known && r.employees.source === "actual" ? r.employees.count : null,
    employeeRange: known(r.employeeRange),
    email: known(r.email),
    phone: known(r.phone),
    website: known(r.website),
    otherExecutives: joined(
      r.otherExecutives.flatMap((executive) => executiveText(executive) ?? []),
      EXECUTIVE_SEPARATOR,
    ),
    // The rounded score shown on screen. `rank` keeps the exact order.
    score: row.displayScore,
    reasons: row.reasonText,
    missing: joined(missingFields(r, mapping), MISSING_SEPARATOR),
    override: row.override === "pinned" ? OVERRIDE_TEXT.pinned : null,
    ...(searched ? foundCells(searched) : failed ? COULD_NOT_SEARCH : NOT_SEARCHED),
  };
}

/**
 * The Shortlist sheet's columns and rows for one ranking run. `mapping` is `describeMapping()`
 * for the loaded file, for the Missing column (the same `missingFields()` as the screen).
 * `searched` is Find contacts' results by Record ID (`searchedBusinesses()`, TR-67), and `failed`
 * the businesses it couldn't search (`failedBusinesses()`); a row in neither leaves the contact
 * columns empty.
 */
export function shortlistTable(
  rankResult: RankResult,
  mapping: readonly MappingRow[],
  searched: Readonly<Record<string, SearchedBusiness>> = {},
  failed: Readonly<Record<string, FailedBusiness>> = {},
): ShortlistTable {
  return {
    columns: SHORTLIST_COLUMNS,
    rows: rankResult.shortlist.map((row) => {
      const id = row.record.normalized.recordId;
      const cells = rowCells(row, mapping, searched[id], failed[id]);
      return SHORTLIST_COLUMNS.map(({ key }) => cells[key]);
    }),
  };
}
