"use client";

import { useEffect, useId, useRef } from "react";
import { buttonClasses } from "@/components/ui/button";
import { type ConfirmItem, DISCOVERY_TEXT } from "../../discovery";

const TEXT = DISCOVERY_TEXT.confirm;

/**
 * The confirm box of Find contacts (TR-66): a native `<dialog>` opened with `showModal()`, like
 * the intro panel, so the page behind it is inert and focus stays inside. Focus starts on its
 * heading; Esc and Cancel close it, and the Results step puts focus back on Find contacts.
 *
 * It lists the ticked businesses in rank order, states the six fields that are sent for each and
 * that they are used in web searches, and, for the demo files, that their made-up businesses won't
 * be found. Render only: the list and the note come from `confirmItems()` and `usesTestDomains()`.
 */
export function ConfirmDialog({
  items,
  demoNote,
  onCancel,
  onConfirm,
}: {
  items: readonly ConfirmItem[];
  /** Show the demo file note. */
  demoNote: boolean;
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
      className="m-auto max-h-[calc(100dvh-2rem)] w-[calc(100%-2rem)] max-w-2xl overflow-y-auto rounded-xl border border-sand bg-white p-0 text-ink shadow-xl backdrop:bg-navy-deep/60"
    >
      <div className="flex flex-col gap-5 p-5 sm:p-6">
        <h2
          id={ids.title}
          ref={headingRef}
          tabIndex={-1}
          className="text-2xl font-semibold tracking-tight wrap-break-word text-navy focus:outline-none"
        >
          {TEXT.title(items.length)}
        </h2>

        <section className="flex flex-col gap-2 rounded-lg border border-sand bg-ivory p-4 text-base">
          <p id={ids.sent} className="font-semibold text-navy">
            {TEXT.whatIsSent}
          </p>
          <p className="text-slate">{TEXT.costNote}</p>
        </section>

        <div className="flex flex-col gap-2">
          <h3 className="font-semibold text-navy">{TEXT.listLabel}</h3>
          <ol className="flex flex-col gap-1 text-base">
            {items.map((item) => (
              <li key={item.recordId} className="wrap-anywhere">
                {TEXT.item(item.rank, item.company)}
              </li>
            ))}
          </ol>
        </div>

        {demoNote && <p className="rounded-lg border border-peach-border bg-peach-soft p-3 text-base text-peach-text">{TEXT.demoNote}</p>}

        {/* Phones: full-width buttons, with Find contacts on top. */}
        <div className="flex flex-col-reverse gap-3 sm:flex-row sm:flex-wrap sm:justify-end">
          <button type="button" onClick={() => dialogRef.current?.close()} className={buttonClasses("outline", "md", "cursor-pointer max-sm:w-full")}>
            {TEXT.cancel}
          </button>
          <button type="button" onClick={onConfirm} className={buttonClasses("navy", "md", "cursor-pointer max-sm:w-full")}>
            {TEXT.find}
          </button>
        </div>
      </div>
    </dialog>
  );
}
