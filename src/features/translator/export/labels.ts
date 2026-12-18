/**
 * The synthetic-demonstration labels every export carries (TR-28): the note on both sheets and
 * on the Export step, and the file's properties. Kept apart from `workbook.ts`, so the Export
 * step can show the note without loading ExcelJS.
 *
 * Pure: no React, no I/O, no logging. Plain language, no em-dashes.
 */

/** Row 1 of the Shortlist sheet, the Criteria sheet's note, and the line next to Download. */
export const SYNTHETIC_NOTE = "Synthetic demonstration. All companies and people are fictional.";

/** The sheets' names. */
export const SHORTLIST_SHEET_NAME = "Shortlist";
export const CRITERIA_SHEET_NAME = "Criteria";
export const INTRO_DRAFTS_SHEET_NAME = "Intro drafts";
export const CONTACTS_SHEET_NAME = "Contacts";

/** The file's Title property. */
export const WORKBOOK_TITLE = "JCA Data Axle Translator shortlist (synthetic demonstration)";

/** The file's Subject property. */
export const WORKBOOK_SUBJECT = "Synthetic demonstration";
