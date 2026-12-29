import { type BriefSection, DIMENSION_NAMES, describeLines } from "../criteria/describe";
import type { AllowedWorkbook } from "../import/allowlist";
import type { RankResult } from "../ranking";
import { type Counts, describeCounts } from "../ranking/counts";
import type { ExportScope } from "./scope";

/**
 * The Criteria sheet as plain data (TR-26): how the list was made, so it can be explained and
 * repeated later. Sections of `[label, value]` rows; `workbook.ts` turns them into the sheet, and
 * this file knows nothing about ExcelJS.
 *
 * Everything about the run comes from `rankResult`, the result the Shortlist sheet was made
 * from: the brief it was ranked with (never the form), the scoring version recorded at ranking
 * time, its weights and its overrides. The count lines are `describeCounts()`, the same lines as
 * the Results step (TR-23).
 *
 * Pure and deterministic: no React, no I/O, no logging. The time is passed in as `now`.
 */

/** The file the rows came from, as the Translator accepted it. */
export type ExportSource = {
  /** The uploaded file's name. */
  fileName: string;
  /** The layout detected from the headers: "Synthetic", "Reference Solutions". */
  layout: string;
  /** The sheet the rows were read from. */
  sheetName: string;
  /** The file's SHA-256, as the file gate computed it (TR-07). */
  sha256: AllowedWorkbook["sha256"];
};

/**
 * How the brief was made (TR-52), as the wizard holds it (`ui/brief-origin.ts`), passed in as
 * plain values so this file stays pure.
 */
export type ExportBriefOrigin = {
  /** "ai": confirmed on an AI proposal card; "form": the form. */
  briefSource: "ai" | "form";
  /** An AI brief was then changed by a Save in the criteria summary. */
  editedAfterAi: boolean;
  /** The user's first chat message of the first confirmed conversation, as typed. */
  firstAiRequest: string | null;
  /** `PROMPT_VERSION` (TR-41): which AI rules produced the brief. */
  aiRulesVersion: string;
};

/** "What you asked for" is cut to this many characters, then an ellipsis is added. */
export const MAX_ASKED_FOR_CHARS = 300;

/** Added after "What you asked for" when it was cut: the single ellipsis character (U+2026). */
export const CUT_MARK = "…";

/** One row: what it is, and the details. Either can be "". */
export type CriteriaRow = readonly [label: string, value: string];

/** A titled group of rows. The first section has no heading. */
export type CriteriaSection = { heading: string | null; rows: CriteriaRow[] };

// Every string the Criteria sheet shows. Plain language, no em-dashes.
export const CRITERIA_TEXT = {
  title: "JCA Data Axle Translator: how this list was made",
  created: "Created",
  dateTime: "Date and time",
  source: "Source file",
  fileName: "File name",
  layout: "Layout",
  sheet: "Sheet",
  sha256: "SHA-256",
  criteria: "Criteria",
  setBy: "Criteria set by",
  setByForm: "Form",
  setByAi: "AI chat",
  setByAiEdited: "AI chat, then edited",
  askedFor: "What you asked for",
  aiRulesVersion: "AI rules version",
  scoring: "Scoring",
  scoringVersion: "Scoring version",
  weightsMode: "Weights mode",
  defaultWeights: "Default weights",
  orderedWeights: "Ordered by importance",
  weights: "Weights",
  noPreferences: "No preferences, so all scores are 0.",
  counts: "Counts",
  /** The heading and lines of a file with only part of the shortlist. */
  part: "In this file",
  partCount: "Businesses",
  /** "3 of the 40 in your shortlist: the ones you selected" */
  partOf: (n: number, total: number, kind: ExportScope["kind"]) =>
    `${n} of the ${total} in your shortlist: ${kind === "selected" ? "the ones you selected" : "the ones your filters showed"}`,
  partFilters: "Filters",
  /** The last count line of such a file, whose other sheets don't have the whole shortlist. */
  inShortlist: (n: number) => `${n.toLocaleString("en-US")} in your shortlist`,
  overrides: "Overrides",
  omitted: "Omitted",
  none: "None",
  /** "1 record", "2 records": how many omitted rows are listed below. */
  omittedCount: (n: number) => `${n.toLocaleString("en-US")} ${n === 1 ? "record" : "records"}`,
  /** "Synthetic Company 0001, score 100". */
  omittedRow: (company: string | null, score: number) => `${company ?? "No company name"}, score ${score}`,
  technical: "Technical",
  briefJson: "Brief (JSON)",
} as const;

