/**
 * The download's name and type (TR-25). Kept apart from `workbook.ts`, so the Export step can
 * use them without loading ExcelJS.
 *
 * Pure: no React, no I/O, no logging. The date is passed in.
 */

import type { ExportScope } from "./scope";

export const XLSX_MIME_TYPE = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

const pad = (n: number) => String(n).padStart(2, "0");

/**
 * "JCA_Shortlist_2026-11-16.xlsx", from `date`'s local calendar date. A part of the list says which:
 * "JCA_Shortlist_2026-11-16_selected.xlsx".
 */
export function shortlistFileName(date: Date, part?: ExportScope["kind"]): string {
  const day = `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
  return `JCA_Shortlist_${day}${part ? `_${part}` : ""}.xlsx`;
}
