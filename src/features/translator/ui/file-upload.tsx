"use client";

import { useId, useState, type DragEvent } from "react";
import { buttonClasses } from "@/components/ui/button";
import { Icon } from "@/components/ui/icon";
import { cn } from "@/lib/cn";
import { XLSX_MIME_TYPE } from "../export/file-name";

/**
 * The file picker on the Upload step, inside a drop zone. Both hand the chosen files to
 * `onFiles` (the wizard's `handleWorkbook`), which checks them; nothing is sent anywhere.
 * The input stays focusable and labelled, so keyboard users don't need the drop zone.
 */
export function FileUpload({
  onFiles,
  error,
}: {
  onFiles: (files: readonly File[]) => void;
  /** The last check's problem, shown under the control. A line break starts a new line. */
  error: string | null;
}) {
  const id = useId();
  const ids = { hint: `${id}-hint`, error: `${id}-error` };
  const [dragging, setDragging] = useState(false);

  function onDragOver(event: DragEvent<HTMLDivElement>) {
    // Needed so the browser allows a drop here instead of opening the file.
    event.preventDefault();
    event.dataTransfer.dropEffect = "copy";
    setDragging(true);
  }

  function onDragLeave(event: DragEvent<HTMLDivElement>) {
    // Moving over a child element also fires dragleave; only clear when leaving the zone.
    if (event.currentTarget.contains(event.relatedTarget as Node | null)) return;
    setDragging(false);
  }

  function onDrop(event: DragEvent<HTMLDivElement>) {
    event.preventDefault();
    setDragging(false);
    onFiles(Array.from(event.dataTransfer.files));
  }

  return (
    <div className="flex flex-1 flex-col gap-3">
      {/* A gradient hairline around the card, like an assistant's message box. */}
      <div
        className={cn(
          "rounded-[28px] p-px shadow-soft transition-shadow",
          dragging ? "bg-gold shadow-card" : "bg-linear-to-br from-gold/60 via-sand to-navy/30",
        )}
      >
        <div
          onDragOver={onDragOver}
          onDragLeave={onDragLeave}
          onDrop={onDrop}
          className={cn(
            "flex flex-col items-center justify-center gap-4 rounded-[27px] px-5 py-10 text-center transition-colors md:py-14",
            dragging ? "bg-peach-soft" : "bg-white",
          )}
        >
          <span
            aria-hidden="true"
            className="flex size-14 items-center justify-center rounded-2xl bg-linear-to-br from-gold to-gold-glow text-white shadow-lg shadow-gold/30"
          >
            <Icon name="upload" size={26} />
          </span>
          <div>
            <p className="text-lg font-semibold tracking-tight text-navy md:text-xl">Drop your workbook here</p>
            <p className="mt-1 text-[15px] text-muted">or choose one from your computer</p>
          </div>
          {/* Hidden but focusable; the label below is its button. */}
          <input
            id={id}
            type="file"
            accept={`.xlsx,${XLSX_MIME_TYPE}`}
            aria-describedby={[ids.hint, error && ids.error].filter(Boolean).join(" ")}
            aria-invalid={error ? true : undefined}
            onChange={(event) => {
              const files = Array.from(event.target.files ?? []);
              // Clear it so the same file can be picked again after it is fixed.
              event.target.value = "";
              onFiles(files);
            }}
            className="peer sr-only"
          />
          <label
            htmlFor={id}
            className={buttonClasses(
              "navy",
              "md",
              "cursor-pointer rounded-full! shadow-sm peer-focus-visible:outline-3 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-gold",
            )}
          >
            Choose a workbook
          </label>
          <p id={ids.hint} className="text-sm text-subtle">
            .xlsx only, up to 2 MB
          </p>
        </div>
      </div>
      <p
        id={ids.error}
        role="status"
        aria-live="polite"
        className="whitespace-pre-line text-[15px] font-medium text-red-700 empty:hidden"
      >
        {error ?? ""}
      </p>
    </div>
  );
}
