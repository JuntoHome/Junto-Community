"use client";

import { type Ref, useId } from "react";
import { buttonClasses } from "@/components/ui/button";
import { Icon } from "@/components/ui/icon";
import { cn } from "@/lib/cn";
import { DISCOVERY_TEXT, type FindContactsBar as Bar } from "../../discovery";

/**
 * Find contacts (TR-66): the button with the count of ticked businesses, Clear ticks, and Stop
 * while a run is going. (The run's cost chip was removed on 2026-12-22; each result card still
 * shows its cost.) Render only: every value comes from
 * `findContactsBar()`.
 *
 * The button is `aria-disabled`, not `disabled`, so it keeps focus when the confirm box closes
 * and gives it back; its reason is linked with `aria-describedby`: visible text when nothing is
 * ticked or at the cap, screen reader text while a run is going. (The lines "Finding contacts..."
 * and "Contacts found here are lost..." were removed from the screen on 2026-12-23; the browser
 * still asks before leaving, `useDiscovery()`.)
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
    <div className="flex flex-wrap items-center gap-x-4 gap-y-2 rounded-2xl border border-sand bg-white p-3 shadow-soft">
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
            "outline",
            "sm",
            cn("px-4", bar.disabled ? "cursor-not-allowed opacity-60 hover:bg-white" : "cursor-pointer"),
          )}
        >
          {bar.running ? (
            <span aria-hidden="true" className="block size-4 shrink-0 rounded-full border-2 border-current border-t-transparent motion-safe:animate-spin" />
          ) : (
            <Icon name="search" size={16} className="shrink-0" />
          )}
          {bar.running ? DISCOVERY_TEXT.finding : bar.label}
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
      </div>
      {bar.reason &&
        (bar.running ? (
          // Each row shows its own progress, so a run only says this to screen readers.
          <p id={reasonId} className="sr-only">
            {bar.reason}
          </p>
        ) : (
          <p id={reasonId} className="flex items-start gap-2 text-[15px] text-slate">
            <Icon name="info" size={18} className="mt-px shrink-0 text-muted" />
            <span className="min-w-0">{bar.reason}</span>
          </p>
        ))}
    </div>
  );
}
