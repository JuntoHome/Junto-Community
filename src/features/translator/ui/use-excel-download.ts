"use client";

import { useState } from "react";
import { type IntroDraft, PROMPT_VERSION } from "../ai";
import type { FailedBusiness, SearchedBusiness } from "../discovery";
import type { ExportSource } from "../export/criteria-rows";
import { shortlistFileName, XLSX_MIME_TYPE } from "../export/file-name";
import { type ExportScope, scopedRecords } from "../export/scope";
import type { MappingRow } from "../import/describe-mapping";
import type { RankResult } from "../ranking";
import type { Counts } from "../ranking/counts";
import type { BriefOrigin } from "./brief-origin";
import { logTranslatorError } from "./log-error";

/** Everything the Excel file is made from, gathered by the wizard for the Results table and the Export step. */
export type ExcelInput = {
  results: RankResult;
  /** `describeMapping()` for the loaded file, for the Missing column. */
  mapping: readonly MappingRow[];
  /** `buildCounts()` for `results`: `exported` is the shortlist length, and the Criteria sheet lists the lines. */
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
  /** The file was saved, made from `searched` (TR-67): those results no longer warn on leaving. */
  onDownloaded: (searched: Readonly<Record<string, SearchedBusiness>>) => void;
};

export type ExcelState = "idle" | "preparing" | "failed" | "done";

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
 * Download Excel (TR-25), for the whole shortlist or, with a `scope`, the businesses selected or
 * filtered in the Results table. Builds the workbook in the browser and saves it as a download.
 *
 * Nothing is sent anywhere and the uploaded workbook is never changed. A failure sets `failed` and
 * logs only the code `export-failed`, never the error, because it could quote row data.
 */
export function useExcelDownload(input: ExcelInput) {
  const [state, setState] = useState<ExcelState>("idle");

  async function download(scope?: ExportScope) {
    setState("preparing");
    try {
      // Loaded on first use, like the parser, so ExcelJS isn't part of the page's first download.
      const { buildWorkbook } = await import("../export/workbook");
      const now = new Date();
      const { results, mapping, counts, source, briefOrigin, introDrafts, searched, failed, onDownloaded } = input;
      const origin = { ...briefOrigin, aiRulesVersion: PROMPT_VERSION };
      const bytes = await buildWorkbook(results, mapping, { counts, source, now, origin, introDrafts, searched, failed, scope });
      saveFile(bytes, shortlistFileName(now, scope?.kind));
      // Only the results in this file; any other, or one that came in meanwhile, still warns on leaving.
      onDownloaded(scopedRecords(searched, scope));
      setState("done");
    } catch {
      // Only the code: the error could quote cell data.
      logTranslatorError("export-failed");
      setState("failed");
    }
  }

  return { state, download };
}

export type ExcelDownload = ReturnType<typeof useExcelDownload>;
