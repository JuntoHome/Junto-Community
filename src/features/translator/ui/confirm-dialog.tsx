"use client";

import { type ReactNode, useEffect, useId, useRef } from "react";
import { buttonClasses } from "@/components/ui/button";
import { Icon, type IconName } from "@/components/ui/icon";
import { cn } from "@/lib/cn";

const TEXT = { cancel: "Cancel", close: "Close" } as const;

/**
 * Asks before something is done: "Find contacts for 3 businesses?" (TR-66), "Remove 3 businesses
 * from your shortlist?". A native `<dialog>` opened with `showModal()`, like the intro panel, so the
 * page behind it is inert and focus stays inside. Focus starts on its heading; Esc, the close button
 * and Cancel close it, and whoever opened it puts focus back.
 *
 * `children` goes between the question and the buttons: Find contacts lists the businesses it will
 * search there. (What is sent, the cost and the notes stay out, as removed on 2026-12-23.)
 */
export function ConfirmDialog({
  title,
  body,
  icon,
  confirmLabel,
  danger = false,
  children,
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
  /** Shown under the question, e.g. the businesses it is about. */
  children?: ReactNode;
  /** Esc, the close button or Cancel. */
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

  const close = () => dialogRef.current?.close();

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby={titleId}
      aria-describedby={body ? bodyId : undefined}
      aria-modal="true"
      onClose={onCancel}
      className="m-auto max-h-[calc(100dvh-2rem)] w-[calc(100%-2rem)] max-w-md overflow-hidden rounded-2xl border border-sand bg-white p-0 text-ink shadow-card-strong backdrop:bg-ink/50 backdrop:backdrop-blur-sm motion-safe:animate-rise"
    >
      <div className="flex max-h-[calc(100dvh-2rem)] flex-col">
        <div className="relative px-5 pt-5 pb-4 sm:px-6 sm:pt-6">
          <button
            type="button"
            onClick={close}
            className="absolute top-3 right-3 inline-flex size-9 cursor-pointer items-center justify-center rounded-lg text-muted transition-colors hover:bg-mist hover:text-ink max-md:size-11"
          >
            <Icon name="close" size={16} />
            <span className="sr-only">{TEXT.close}</span>
          </button>
          <span
            aria-hidden="true"
            className={cn("flex size-11 items-center justify-center rounded-xl ring-1", danger ? "bg-red-50 text-red-700 ring-red-100" : "bg-mist text-navy ring-fog")}
          >
            <Icon name={icon} size={20} />
          </span>
          <h2
            id={titleId}
            ref={headingRef}
            tabIndex={-1}
            className="mt-4 pr-8 text-xl leading-snug font-semibold tracking-tight wrap-break-word text-ink focus:outline-none sm:text-2xl"
          >
            {title}
          </h2>
          {body && (
            <p id={bodyId} className="mt-1.5 text-[15px] leading-relaxed text-slate">
              {body}
            </p>
          )}
        </div>

        {children && <div className="min-h-0 overflow-y-auto px-5 pb-5 sm:px-6">{children}</div>}

        {/* Phones: full-width buttons, with the confirm button on top. */}
        <div className="flex flex-col-reverse gap-2.5 border-t border-sand bg-panel px-5 py-4 sm:flex-row sm:justify-end sm:px-6">
          <button type="button" onClick={close} className={buttonClasses("subtle", "md", "cursor-pointer max-sm:w-full")}>
            {TEXT.cancel}
          </button>
          <button type="button" onClick={onConfirm} className={buttonClasses(danger ? "danger" : "navy", "md", "cursor-pointer shadow-sm max-sm:w-full")}>
            <Icon name={icon} size={18} className="shrink-0" />
            {confirmLabel}
          </button>
        </div>
      </div>
    </dialog>
  );
}
