"use client";

import { useEffect, useId, useRef } from "react";
import { buttonClasses } from "@/components/ui/button";
import { Icon, type IconName } from "@/components/ui/icon";
import { cn } from "@/lib/cn";

const TEXT = { cancel: "Cancel" } as const;

/**
 * Asks before something is done: "Find contacts for 3 businesses?" (TR-66), "Remove 3 businesses
 * from your shortlist?". A native `<dialog>` opened with `showModal()`, like the intro panel, so the
 * page behind it is inert and focus stays inside. Focus starts on its heading; Esc and Cancel close
 * it, and whoever opened it puts focus back.
 *
 * Find contacts gives only the question. (The list of businesses, what is sent, the cost and the
 * notes were removed on 2026-12-23.)
 */
export function ConfirmDialog({
  title,
  body,
  icon,
  confirmLabel,
  danger = false,
  onCancel,
  onConfirm,
}: {
  title: string;
  /** What it does, when the question doesn't say it all. */
  body?: string;
  /** On the heading and the confirm button. */
  icon: IconName;
  confirmLabel: string;
  /** It takes something away: the icon and the button are red. */
  danger?: boolean;
  /** Esc or Cancel. */
  onCancel: () => void;
  /** The confirm button. The opener closes the box by unmounting it. */
  onConfirm: () => void;
}) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const titleId = useId();
  const bodyId = useId();

  useEffect(() => {
    const dialog = dialogRef.current;
    if (dialog && !dialog.open) dialog.showModal();
    headingRef.current?.focus();
  }, []);

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby={titleId}
      aria-describedby={body ? bodyId : undefined}
      aria-modal="true"
      onClose={onCancel}
      className="m-auto max-h-[calc(100dvh-2rem)] w-[calc(100%-2rem)] max-w-lg overflow-y-auto rounded-2xl border border-sand bg-white p-0 text-ink shadow-card-strong backdrop:bg-ink/50 backdrop:backdrop-blur-sm motion-safe:animate-rise"
    >
      <div className="p-5 sm:p-7">
        <div className="flex items-start gap-4">
          <span
            aria-hidden="true"
            className={cn(
              "flex size-12 shrink-0 items-center justify-center rounded-2xl",
              danger ? "bg-red-50 text-red-700" : "bg-linear-to-br from-gold to-gold-glow text-white shadow-lg shadow-gold/30",
            )}
          >
            <Icon name={icon} size={22} />
          </span>
          <div className="min-w-0 pt-1.5">
            <h2
              id={titleId}
              ref={headingRef}
              tabIndex={-1}
              className="text-2xl leading-tight font-semibold tracking-tight wrap-break-word text-ink focus:outline-none"
            >
              {title}
            </h2>
            {body && (
              <p id={bodyId} className="mt-2 text-base text-muted">
                {body}
              </p>
            )}
          </div>
        </div>
      </div>

      {/* Phones: full-width buttons, with the confirm button on top. */}
      <div className="flex flex-col-reverse gap-3 border-t border-sand bg-panel px-5 py-4 sm:flex-row sm:flex-wrap sm:justify-end sm:px-7">
        <button type="button" onClick={() => dialogRef.current?.close()} className={buttonClasses("subtle", "md", "cursor-pointer max-sm:w-full")}>
          {TEXT.cancel}
        </button>
        <button type="button" onClick={onConfirm} className={buttonClasses(danger ? "danger" : "navy", "md", "cursor-pointer shadow-sm max-sm:w-full")}>
          <Icon name={icon} size={18} className="shrink-0" />
          {confirmLabel}
        </button>
      </div>
    </dialog>
  );
}
