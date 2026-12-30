"use client";

import { useEffect, useMemo, useRef } from "react";
import { buttonClasses } from "@/components/ui/button";
import { Icon } from "@/components/ui/icon";
import { cn } from "@/lib/cn";
import { contactsTable } from "../export/contacts-rows";
import { introDraftsTable } from "../export/intro-drafts-rows";
import { CONTACTS_SHEET_NAME, CRITERIA_SHEET_NAME, INTRO_DRAFTS_SHEET_NAME, SHORTLIST_SHEET_NAME } from "../export/labels";
import { type ShortlistColumnKey, type ShortlistTable, shortlistTable } from "../export/shortlist-rows";
import { errorText } from "./criteria-controls";
import { stepCard } from "./step-card";
import { type ExcelInput, useExcelDownload } from "./use-excel-download";

// Every string the Export step shows. Plain language, no em-dashes.
const TEXT = {
  /** "40 records will be exported." */
  willExport: (n: number) => `${n.toLocaleString("en-US")} ${n === 1 ? "record" : "records"} will be exported.`,
  download: "Download Excel",
  preparing: "Preparing your file...",
  failed: "The file couldn't be created. Try again.",
  draftsIncluded: "Your intro drafts are included on a separate sheet.",
  contactsIncluded: "The contacts found are included on the Contacts sheet.",
  /** "2 businesses are still being searched. ..." */
  stillSearching: (n: number) =>
    `${n === 1 ? "1 business is" : `${n} businesses are`} still being searched for contacts. ${n === 1 ? "Its result isn't" : "Their results aren't"} in the file yet: download again when ${n === 1 ? "it finishes" : "they finish"}.`,
  done: "Your file was created. Look in your browser's downloads.",
  insideHeading: "What's in the file",
  sheets: {
    shortlist: (rows: number, columns: number) =>
      `${rows} ${rows === 1 ? "business" : "businesses"} in rank order, with ${columns} columns: contact details, score, reasons and what is missing.`,
    criteria: "How the list was made: your criteria, the counts, the records you omitted, and the source file.",
    drafts: (count: number) => `${count} ${count === 1 ? "draft" : "drafts"}, as you left ${count === 1 ? "it" : "them"}.`,
    contacts: (businesses: number, rows: number) =>
      `${rows} ${rows === 1 ? "row" : "rows"} for ${businesses} ${businesses === 1 ? "business" : "businesses"} you ran Find contacts on: every route and lead found, with its source, label and statuses, and why any couldn't be searched.`,
  },
  previewHeading: "First rows of the shortlist",
  more: (count: number) => `and ${count.toLocaleString("en-US")} more`,
} as const;

/** What the preview of the file shows. */
const PREVIEW_ROWS = 5;
const PREVIEW_COLUMNS = ["rank", "company", "title", "city", "state", "score"] as const satisfies readonly ShortlistColumnKey[];

const heading = "text-xl font-semibold tracking-tight text-ink";

/**
 * The Export step (TR-25): how many records the file will have, and Download Excel, which
 * builds the workbook in the browser and saves it as `JCA_Shortlist_YYYY-MM-DD.xlsx`.
 * The file has the Shortlist sheet and the Criteria sheet (TR-26), which records how the list was
 * made, including how the criteria were set (`briefOrigin`, TR-52). When the user kept any intro
 * drafts (TR-49) they go on a third sheet, Intro drafts, and a line under the button says so. Beside
 * the button: the sheets, and the first rows from the same `shortlistTable()` the file is made from.
 *
 * With Find contacts results (`searched`, TR-67), the Shortlist sheet's last eleven columns say what
 * was found for each searched row, and a Contacts sheet lists every route and lead.
 *
 * This is the whole shortlist. The Results table can also export the businesses selected or
 * filtered there. Both make and save the file with `useExcelDownload()`.
 */
