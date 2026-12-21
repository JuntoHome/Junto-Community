"use client";

import { useEffect, useId, useRef } from "react";
import { buttonClasses } from "@/components/ui/button";
import { Icon } from "@/components/ui/icon";
import { type ConfirmItem, DISCOVERY_TEXT } from "../../discovery";

const TEXT = DISCOVERY_TEXT.confirm;

/**
 * The confirm box of Find contacts (TR-66): a native `<dialog>` opened with `showModal()`, like
 * the intro panel, so the page behind it is inert and focus stays inside. Focus starts on its
 * heading; Esc and Cancel close it, and the Results step puts focus back on Find contacts.
 *
 * It lists the ticked businesses in rank order (marking any searched before, whose result is
 * replaced), states the six fields that are sent for each and that they are used in web searches,
 * the most the run can cost, how many have no website, and, for the demo files, that their
 * made-up businesses won't be found. Render only: the list and the notes come from
 * `confirmItems()`, `withoutWebsite()` and `usesTestDomains()`.
 */
export function ConfirmDialog({
  items,
  demoNote,
  noWebsite,
  onCancel,
  onConfirm,
}: {
  items: readonly ConfirmItem[];
  /** Show the demo file note. */
  demoNote: boolean;
  /** How many of `items` have no website (`withoutWebsite()`): a note when any. */
  noWebsite: number;
  /** Esc or Cancel. */
  onCancel: () => void;
  /** Find contacts. The Results step closes the box by unmounting it. */
  onConfirm: () => void;
}) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const ids = { title: useId(), sent: useId() };

  useEffect(() => {
    const dialog = dialogRef.current;
    if (dialog && !dialog.open) dialog.showModal();
    headingRef.current?.focus();
  }, []);

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby={ids.title}
      aria-describedby={ids.sent}
      aria-modal="true"
      onClose={onCancel}
      className="m-auto max-h-[calc(100dvh-2rem)] w-[calc(100%-2rem)] max-w-2xl overflow-y-auto rounded-2xl border border-sand bg-white p-0 text-ink shadow-card-strong backdrop:bg-navy-deep/60 backdrop:backdrop-blur-sm motion-safe:animate-rise"
    >
      <div className="flex flex-col gap-5 p-5 sm:p-7">
        <div className="flex items-start gap-4">
          <span
            aria-hidden="true"
            className="flex size-12 shrink-0 items-center justify-center rounded-2xl bg-linear-to-br from-gold to-gold-glow text-white shadow-lg shadow-gold/30"
          >
            <Icon name="search" size={22} />
          </span>
          <h2
            id={ids.title}
            ref={headingRef}
            tabIndex={-1}
            className="min-w-0 pt-1.5 text-2xl leading-tight font-semibold tracking-tight wrap-break-word text-navy focus:outline-none"
          >
            {TEXT.title(items.length)}
          </h2>
        </div>

        <section className="flex gap-3 rounded-xl border border-fog bg-mist/60 p-4 text-base">
          <Icon name="lock" size={20} className="mt-0.5 shrink-0 text-navy" />
          <div className="flex min-w-0 flex-col gap-2">
            <p id={ids.sent} className="font-semibold text-navy">
              {TEXT.whatIsSent}
            </p>
            <p className="text-slate">{TEXT.costNote(items.length)}</p>
          </div>
        </section>

        <div className="flex flex-col gap-2">
          <h3 className="text-[13px] font-bold tracking-[0.08em] text-muted uppercase">{TEXT.listLabel}</h3>
          <ol className="flex flex-col divide-y divide-sand overflow-hidden rounded-xl border border-sand text-base">
            {items.map((item) => (
              <li key={item.recordId} className="flex min-w-0 items-center gap-3 px-3 py-2.5">
                {/* Screen readers hear TEXT.item() ("1 Saguaro Metal Works"); the eye sees a rank badge. */}
                <span className="sr-only">{TEXT.item(item.rank, item.company)}</span>
                <span
                  aria-hidden="true"
                  className="flex h-7 min-w-7 shrink-0 items-center justify-center rounded-full bg-navy px-2 text-sm font-semibold text-white"
                >
                  {item.rank}
                </span>
                <span aria-hidden="true" className="flex min-w-0 flex-col">
                  <span className="font-semibold wrap-anywhere text-ink">{item.company}</span>
                  {item.searchedBefore && <span className="text-[15px] text-muted">{TEXT.searchedBefore}</span>}
                </span>
                {item.searchedBefore && <span className="sr-only">{TEXT.searchedBefore}</span>}
              </li>
            ))}
          </ol>
        </div>

        {noWebsite > 0 && (
          <p className="flex gap-2.5 rounded-xl border border-sand bg-ivory p-3 text-base text-slate">
            <Icon name="info" size={20} className="mt-0.5 shrink-0 text-muted" />
            <span className="min-w-0">{TEXT.noWebsite(noWebsite, items.length)}</span>
          </p>
        )}

        {demoNote && (
          <p className="flex gap-2.5 rounded-xl border border-peach-border bg-peach-soft p-3 text-base text-peach-text">
            <Icon name="alert" size={20} className="mt-0.5 shrink-0" />
            <span className="min-w-0">{TEXT.demoNote}</span>
          </p>
        )}
      </div>

      {/* Stays in view while the list scrolls. Phones: full-width buttons, with Find contacts on top. */}
      <div className="sticky bottom-0 flex flex-col-reverse gap-3 border-t border-sand bg-panel px-5 py-4 sm:flex-row sm:flex-wrap sm:justify-end sm:px-7">
        <button type="button" onClick={() => dialogRef.current?.close()} className={buttonClasses("subtle", "md", "cursor-pointer max-sm:w-full")}>
          {TEXT.cancel}
        </button>
        <button type="button" onClick={onConfirm} className={buttonClasses("navy", "md", "cursor-pointer shadow-sm max-sm:w-full")}>
          <Icon name="search" size={18} className="shrink-0" />
          {TEXT.find}
        </button>
      </div>
    </dialog>
  );
}
