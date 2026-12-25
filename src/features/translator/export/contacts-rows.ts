import {
  type ContactRoute,
  type FailedBusiness,
  RESULT_WORDS,
  type ResultEnvelope,
  routeSource,
  routeVerification,
  type SearchedBusiness,
  VERIFICATION_WORDS,
} from "../discovery";
import type { RankResult } from "../ranking";
import { compareRecordIds } from "../ranking/compare-ids";
import { INTRO_DRAFTS_TEXT } from "./intro-drafts-rows";
import type { CellValue } from "./shortlist-rows";

/**
 * The Contacts sheet as plain data (TR-67): everything Find contacts found, one row per route and
 * one per lead, for every searched business. `workbook.ts` turns the table into the sheet, and
 * this file knows nothing about ExcelJS.
 *
 * It is made from the results as they are (`searchedBusinesses()`), passed in as plain values;
 * nothing here imports the UI. Every word comes from the discovery words (`RESULT_WORDS`,
 * `routeSource()`), so the sheet says what the result card says.
 *
 * Pure and deterministic: no React, no I/O, no logging. Same results and same ranking result give
 * the same rows in the same order.
 */

/** The column keys, in sheet order. */
export type ContactsColumnKey =
  | "rank"
  | "recordId"
  | "company"
  | "kind"
  | "routeType"
  | "value"
  | "person"
  | "role"
  | "scope"
  | "evidenceLabel"
  | "verification"
  | "sourceUrl"
  | "sourceTitle"
  | "sourceDate"
  | "targetStatus"
  | "pathwayStatus"
  | "why"
  | "searchesUsed"
  | "pagesRead";

// Every string the Contacts sheet shows. Plain language, no em-dashes.
export const CONTACTS_TEXT = {
  headers: {
    rank: "Rank",
    recordId: "Record ID",
    company: "Company",
    kind: "Kind",
    routeType: "Route type",
    value: "Value",
    person: "Person",
    role: "Role",
    scope: "Scope",
    evidenceLabel: "Evidence label",
    verification: "Verification",
    sourceUrl: "Source URL",
    sourceTitle: "Source title",
    sourceDate: "Source date",
    targetStatus: "Target status",
    pathwayStatus: "Pathway status",
    why: "Why",
    searchesUsed: "Searches used",
    pagesRead: "Pages read",
  } satisfies Record<ContactsColumnKey, string>,
  kind: {
    route: "Route",
    lead: "Lead",
    /** The one row of a business searched with no route and no lead. */
    nothingFound: "Nothing found",
    /** The one row of a business Find contacts couldn't search (failed or stopped): why is its reason. */
    couldNotSearch: "Couldn't search",
  },
  /** The Rank of a business that a later change took out of the shortlist. */
  notInShortlist: INTRO_DRAFTS_TEXT.notInShortlist,
} as const;

const COLUMN_KEYS = Object.keys(CONTACTS_TEXT.headers) as ContactsColumnKey[];

export type ContactsTable = {
  columns: { key: ContactsColumnKey; header: string }[];
  /** One value per column. Rank, Searches used and Pages read are numbers (Rank is text off the shortlist); null is an empty cell. */
  rows: CellValue[][];
};

type Cells = Record<ContactsColumnKey, CellValue>;

/** The routes in the sheet's order (the card shows leads earlier): the one to use first, the others, then the leads. */
function orderedRoutes(result: ResultEnvelope): { route: ContactRoute; lead: boolean }[] {
  const byId = new Map(result.routes.map((route) => [route.routeId, route]));
  const leads = new Set(result.leadIds);
  const listed = [...(result.primaryRouteId === null ? [] : [result.primaryRouteId]), ...result.otherRouteIds, ...result.leadIds];
  // A route the lists leave out still gets its row, after them, so nothing found is lost.
  const ids = [...new Set([...listed, ...result.routes.map((route) => route.routeId)])];
  return ids.flatMap((id) => {
    const route = byId.get(id);
    return route ? [{ route, lead: leads.has(id) }] : [];
  });
}

/** Most searches and pages the research used: the trace's running counts. 0 when nothing ran. */
function usage(result: ResultEnvelope): { searches: number; pages: number } {
  return result.trace.reduce(
    (most, entry) => ({ searches: Math.max(most.searches, entry.searchesSoFar), pages: Math.max(most.pages, entry.pagesSoFar) }),
    { searches: 0, pages: 0 },
  );
}