export function ExportStep({
  input,
  stillSearching,
}: {
  /** What the file is made from. */
  input: ExcelInput;
  /** Businesses still queued or searching (`stillSearching()`): a note says they aren't in the file yet. */
  stillSearching: number;
}) {
  const { results, mapping, counts, introDrafts, searched, failed } = input;
  const { state, download: downloadExcel } = useExcelDownload(input);
  // The button is disabled while the file is built, which takes focus away from it, so focus
  // goes back to it afterwards when it had focus before.
  const buttonRef = useRef<HTMLButtonElement>(null);
  const refocus = useRef(false);
  useEffect(() => {
    if (state === "preparing" || !refocus.current) return;
    refocus.current = false;
    buttonRef.current?.focus();
  }, [state]);

  function download() {
    refocus.current = document.activeElement === buttonRef.current;
    void downloadExcel();
  }

  const preparing = state === "preparing";
  // The very tables the file is made from, so what is shown here is what is in it.
  const table = useMemo(() => shortlistTable(results, mapping, searched, failed), [results, mapping, searched, failed]);
  const contacts = useMemo(() => contactsTable(searched, results, failed), [searched, results, failed]);
  const contactBusinesses = new Set([...Object.keys(searched), ...Object.keys(failed)]).size;
  const drafts = useMemo(() => introDraftsTable(introDrafts, results), [introDrafts, results]);
  const sheets = [
    { name: SHORTLIST_SHEET_NAME, text: TEXT.sheets.shortlist(table.rows.length, table.columns.length) },
    { name: CRITERIA_SHEET_NAME, text: TEXT.sheets.criteria },
    ...(contacts ? [{ name: CONTACTS_SHEET_NAME, text: TEXT.sheets.contacts(contactBusinesses, contacts.rows.length) }] : []),
    ...(drafts ? [{ name: INTRO_DRAFTS_SHEET_NAME, text: TEXT.sheets.drafts(drafts.rows.length) }] : []),
  ];

  return (
    <div className="grid items-start gap-4 text-base md:gap-5 lg:grid-cols-[22rem_minmax(0,1fr)] xl:gap-6">
      <div className={`${stepCard} flex flex-col gap-4`}>
        <span aria-hidden="true" className="flex size-12 items-center justify-center rounded-xl bg-sage text-green">
          <Icon name="download" size={24} />
        </span>
        <p className="text-xl font-semibold tracking-tight text-ink">{TEXT.willExport(counts.exported)}</p>
        <button
          ref={buttonRef}
          type="button"
          onClick={download}
          disabled={preparing}
          aria-describedby="translator-export-status"
          className={buttonClasses("navy", "md", "w-full cursor-pointer")}
        >
          {TEXT.download}
        </button>
        <p
          id="translator-export-status"
          role="status"
          className={cn("empty:hidden", state === "failed" ? errorText : state === "done" ? "font-medium text-green" : "text-muted")}
        >
          {preparing ? TEXT.preparing : state === "failed" ? TEXT.failed : state === "done" ? TEXT.done : ""}
        </p>
        {contacts && <p className="text-[15px] text-muted">{TEXT.contactsIncluded}</p>}
        {stillSearching > 0 && (
          <p className="flex items-start gap-2 text-[15px] text-peach-text">
            <Icon name="alert" size={18} className="mt-px shrink-0" />
            <span className="min-w-0">{TEXT.stillSearching(stillSearching)}</span>
          </p>
        )}
        {drafts && <p className="text-[15px] text-muted">{TEXT.draftsIncluded}</p>}
      </div>

      <div className="flex min-w-0 flex-col gap-4 md:gap-5">
        <section aria-labelledby="export-inside" className={`${stepCard} flex flex-col gap-3`}>
          <h3 id="export-inside" className={heading}>
            {TEXT.insideHeading}
          </h3>
          <ul className="flex flex-col divide-y divide-sand">
            {sheets.map(({ name, text }) => (
              <li key={name} className="flex flex-col gap-1 py-3 first:pt-0 last:pb-0 sm:flex-row sm:gap-5">
                <span className="shrink-0 font-semibold text-ink sm:w-32">{name}</span>
                <span className="min-w-0 text-[15px] text-muted">{text}</span>
              </li>
            ))}
          </ul>
        </section>

        {table.rows.length > 0 && <FirstRows table={table} />}
      </div>
    </div>
  );
}

/** The shortlist's first rows as the file has them, in the columns that fit a page. */
function FirstRows({ table }: { table: ShortlistTable }) {
  const columns = PREVIEW_COLUMNS.map((key) => {
    const index = table.columns.findIndex((column) => column.key === key);
    return { index, header: table.columns[index].header };
  });
  const rest = table.rows.length - PREVIEW_ROWS;
  return (
    <section aria-labelledby="export-first-rows" className={`${stepCard} flex min-w-0 flex-col gap-3`}>
      <h3 id="export-first-rows" className={heading}>
        {TEXT.previewHeading}
      </h3>
      <div
        role="region"
        aria-labelledby="export-first-rows"
        tabIndex={0}
        className="relative overflow-x-auto rounded-xl border border-sand [contain:inline-size]"
      >
        <table className="w-full min-w-150 text-left text-[15px]">
          <thead className="border-b border-sand bg-ivory">
            <tr>
              {columns.map(({ header }) => (
                <th key={header} scope="col" className="px-4 py-2.5 text-[13px] font-bold tracking-[0.08em] text-muted uppercase">
                  {header}
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-sand">
            {table.rows.slice(0, PREVIEW_ROWS).map((row, i) => (
              <tr key={i}>
                {columns.map(({ index, header }) => (
                  <td key={header} className="px-4 py-2.5 align-top wrap-anywhere text-ink">
                    {row[index]}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {rest > 0 && <p className="text-[15px] text-muted">{TEXT.more(rest)}</p>}
    </section>
  );
}
