"use client";

import { useMemo } from "react";
import type { SearchBrief } from "../criteria/schema";
import type { GroupedRecord } from "../normalize/duplicates";
import { filterRecords } from "../ranking/filter";

// Plain language, no em-dashes.
const TEXT = {
  heading: "Live match count",
  of: (total: string) => `of ${total} businesses`,
  help: "Must-haves narrow this number. Preferences only change the order.",
} as const;

export const formatCount = (n: number) => n.toLocaleString("en-US");

/** How many records pass `brief`'s filters, by the ranking's own `filterRecords()`. All of them when there is no brief. */
export function useMatchCount(records: readonly GroupedRecord[], brief: SearchBrief | null): number {
  return useMemo(() => (brief ? filterRecords(records, brief).counts.eligible : records.length), [records, brief]);
}

/**
 * The match count card, beside the chat and beside the form. `note` replaces the figure's
 * explanation, for a form that can't be counted yet.
 */
export function MatchCount({ matching, total, note }: { matching: number; total: number; note?: string }) {
  const share = total === 0 ? 0 : (matching / total) * 100;
  return (
    <div className="rounded-xl border border-sand bg-ivory p-4">
      <p className="text-[13px] font-semibold tracking-[0.08em] text-subtle uppercase">{TEXT.heading}</p>
      <p className="mt-1.5 flex flex-wrap items-baseline gap-x-2.5">
        <span className="text-[40px] leading-tight font-semibold tracking-tight text-ink">{formatCount(matching)}</span>
        <span className="text-[15px] text-muted">{TEXT.of(formatCount(total))}</span>
      </p>
      <div aria-hidden="true" className="mt-2 h-1.5 overflow-hidden rounded-full bg-sand">
        <div className="h-full rounded-full bg-gold transition-[width] duration-300" style={{ width: `${share}%` }} />
      </div>
      <p className="mt-3 text-sm leading-snug text-muted">{note ?? TEXT.help}</p>
    </div>
  );
}