/** What each part of the brief is called in the Item column. */
const SECTION_NAMES: Record<BriefSection, string> = {
  intent: "Goal",
  mustHaves: "Must-haves",
  preferences: "Preferences",
  exclusions: "Leave out",
  listSize: "List size",
  assumptions: "Assumptions",
};

const pad = (n: number) => String(Math.trunc(n)).padStart(2, "0");

/** "2026-11-16 11:24 (UTC+05:30)": `now` in local time, with the time zone's offset from UTC. */
export function localDateTime(now: Date): string {
  const date = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
  const time = `${pad(now.getHours())}:${pad(now.getMinutes())}`;
  // getTimezoneOffset() is minutes behind UTC, so UTC+05:30 is -330.
  const offset = -now.getTimezoneOffset();
  const sign = offset < 0 ? "-" : "+";
  const abs = Math.abs(offset);
  return `${date} ${time} (UTC${sign}${pad(abs / 60)}:${pad(abs % 60)})`;
}

/** "50", "35.7": a share as a percentage rounded to 1 decimal, without a trailing ".0". */
function percent(part: number, total: number): string {
  return String(Math.round((part / total) * 1000) / 10);
}

/** Line breaks, with any spaces or tabs around them. */
const LINE_BREAKS = /[ \t]*(?:\r\n|\r|\n)+[ \t]*/g;

/**
 * The user's first chat message on one line: trimmed, each run of line breaks (and the spaces
 * around it) turned into one space, then cut to `MAX_ASKED_FOR_CHARS` characters with
 * `CUT_MARK` added when it was longer. Code points are counted, so an emoji is never cut in
 * half. Nothing else changes: text such as `=SUM(1,1)` stays as typed (the cell is literal text).
 */
export function askedForText(message: string): string {
  const oneLine = message.trim().replace(LINE_BREAKS, " ");
  const chars = Array.from(oneLine);
  return chars.length > MAX_ASKED_FOR_CHARS ? `${chars.slice(0, MAX_ASKED_FOR_CHARS).join("")}${CUT_MARK}` : oneLine;
}

/**
 * How the criteria were set (TR-52), placed after the brief's lines: always "Criteria set by";
 * for an AI brief also "What you asked for" (when there is a first request) and "AI rules version".
 */
function originRows(origin: ExportBriefOrigin): CriteriaRow[] {
  if (origin.briefSource === "form") return [[CRITERIA_TEXT.setBy, CRITERIA_TEXT.setByForm]];
  const rows: CriteriaRow[] = [
    [CRITERIA_TEXT.setBy, origin.editedAfterAi ? CRITERIA_TEXT.setByAiEdited : CRITERIA_TEXT.setByAi],
  ];
  const askedFor = origin.firstAiRequest === null ? "" : askedForText(origin.firstAiRequest);
  if (askedFor !== "") rows.push([CRITERIA_TEXT.askedFor, askedFor]);
  rows.push([CRITERIA_TEXT.aiRulesVersion, origin.aiRulesVersion]);
  return rows;
}

function scoringRows(rankResult: RankResult): CriteriaRow[] {
  const ordered = (rankResult.brief.priorityOrder ?? []).length > 0;
  const rows: CriteriaRow[] = [
    [CRITERIA_TEXT.scoringVersion, rankResult.scoringVersion],
    [CRITERIA_TEXT.weightsMode, ordered ? CRITERIA_TEXT.orderedWeights : CRITERIA_TEXT.defaultWeights],
  ];
  const total = rankResult.weights.reduce((sum, { weight }) => sum + weight, 0);
  if (total === 0) return [...rows, [CRITERIA_TEXT.weights, CRITERIA_TEXT.noPreferences]];
  // Heaviest first, so an ordered brief reads in its importance order. The sort is stable and
  // `weights` is in the fixed dimension order, so equal weights keep that order.
  const byWeight = [...rankResult.weights].sort((a, b) => b.weight - a.weight);
  return [
    ...rows,
    ...byWeight.map(({ dimension, weight }): CriteriaRow => [
      DIMENSION_NAMES[dimension],
      `${weight} (${percent(weight, total)}%)`,
    ]),
  ];
}