/** The rows of one searched business: one per route and lead, or one saying nothing was found. */
function businessRows(recordId: string, rank: number | string, { company, result }: SearchedBusiness): CellValue[][] {
  const { searches, pages } = usage(result);
  const business = {
    rank,
    recordId,
    company,
    targetStatus: RESULT_WORDS.targetStatus(result.targetStatus),
    pathwayStatus: RESULT_WORDS.pathwayStatus(result.pathwayStatus),
    why: result.explanation,
    searchesUsed: searches,
    pagesRead: pages,
  };
  const empty = { routeType: null, value: null, person: null, role: null, scope: null, evidenceLabel: null, verification: null };
  const noSource = { sourceUrl: null, sourceTitle: null, sourceDate: null };

  const routes = orderedRoutes(result);
  const cells: Cells[] =
    routes.length === 0
      ? [{ ...business, ...empty, ...noSource, kind: CONTACTS_TEXT.kind.nothingFound }]
      : routes.map(({ route, lead }) => {
          const source = routeSource(route, result);
          return {
            ...business,
            kind: lead ? CONTACTS_TEXT.kind.lead : CONTACTS_TEXT.kind.route,
            routeType: RESULT_WORDS.routeType(route.routeType),
            value: route.value,
            person: route.recipientName,
            role: route.recipientRole,
            scope: RESULT_WORDS.scope(route.scope),
            evidenceLabel: RESULT_WORDS.evidenceLabel(route.evidenceLabel),
            verification: VERIFICATION_WORDS[routeVerification(route, result)],
            ...(source ? { sourceUrl: source.url, sourceTitle: source.title, sourceDate: source.date } : noSource),
          };
        });
  return cells.map((row) => COLUMN_KEYS.map((key) => row[key]));
}

/** The one row of a business Find contacts couldn't search: its company, the kind, and why. */
function failedRow(recordId: string, rank: number | string, { company, reason }: FailedBusiness): CellValue[] {
  const cells: Cells = {
    rank,
    recordId,
    company,
    kind: CONTACTS_TEXT.kind.couldNotSearch,
    routeType: null,
    value: null,
    person: null,
    role: null,
    scope: null,
    evidenceLabel: null,
    verification: null,
    sourceUrl: null,
    sourceTitle: null,
    sourceDate: null,
    targetStatus: null,
    pathwayStatus: null,
    why: reason,
    searchesUsed: null,
    pagesRead: null,
  };
  return COLUMN_KEYS.map((key) => cells[key]);
}

/**
 * The Contacts table for `searched` (Find contacts' results by Record ID) and `failed` (the
 * businesses it couldn't search), or null when there are neither, so there is no sheet.
 *
 * - Order: the shortlist's order, then any searched business a later change took out of the
 *   shortlist (Rank `Not in shortlist`), in Record ID order (`compareRecordIds()`). Those are kept:
 *   they were paid for. Within a business: the route to use first, the other routes, the leads.
 * - Kind: `Route` or `Lead`. A business searched with nothing found has one `Nothing found` row
 *   with its statuses, why and counts. A business that couldn't be searched (failed or stopped)
 *   has one `Couldn't search` row with the reason as why, so it never looks unsearched.
 * - Source: the first page that shows the route, its title, and its date (`Read YYYY-MM-DD`
 *   when the page has none), as on the result card.
 * - Searches used, Pages read: what the research used for that business.
 */
export function contactsTable(
  searched: Readonly<Record<string, SearchedBusiness>>,
  rankResult: RankResult,
  failed: Readonly<Record<string, FailedBusiness>> = {},
): ContactsTable | null {
  const ids = [...new Set([...Object.keys(searched), ...Object.keys(failed)])];
  if (ids.length === 0) return null;
  const rankById = new Map(rankResult.shortlist.map((row) => [row.record.normalized.recordId, row.rank]));
  const inList = ids.filter((id) => rankById.has(id)).sort((a, b) => (rankById.get(a) as number) - (rankById.get(b) as number));
  const offList = ids.filter((id) => !rankById.has(id)).sort(compareRecordIds);
  // A business has a result or a failure, never both: the latest run of each is kept.
  const rowsFor = (id: string, rank: number | string): CellValue[][] =>
    searched[id] ? businessRows(id, rank, searched[id]) : [failedRow(id, rank, failed[id])];

  return {
    columns: COLUMN_KEYS.map((key) => ({ key, header: CONTACTS_TEXT.headers[key] })),
    rows: [
      ...inList.flatMap((id) => rowsFor(id, rankById.get(id) as number)),
      ...offList.flatMap((id) => rowsFor(id, CONTACTS_TEXT.notInShortlist)),
    ],
  };
}
