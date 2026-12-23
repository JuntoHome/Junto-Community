"use client";

import { useEffect, useId, useRef } from "react";
import { buttonClasses } from "@/components/ui/button";
import { Icon } from "@/components/ui/icon";
import { DISCOVERY_TEXT } from "../../discovery";

const TEXT = DISCOVERY_TEXT.confirm;

/**
 * The confirm box of Find contacts (TR-66): a native `<dialog>` opened with `showModal()`, like
 * the intro panel, so the page behind it is inert and focus stays inside. Focus starts on its
 * heading; Esc and Cancel close it, and the Results step puts focus back on Find contacts.
 *
 * It only asks "Find contacts for 3 businesses?", with Cancel and Find contacts. (The list of
 * businesses, what is sent, the cost and the notes were removed on 2026-12-23.)
 */
export function ConfirmDialog({
  count,
  onCancel,
  onConfirm,
}: {
  /** How many businesses are ticked. */
  count: number;
  /** Esc or Cancel. */
  onCancel: () => void;
  /** Find contacts. The Results step closes the box by unmounting it. */
  onConfirm: () => void;
}) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const titleId = useId();

  useEffect(() => {
    const dialog = dialogRef.current;
    if (dialog && !dialog.open) dialog.showModal();
    headingRef.current?.focus();
  }, []);

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby={titleId}
      aria-modal="true"
      onClose={onCancel}
      className="m-auto max-h-[calc(100dvh-2rem)] w-[calc(100%-2rem)] max-w-lg overflow-y-auto rounded-2xl border border-sand bg-white p-0 text-ink shadow-card-strong backdrop:bg-ink/50 backdrop:backdrop-blur-sm motion-safe:animate-rise"
    >
      <div className="p-5 sm:p-7">
        <div className="flex items-start gap-4">
          <span
            aria-hidden="true"
            className="flex size-12 shrink-0 items-center justify-center rounded-2xl bg-linear-to-br from-gold to-gold-glow text-white shadow-lg shadow-gold/30"
          >
            <Icon name="search" size={22} />
          </span>
          <h2
            id={titleId}
            ref={headingRef}
            tabIndex={-1}
            className="min-w-0 pt-1.5 text-2xl leading-tight font-semibold tracking-tight wrap-break-word text-ink focus:outline-none"
          >
            {TEXT.title(count)}
          </h2>
        </div>
      </div>

      {/* Phones: full-width buttons, with Find contacts on top. */}
      <div className="flex flex-col-reverse gap-3 border-t border-sand bg-panel px-5 py-4 sm:flex-row sm:flex-wrap sm:justify-end sm:px-7">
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
