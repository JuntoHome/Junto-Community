/**
 * A part of the shortlist as an Excel file: the businesses the user selected in the Results table,
 * or the ones its filters show. Everything about them is the whole file's, unchanged: the same
 * ranks (so a part can read 2, 5, 9), scores and rank order. Only the other businesses are left out,
 * of every sheet, and the Criteria sheet says so.
 *
 * Pure and deterministic: no React, no I/O, no logging.
 */
import type { RankResult } from "../ranking";

export type ExportScope = {
  kind: "selected" | "filtered";
  /** Record IDs, in any order. */
  recordIds: readonly string[];
  /** The filters in use, in words (`describeFilters()`), for the Criteria sheet. */
  filters: readonly string[];
};

/** `rankResult` with only the scope's shortlist rows. Without a scope, `rankResult` itself. */
export function scopedResult(rankResult: RankResult, scope: ExportScope | undefined): RankResult {
  if (!scope) return rankResult;
  const wanted = new Set(scope.recordIds);
  return { ...rankResult, shortlist: rankResult.shortlist.filter((row) => wanted.has(row.record.normalized.recordId)) };
}

/** The scope's entries of a table by Record ID (results, failures, drafts). Without a scope, all of them. */
export function scopedRecords<T>(byId: Readonly<Record<string, T>>, scope: ExportScope | undefined): Readonly<Record<string, T>> {
  if (!scope) return byId;
  const wanted = new Set(scope.recordIds);
  return Object.fromEntries(Object.entries(byId).filter(([id]) => wanted.has(id)));
}
