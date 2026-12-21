"use client";

import { type Ref, useId } from "react";
import { buttonClasses } from "@/components/ui/button";
import { Icon } from "@/components/ui/icon";
import { cn } from "@/lib/cn";
import { DISCOVERY_TEXT, type FindContactsBar as Bar } from "../../discovery";

/**
 * Find contacts (TR-66): the button with the count of ticked businesses, Clear ticks, Stop while a
 * run is going, and the run's cost once it has finished. Render only: every value comes from
 * `findContactsBar()`.
 *
 * The button is `aria-disabled`, not `disabled`, so it keeps focus when the confirm box closes
 * and gives it back; its reason (nothing ticked, the cap, a run going) is visible text linked
 * with `aria-describedby`.
 */
export function FindContactsBar({
  bar,
  buttonRef,
  onFind,
  onClear,
  onStop,
}: {
  bar: Bar;
  /** The Find contacts button, for focus to come back to after the confirm box. */
  buttonRef: Ref<HTMLButtonElement>;
  onFind: () => void;
  onClear: () => void;
  onStop: () => void;
}) {
  const reasonId = useId();
  return (
    <div className="flex flex-col gap-3 rounded-2xl border border-sand bg-linear-to-br from-white to-panel p-3 shadow-soft sm:p-4">
      <div className="flex flex-wrap items-center gap-2">
        <button
          ref={buttonRef}
          type="button"
          onClick={() => {
            if (!bar.disabled) onFind();
          }}
          aria-disabled={bar.disabled || undefined}
          aria-describedby={bar.reason ? reasonId : undefined}
          className={buttonClasses(
            "navy",
            "sm",
            cn("cursor-pointer px-4 shadow-sm", bar.disabled ? "cursor-not-allowed opacity-60" : "hover:shadow-md"),
          )}
        >
          <Icon name="search" size={16} className="shrink-0" />
          {bar.label}
        </button>
        {bar.count > 0 && !bar.running && (
          <button type="button" onClick={onClear} className={buttonClasses("subtle", "sm", "cursor-pointer px-4")}>
            <Icon name="close" size={14} className="shrink-0" />
            {DISCOVERY_TEXT.clearTicks}
          </button>
        )}
        {bar.running && (
          <button type="button" onClick={onStop} className={buttonClasses("dangerOutline", "sm", "cursor-pointer px-4")}>
            <span aria-hidden="true" className="block size-2.5 shrink-0 rounded-[3px] bg-current" />
            {DISCOVERY_TEXT.stop}
          </button>
        )}
        {bar.summary && (
          <p className="inline-flex items-center gap-1.5 rounded-full border border-sage-border bg-sage px-3 py-1 text-[15px] font-semibold text-green sm:ml-auto">
            <Icon name="check" size={14} strokeWidth={2.75} className="shrink-0" />
            {bar.summary}
          </p>
        )}
      </div>
      {(bar.reason || bar.leaveWarning) && (
        <div className="flex flex-col gap-1.5">
          {bar.reason && (
            <p id={reasonId} className="flex items-start gap-2 text-[15px] text-slate">
              {bar.running ? (
                <span aria-hidden="true" className="relative mt-1.5 flex size-2.5 shrink-0">
                  <span className="absolute inline-flex size-2.5 rounded-full bg-navy/40 motion-safe:animate-ping" />
                  <span className="relative inline-flex size-2.5 rounded-full bg-navy" />
                </span>
              ) : (
                <Icon name="info" size={18} className="mt-px shrink-0 text-muted" />
              )}
              <span className="min-w-0">{bar.reason}</span>
            </p>
          )}
          {bar.leaveWarning && (
            <p className="flex items-start gap-2 text-[15px] text-peach-text">
              <Icon name="alert" size={18} className="mt-px shrink-0" />
              <span className="min-w-0">{bar.leaveWarning}</span>
            </p>
          )}
        </div>
      )}
    </div>
  );
}
