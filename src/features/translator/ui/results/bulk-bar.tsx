"use client";

import { type Ref, useId, useState } from "react";
import { buttonClasses } from "@/components/ui/button";
import { Icon } from "@/components/ui/icon";
import { cn } from "@/lib/cn";
import { DISCOVERY_TEXT, MAX_BUSINESSES_PER_RUN } from "../../discovery";
import type { ExcelState } from "../use-excel-download";
import { emailsToCopy } from "./contact-methods";
import { copyText } from "./copy-text";
import { INCOMPLETE_STATES, type TableRow } from "./table-rows";

// Every string the bar shows. Plain language, no em-dashes.
const TEXT = {
  region: "Actions for the selected businesses",
  hint: "Select businesses to find their contacts, copy emails, export or remove them.",
  selected: (count: number) => `${count} selected`,
  /** "2 more are selected but hidden by your filters. Nothing is done to them." */
  hidden: (count: number) =>
    `${count} more ${count === 1 ? "is" : "are"} selected but hidden by your filters. Nothing is done to ${count === 1 ? "it" : "them"}.`,
  noCompany: (count: number) => `${count} ${count === 1 ? "has" : "have"} no company name, so ${count === 1 ? "it" : "they"} can't be searched.`,
  find: (count: number) => (count === 0 ? DISCOVERY_TEXT.confirm.find : DISCOVERY_TEXT.findContacts(count)),
  retry: (count: number) => `Retry incomplete (${count})`,
  copy: "Copy emails",
  export: "Export",
  remove: "Remove",
  clear: "Clear",
  /** "Copied 3 emails. 2 unverified leads were left out: check those first." */
  copied: (count: number, unverified: number) =>
    `Copied ${count} ${count === 1 ? "email" : "emails"}.${unverified > 0 ? ` ${TEXT.leftOut(unverified)}` : ""}`,
  leftOut: (count: number) => `${count} unverified ${count === 1 ? "lead was" : "leads were"} left out: check ${count === 1 ? "it" : "those"} first.`,
  noEmails: "The selected businesses have no verified email, and none from your file.",
  copyFailed: "Your browser didn't allow copying. Allow it and try again, or export the businesses.",
} as const;

/**
 * What can be done with the selected businesses: Find contacts, Retry incomplete, Copy emails, Export
 * and Remove, each on exactly `selected`: the selected rows the filters show, on any page. While a
 * run is going it shows how much is done, with Stop.
 *
 * Find contacts and Retry take at most `MAX_BUSINESSES_PER_RUN`: with more selected they say how
 * many to deselect, and never search only some. They, and Export while a file is made, are
 * `aria-disabled`, not `disabled`, so they keep focus (Find contacts gets it back when the confirm
 * box closes). Copy emails takes verified emails and the file's own, and says how many unverified
 * leads it left out.
 */