function overrideRows(rankResult: RankResult): CriteriaRow[] {
  const omitted = rankResult.omittedRows;
  if (omitted.length === 0) return [[CRITERIA_TEXT.omitted, CRITERIA_TEXT.none]];
  return [
    [CRITERIA_TEXT.omitted, CRITERIA_TEXT.omittedCount(omitted.length)],
    ...omitted.map(({ record, displayScore }): CriteriaRow => {
      const { company, recordId } = record.normalized;
      return [recordId, CRITERIA_TEXT.omittedRow(company.known ? company.value : null, displayScore)];
    }),
  ];
}

/** For a file with only part of the shortlist: how many of how many, which, and the filters in use. Otherwise no section. */
function partSection(rankResult: RankResult, counts: Counts, scope: ExportScope | undefined): CriteriaSection[] {
  if (!scope) return [];
  const rows: CriteriaRow[] = [[CRITERIA_TEXT.partCount, CRITERIA_TEXT.partOf(rankResult.shortlist.length, counts.exported, scope.kind)]];
  if (scope.filters.length > 0) rows.push([CRITERIA_TEXT.partFilters, scope.filters.join("; ")]);
  return [{ heading: CRITERIA_TEXT.part, rows }];
}

/** The count lines as on screen. The last one says "in your shortlist and export", so a part of the list says only the first. */
function countRows(counts: Counts, scope: ExportScope | undefined): CriteriaRow[] {
  return describeCounts(counts).map((line): CriteriaRow => ["", scope && line.key === "exported" ? CRITERIA_TEXT.inShortlist(counts.exported) : line.text]);
}

/**
 * The Criteria sheet's sections for one ranking run, in order: the title, Created,
 * Source file, Criteria (ending with how they were set), Scoring, Counts, Overrides, Technical.
 *
 * - `counts`: `buildCounts()` for the same `rankResult`.
 * - `source`: the file the rows came from.
 * - `now`: when the file is made, shown in local time with its offset.
 * - `origin`: how the brief was made (TR-52), see `originRows()`.
 * - `scope`: for a file with part of the shortlist, which part: "In this file", after Created.
 *
 * Criteria are the brief's summary lines (`describeLines()`, as on screen), then how they were
 * set: "Criteria set by", and for an AI brief "What you asked for" and "AI rules version". Weights show each
 * active dimension's points and its share of the total. The brief is also written out as JSON,
 * so the run can be repeated exactly.
 */
export function criteriaTable({
  rankResult,
  counts,
  source,
  now,
  origin,
  scope,
}: {
  rankResult: RankResult;
  counts: Counts;
  source: ExportSource;
  now: Date;
  origin: ExportBriefOrigin;
  scope?: ExportScope;
}): CriteriaSection[] {
  return [
    {
      heading: null,
      rows: [[CRITERIA_TEXT.title, ""]],
    },
    { heading: CRITERIA_TEXT.created, rows: [[CRITERIA_TEXT.dateTime, localDateTime(now)]] },
    ...partSection(rankResult, counts, scope),
    {
      heading: CRITERIA_TEXT.source,
      rows: [
        [CRITERIA_TEXT.fileName, source.fileName],
        [CRITERIA_TEXT.layout, source.layout],
        [CRITERIA_TEXT.sheet, source.sheetName],
        [CRITERIA_TEXT.sha256, source.sha256],
      ],
    },
    {
      heading: CRITERIA_TEXT.criteria,
      rows: [
        ...describeLines(rankResult.brief).map((line): CriteriaRow => [SECTION_NAMES[line.section], line.text]),
        ...originRows(origin),
      ],
    },
    { heading: CRITERIA_TEXT.scoring, rows: scoringRows(rankResult) },
    { heading: CRITERIA_TEXT.counts, rows: countRows(counts, scope) },
    { heading: CRITERIA_TEXT.overrides, rows: overrideRows(rankResult) },
    { heading: CRITERIA_TEXT.technical, rows: [[CRITERIA_TEXT.briefJson, JSON.stringify(rankResult.brief)]] },
  ];
}
