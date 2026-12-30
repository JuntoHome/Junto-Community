/**
 * The export's sheet names and file properties. Kept apart from `workbook.ts`, so they can be
 * used without loading ExcelJS. The synthetic-demonstration labels (TR-28) were removed on
 * 2026-12-22.
 *
 * Pure: no React, no I/O, no logging. Plain language, no em-dashes.
 */

/** The sheets' names. */
export const SHORTLIST_SHEET_NAME = "Shortlist";
export const CRITERIA_SHEET_NAME = "Criteria";
export const INTRO_DRAFTS_SHEET_NAME = "Intro drafts";
export const CONTACTS_SHEET_NAME = "Contacts";

/** The file's Title property. */
export const WORKBOOK_TITLE = "JCA Data Axle Translator shortlist";
