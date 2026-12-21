"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { buttonClasses } from "@/components/ui/button";
import { Icon } from "@/components/ui/icon";
import { cn } from "@/lib/cn";
import { type IntroDraft, PROMPT_VERSION } from "../ai";
import type { FailedBusiness, SearchedBusiness } from "../discovery";
import { contactsTable } from "../export/contacts-rows";
import type { ExportSource } from "../export/criteria-rows";
import { shortlistFileName, XLSX_MIME_TYPE } from "../export/file-name";
import { introDraftsTable } from "../export/intro-drafts-rows";
import { CONTACTS_SHEET_NAME, CRITERIA_SHEET_NAME, INTRO_DRAFTS_SHEET_NAME, SHORTLIST_SHEET_NAME } from "../export/labels";
import { type ShortlistColumnKey, type ShortlistTable, shortlistTable } from "../export/shortlist-rows";
import type { MappingRow } from "../import/describe-mapping";
import type { RankResult } from "../ranking";
import type { Counts } from "../ranking/counts";
import type { BriefOrigin } from "./brief-origin";
import { errorText } from "./criteria-controls";
import { logTranslatorError } from "./log-error";
import { stepCard } from "./step-card";

// Every string the Export step shows. Plain language, no em-dashes.
const TEXT = {
  /** "40 records will be exported." */
  willExport: (n: number) => `${n.toLocaleString("en-US")} ${n === 1 ? "record" : "records"} will be exported.`,
  download: "Download Excel",
  synthetic: "This file is a synthetic demonstration. All companies and people are fictional.",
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
    criteria: "How the list was made: your criteria, the counts, your pins and omits, and the source file.",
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

const heading = "text-xl font-semibold tracking-tight text-navy";

/**
 * How long the object URL is kept after the click. Some browsers (Firefox) cancel a download
 * whose URL is revoked straight away, so it is revoked a moment later.
 */
const REVOKE_AFTER_MS = 1000;

/** Saves `bytes` as a download: a Blob, a temporary object URL and a hidden `<a download>`. */
function saveFile(bytes: ArrayBuffer, fileName: string) {
  const url = URL.createObjectURL(new Blob([bytes], { type: XLSX_MIME_TYPE }));
  const link = document.createElement("a");
  link.href = url;
  link.download = fileName;
  link.hidden = true;
  document.body.append(link);
  try {
    link.click();
  } finally {
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), REVOKE_AFTER_MS);
  }
}

/**
 * The Export step (TR-25): how many records the file will have, and Download Excel, which
 * builds the workbook in the browser and saves it as `JCA_Shortlist_Synthetic_Demo_YYYY-MM-DD.xlsx`.
 * The file has the Shortlist sheet and the Criteria sheet (TR-26), which records how the list was
 * made, including how the criteria were set (`briefOrigin`, TR-52). When the user kept any intro
 * drafts (TR-49) they go on a third sheet, Intro drafts, and a line under the button says so. Beside
 * the button: the sheets, and the first rows from the same `shortlistTable()` the file is made from. The
 * synthetic note sits next to the button, and in the file (TR-28).
 *
 * With Find contacts results (`searched`, TR-67), the Shortlist sheet's last three columns say what
 * was found for each searched row, and a Contacts sheet lists every route and lead. Once the file is
 * saved, `onDownloaded` gets the very results it was made from, which clears the leave-page warning
 * for them.
 *
 * Nothing is sent anywhere: the file is made from `results` in memory and handed to the browser
 * as a download. The uploaded workbook is never changed. A failure shows a message and logs only
 * the code `export-failed`, never the error, because it could quote row data.
 *
 * `counts` is `buildCounts()` for `results`: its `exported` figure is the shortlist length, and
 * the Criteria sheet lists the same count lines as the Results step.
 */
export function ExportStep({
  results,
  mapping,
  counts,
  source,
  briefOrigin,
  introDrafts,
  searched,
  failed,
  stillSearching,
  onDownloaded,
}: {
  results: RankResult;
  /** `describeMapping()` for the loaded file, for the Missing column. */
  mapping: readonly MappingRow[];
  counts: Counts;
  /** The file the rows came from, for the Criteria sheet. */
  source: ExportSource;
  /** How the brief was made (TR-52), for the Criteria sheet. */
  briefOrigin: BriefOrigin;
  /** The intro drafts by Record ID (TR-49), for the Intro drafts sheet. */
  introDrafts: Readonly<Record<string, IntroDraft>>;
  /** Find contacts' results by Record ID (TR-67), for the contact columns and the Contacts sheet. */
  searched: Readonly<Record<string, SearchedBusiness>>;
  /** The businesses Find contacts couldn't search, by Record ID: "Couldn't search" in the file. */
  failed: Readonly<Record<string, FailedBusiness>>;
  /** Businesses still queued or searching (`stillSearching()`): a note says they aren't in the file yet. */
  stillSearching: number;
  /** The file was saved, made from `searched` (TR-67). */
  onDownloaded: (searched: Readonly<Record<string, SearchedBusiness>>) => void;
}) {
  const [state, setState] = useState<"idle" | "preparing" | "failed" | "done">("idle");
  // The button is disabled while the file is built, which takes focus away from it, so focus
  // goes back to it afterwards when it had focus before.
  const buttonRef = useRef<HTMLButtonElement>(null);
  const refocus = useRef(false);
  useEffect(() => {
    if (state === "preparing" || !refocus.current) return;
    refocus.current = false;
    buttonRef.current?.focus();
  }, [state]);

  async function download() {
    refocus.current = document.activeElement === buttonRef.current;
    setState("preparing");
    try {
      // Loaded on first use, like the parser, so ExcelJS isn't part of the page's first download.
      const { buildWorkbook } = await import("../export/workbook");
      const now = new Date();
      const origin = { ...briefOrigin, aiRulesVersion: PROMPT_VERSION };
      const bytes = await buildWorkbook(results, mapping, { counts, source, now, origin, introDrafts, searched, failed });
      saveFile(bytes, shortlistFileName(now));
      // The results this file was made from; any that came in meanwhile still warn on leaving.
      onDownloaded(searched);
      setState("done");
    } catch {
      // Only the code: the error could quote cell data.
      logTranslatorError("export-failed");
      setState("failed");
    }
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
        <p className="text-xl font-semibold tracking-tight text-navy">{TEXT.willExport(counts.exported)}</p>
        <button
          ref={buttonRef}
          type="button"
          onClick={download}
          disabled={preparing}
          aria-describedby="translator-export-note translator-export-status"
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
        <p id="translator-export-note" className="text-[15px] text-muted">
          {TEXT.synthetic}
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
                <span className="shrink-0 font-semibold text-navy sm:w-32">{name}</span>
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
