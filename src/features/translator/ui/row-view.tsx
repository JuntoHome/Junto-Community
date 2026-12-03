import type { ReactNode } from "react";
import { Icon } from "@/components/ui/icon";
import { cn } from "@/lib/cn";
import { pickIntroFields, type PickedIntro } from "../ai";
import type { MappingRow } from "../import/describe-mapping";
import type { Text } from "../normalize/types";
import type { ShortlistRow } from "../ranking";
import { contactLines, missingFields } from "../ranking/missing";
import { type Reason, type ReasonKind, REASON_TEXT } from "../ranking/reasons";

// Every string these pieces show. Plain language, no em-dashes.
const TEXT = {
  unknown: "Unknown",
  detailLabels: {
    otherExecutives: "Other executives",
    naics: "Industry (NAICS)",
    employeeRange: "Employee range",
    address: "Address",
  },
  /** "Row 2 in your file" */
  sourceRow: (row: number) => `Row ${row} in your file`,
  /** "Also in your file as SYN-0500 (row 501)" */
  alsoAs: (others: string) => `Also in your file as ${others}`,
  duplicateRow: (recordId: string, row: number) => `${recordId} (row ${row})`,
} as const;

/** "A", "A and B", "A, B and C". */
function joinList(items: readonly string[]): string {
  return items.length <= 1 ? items.join("") : `${items.slice(0, -1).join(", ")} and ${items[items.length - 1]}`;
}

/** A value's display text, or null when the record doesn't have it. */
const known = (text: Text): string | null => (text.known ? text.value : null);

/** A value as a list of lines: its text, or nothing when the record doesn't have it. */
const linesOf = (text: Text): string[] => (text.known ? [text.value] : []);

/** The known parts of `parts`, joined with ", ", or null when none is known. */
function joinKnown(parts: readonly Text[]): string | null {
  const values = parts.flatMap((part) => (part.known ? [part.value] : []));
  return values.length > 0 ? values.join(", ") : null;
}

/** One labelled group of extra lines in a row's Details. */
type DetailItem = { label: string; lines: string[] };

/**
 * Everything one row shows, worked out once, so the top matches, the table and the cards can't
 * differ. Null means the record has no value, shown as "Unknown". Values are plain text, never links.
 */
export type RowView = {
  id: string;
  rank: number;
  pinned: boolean;
  company: string | null;
  /** "Phoenix, AZ", or the one part that is known. */
  location: string | null;
  name: string | null;
  title: string | null;
  /** The email when known, otherwise phone and website (each that is known), one per line. Empty when none is known. */
  contact: string[];
  score: number;
  /** The reasons as ranking gave them. */
  reasons: Reason[];
  /** `missingFields()`, empty for none. */
  missing: string[];
  /** Only the items that have a value. */
  details: DetailItem[];
  /** "Row 2 in your file" and, for a row with duplicates, "Also in your file as ...". */
  source: string[];
  /** `pickIntroFields()` (TR-48): the six intro fields, or why there are none (no company name). */
  intro: PickedIntro;
};

export function rowView(row: ShortlistRow, mapping: readonly MappingRow[]): RowView {
  const { record } = row;
  const r = record.normalized;

  const executives = r.otherExecutives.flatMap((e) => {
    const line = [e.name, e.title].filter((part) => part !== null).join(", ");
    return line === "" ? [] : [line];
  });
  const address = joinKnown([r.address, r.zip]);
  const details: DetailItem[] = [
    { label: TEXT.detailLabels.otherExecutives, lines: executives },
    { label: TEXT.detailLabels.naics, lines: linesOf(r.naicsDescription) },
    { label: TEXT.detailLabels.employeeRange, lines: linesOf(r.employeeRange) },
    { label: TEXT.detailLabels.address, lines: address === null ? [] : [address] },
  ].filter((item) => item.lines.length > 0);

  const duplicates = record.duplicateIds.map((id, i) => TEXT.duplicateRow(id, record.duplicateRows[i]));
  const source = [TEXT.sourceRow(record.sourceRow), ...(duplicates.length > 0 ? [TEXT.alsoAs(joinList(duplicates))] : [])];

  return {
    id: r.recordId,
    rank: row.rank,
    pinned: row.override === "pinned",
    company: known(r.company),
    location: joinKnown([r.city, r.state]),
    name: known(r.name),
    title: known(r.title),
    contact: contactLines(r),
    score: row.displayScore,
    reasons: row.reasons,
    missing: missingFields(r, mapping),
    details,
    source,
    intro: pickIntroFields(row),
  };
}

/** "Unknown", muted, as real text so it doesn't rely on colour. */
export function Unknown() {
  return <span className="text-subtle italic">{TEXT.unknown}</span>;
}

export function Value({ value }: { value: string | null }) {
  return value === null ? <Unknown /> : <>{value}</>;
}

export function Lines({ lines, fallback }: { lines: readonly string[]; fallback: ReactNode }) {
  if (lines.length === 0) return fallback;
  return (
    <ul className="flex flex-col gap-1">
      {lines.map((line, i) => (
        <li key={i}>{line}</li>
      ))}
    </ul>
  );
}

export function PinnedBadge() {
  return (
    <span className="inline-block rounded-md bg-navy px-2 py-0.5 text-[13px] font-semibold text-white">{REASON_TEXT.pinned}</span>
  );
}

/** Each kind's mark beside its reason. Decorative: the reason's own words say "(required)" and so on. */
const REASON_MARKS: Record<ReasonKind, { mark: ReactNode; className: string }> = {
  required: { mark: <Icon name="check" size={12} />, className: "bg-sage text-green" },
  preferred: { mark: <Icon name="check" size={12} />, className: "bg-sage text-green" },
  "not-preferred": { mark: <Icon name="close" size={10} />, className: "bg-ivory text-subtle" },
  unknown: { mark: "?", className: "bg-peach-soft text-peach-text" },
  info: { mark: "i", className: "bg-mist text-navy" },
};

/** Why a row is in the list: the reasons exactly as ranking wrote them, each with a mark for its kind. */
export function Reasons({ reasons }: { reasons: readonly Reason[] }) {
  return (
    <ul className="flex flex-col gap-1">
      {reasons.map(({ kind, text }, i) => (
        <li key={i} className={cn("flex min-w-0 items-start gap-2", kind === "not-preferred" && "text-muted")}>
          <span
            aria-hidden="true"
            className={cn(
              "mt-0.5 flex size-[18px] shrink-0 items-center justify-center rounded-full text-xs font-bold",
              REASON_MARKS[kind].className,
            )}
          >
            {REASON_MARKS[kind].mark}
          </span>
          <span className="min-w-0 wrap-anywhere">{text}</span>
        </li>
      ))}
    </ul>
  );
}

/** The score out of 100 as a thin bar under the figure. Decorative: the figure is beside it. */
export function ScoreBar({ score, className }: { score: number; className?: string }) {
  return (
    <span aria-hidden="true" className={cn("block h-1.5 overflow-hidden rounded-full bg-sand", className)}>
      <span className="block h-full rounded-full bg-gold" style={{ width: `${Math.max(0, Math.min(100, score))}%` }} />
    </span>
  );
}