export function BulkBar({
  selected,
  selectedHidden,
  search,
  excel,
  onExport,
  onRemove,
  onClear,
  findRef,
}: {
  selected: readonly TableRow[];
  selectedHidden: number;
  /** Find contacts, or null when it is off. */
  search: {
    running: boolean;
    progress: { done: number; total: number };
    canSearch: (row: TableRow) => boolean;
    onFind: (rows: readonly TableRow[]) => void;
    onStop: () => void;
  } | null;
  excel: ExcelState;
  onExport: () => void;
  onRemove: () => void;
  onClear: () => void;
  /** The Find contacts button, for focus to come back to after the confirm box. */
  findRef: Ref<HTMLButtonElement>;
}) {
  const reasonId = useId();
  // What Copy emails said, and for which selection: another selection clears it.
  const [copy, setCopy] = useState<{ text: string; of: string } | null>(null);
  const selection = selected.map((row) => row.id).join(" ");
  const some = selected.length > 0;
  const searchable = search ? selected.filter(search.canSearch) : [];
  const incomplete = searchable.filter((row) => INCOMPLETE_STATES.includes(row.state));
  const running = search?.running ?? false;

  const reason = running
    ? DISCOVERY_TEXT.running
    : searchable.length > MAX_BUSINESSES_PER_RUN
      ? DISCOVERY_TEXT.tooManySelected(searchable.length)
      : search && some && searchable.length < selected.length
        ? TEXT.noCompany(selected.length - searchable.length)
        : null;

  async function copyEmails() {
    const { emails, unverified } = emailsToCopy(selected.map((row) => row.methods));
    if (emails.length === 0) return setCopy({ of: selection, text: unverified > 0 ? `${TEXT.noEmails} ${TEXT.leftOut(unverified)}` : TEXT.noEmails });
    setCopy({ of: selection, text: (await copyText(emails.join(", "))) ? TEXT.copied(emails.length, unverified) : TEXT.copyFailed });
  }

  /** Find contacts or Retry, on `rows`: blocked with none, too many, or while a run is going. */
  const searchButton = (rows: readonly TableRow[], label: string, main: boolean) => {
    const blocked = running || rows.length === 0 || rows.length > MAX_BUSINESSES_PER_RUN;
    return (
      <button
        ref={main ? findRef : undefined}
        type="button"
        onClick={() => {
          if (!blocked) search?.onFind(rows);
        }}
        aria-disabled={blocked || undefined}
        aria-describedby={blocked && reason ? reasonId : undefined}
        className={buttonClasses(main ? "navy" : "subtle", "xs", cn("px-3!", blocked ? "cursor-not-allowed opacity-50" : "cursor-pointer"))}
      >
        {main && running ? (
          <span aria-hidden="true" className="block size-4 shrink-0 rounded-full border-2 border-current border-t-transparent motion-safe:animate-spin" />
        ) : (
          <Icon name={main ? "search" : "refresh"} size={16} className="shrink-0" />
        )}
        {main && running ? DISCOVERY_TEXT.finding : label}
      </button>
    );
  };

  const message = copy?.of === selection ? copy.text : "";
  return (
    <section
      aria-label={TEXT.region}
      className={cn("flex flex-col gap-2 rounded-2xl border p-2.5 shadow-soft transition-colors", some ? "border-navy/30 bg-mist" : "border-sand bg-white")}
    >
      <div className="flex flex-wrap items-center gap-2">
        <p role="status" className={cn("px-1.5 text-[15px]", some ? "font-semibold text-ink" : "text-slate max-sm:basis-full")}>
          {some ? TEXT.selected(selected.length) : TEXT.hint}
        </p>
        <div className={cn("flex flex-wrap items-center gap-2", !some && "sm:ml-auto")}>
          {search && searchButton(searchable, TEXT.find(searchable.length), true)}
          {search && incomplete.length > 0 && !running && searchButton(incomplete, TEXT.retry(incomplete.length), false)}
          {some && (
            <>
              <button type="button" onClick={() => void copyEmails()} className={action}>
                <Icon name="copy" size={16} className="shrink-0" />
                {TEXT.copy}
              </button>
              <button type="button" onClick={() => excel !== "preparing" && onExport()} aria-disabled={excel === "preparing" || undefined} className={action}>
                <Icon name="download" size={16} className="shrink-0" />
                {TEXT.export}
              </button>
              <button type="button" onClick={onRemove} className={buttonClasses("subtle", "xs", "cursor-pointer px-3! text-red-700! hover:border-red-700")}>
                <Icon name="trash" size={16} className="shrink-0" />
                {TEXT.remove}
              </button>
              <button
                type="button"
                onClick={onClear}
                className="inline-flex min-h-10 cursor-pointer items-center gap-1.5 rounded-lg px-2.5 text-[15px] font-semibold text-slate hover:bg-white hover:text-ink max-md:min-h-11"
              >
                <Icon name="close" size={14} className="shrink-0" />
                {TEXT.clear}
              </button>
            </>
          )}
        </div>
        {running && search && (
          <div className="flex min-w-0 items-center gap-3 max-sm:basis-full sm:ml-auto">
            <span className="text-[15px] font-semibold whitespace-nowrap text-ink tabular-nums">{DISCOVERY_TEXT.progress(search.progress.done, search.progress.total)}</span>
            <progress
              aria-label={DISCOVERY_TEXT.finding}
              value={search.progress.done}
              max={search.progress.total}
              className="h-2 w-32 min-w-0 overflow-hidden rounded-full max-sm:flex-1 [&::-moz-progress-bar]:bg-navy [&::-webkit-progress-bar]:bg-sand [&::-webkit-progress-value]:bg-navy"
            />
            <button type="button" onClick={search.onStop} className={buttonClasses("dangerOutline", "xs", "cursor-pointer px-3!")}>
              <span aria-hidden="true" className="block size-2.5 shrink-0 rounded-[3px] bg-current" />
              {DISCOVERY_TEXT.stop}
            </button>
          </div>
        )}
      </div>
      {reason && (
        <p id={reasonId} className={running ? "sr-only" : note}>
          <Icon name="info" size={16} className="mt-0.5 shrink-0" />
          {reason}
        </p>
      )}
      {selectedHidden > 0 && (
        <p className={note}>
          <Icon name="info" size={16} className="mt-0.5 shrink-0" />
          {TEXT.hidden(selectedHidden)}
        </p>
      )}
      <p role="status" className={cn(note, "empty:hidden")}>
        {message}
      </p>
    </section>
  );
}

const action = buttonClasses("subtle", "xs", "cursor-pointer px-3! aria-disabled:cursor-default aria-disabled:opacity-50");
const note = "flex items-start gap-2 px-1.5 text-[15px] text-slate";
