"use client";

import { type FocusEvent, type KeyboardEvent, useEffect, useId, useRef, useState } from "react";
import { Icon } from "@/components/ui/icon";
import { cn } from "@/lib/cn";
import { matchKey } from "../normalize/match-key";

const TEXT = {
  filter: "Type to filter",
  search: "Search...",
  clear: "Clear",
  done: "Done",
  selected: (count: number) => `${count.toLocaleString("en-US")} selected`,
  more: (count: number) => `+${count.toLocaleString("en-US")} more`,
  remove: (label: string) => `Remove ${label}`,
  noMatch: (query: string) => `No values match "${query}".`,
  noValues: "This file has no values for this field.",
} as const;

/** How many chosen values the closed field names before "+N more". */
const NAMED_IN_FIELD = 2;

export type ValuePickerOption = { key: string; label: string; count: number };

/**
 * A multi-select dropdown for the values found in a field. Closed, it looks like a select box:
 * the chosen values ("Phoenix, Tempe +1 more") or `emptyText` ("Any city"), with the chosen
 * values as removable chips under it. Open, a panel drops down with a filter box, the values as
 * checkboxes with their counts ("Phoenix (100)"), how many are selected, Clear and Done.
 * Selection is by option key, kept in option order. Filtering only hides options: selected ones
 * stay selected while hidden.
 *
 * Keyboard: Enter or Space on the field opens it and puts focus in the filter box; the arrow keys
 * move between the filter box and the values; Space ticks a value; Escape or Done closes it and
 * returns focus to the field. Clicking outside or tabbing away closes it too. The values stay in a
 * fieldset with the legend, so screen readers hear which field they belong to.
 *
 * `id` goes on the field (the button), so an error summary link can focus the picker.
 */
export function ValuePicker({
  id,
  legend,
  options,
  selected,
  onChange,
  error,
  emptyText = "Choose values",
}: {
  id: string;
  legend: string;
  options: readonly ValuePickerOption[];
  selected: readonly string[];
  onChange: (keys: string[]) => void;
  error?: string;
  /** What the closed field says when nothing is chosen, such as "Any city". */
  emptyText?: string;
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const uid = useId();
  const ids = { panel: `${uid}-panel`, search: `${uid}-search`, count: `${uid}-count`, error: `${uid}-error` };
  const rootRef = useRef<HTMLFieldSetElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLUListElement>(null);

  const picked = new Set(selected);
  const chosen = options.filter((option) => picked.has(option.key));
  const filter = matchKey(query);
  const shown = filter ? options.filter((option) => matchKey(option.label).includes(filter)) : options;
  const describedBy = [ids.count, error && ids.error].filter(Boolean).join(" ");
  const named = chosen.slice(0, NAMED_IN_FIELD).map((option) => option.label).join(", ");
  const fieldText = chosen.length === 0 ? emptyText : chosen.length > NAMED_IN_FIELD ? `${named} ${TEXT.more(chosen.length - NAMED_IN_FIELD)}` : named;

  // Opening puts focus in the filter box.
  useEffect(() => {
    if (open) searchRef.current?.focus();
  }, [open]);

  // A click or tap outside closes it.
  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: PointerEvent) => {
      if (rootRef.current?.contains(event.target as Node)) return;
      setOpen(false);
      setQuery("");
    };
    document.addEventListener("pointerdown", onPointerDown);
    return () => document.removeEventListener("pointerdown", onPointerDown);
  }, [open]);

  function close(returnFocus: boolean) {
    setOpen(false);
    setQuery("");
    if (returnFocus) triggerRef.current?.focus();
  }

  function toggle(key: string, checked: boolean) {
    // Kept in option order, so the result doesn't depend on the order of clicks.
    onChange(options.filter((option) => (option.key === key ? checked : picked.has(option.key))).map((o) => o.key));
  }

  /**
   * Tabbing away from the whole picker closes it: focus moved to an element outside. A blur with
   * no next element is left alone. Safari doesn't focus a checkbox when it is clicked, and a click
   * on the panel's own text focuses nothing, so both blur the filter box with no next element;
   * closing then would shut the panel under the user's click. A real click outside is handled by
   * the pointerdown listener instead.
   */
  function onBlur(event: FocusEvent<HTMLFieldSetElement>) {
    const next = event.relatedTarget as Node | null;
    if (open && next !== null && !event.currentTarget.contains(next)) close(false);
  }

  /** Escape closes; the arrow keys move between the filter box and the checkboxes. */
  function onPanelKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      close(true);
      return;
    }
    if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
    const stops = [searchRef.current, ...Array.from(listRef.current?.querySelectorAll("input") ?? [])].filter(
      (element): element is HTMLInputElement => element !== null,
    );
    const index = stops.indexOf(document.activeElement as HTMLInputElement);
    const next = event.key === "ArrowDown" ? Math.min(index + 1, stops.length - 1) : Math.max(index - 1, 0);
    event.preventDefault();
    stops[next]?.focus();
  }

  return (
    <fieldset ref={rootRef} onBlur={onBlur} aria-describedby={error ? ids.error : undefined} className="flex min-w-0 flex-col gap-2.5">
      <legend className="mb-2 text-base font-semibold text-ink">{legend}</legend>
      {options.length === 0 ? (
        <p className="text-[15px] text-muted">{TEXT.noValues}</p>
      ) : (
        <>
          <div className="relative">
            <button
              id={id}
              ref={triggerRef}
              type="button"
              aria-expanded={open}
              aria-controls={ids.panel}
              aria-describedby={describedBy}
              onClick={() => (open ? close(false) : setOpen(true))}
              className={cn(
                "flex h-12 w-full cursor-pointer items-center justify-between gap-3 rounded-xl border bg-white px-4 text-left text-base transition-colors hover:border-slate focus-visible:border-navy",
                error ? "border-red-700" : open ? "border-navy ring-2 ring-gold/40" : "border-field",
              )}
            >
              <span className={cn("min-w-0 truncate", chosen.length === 0 ? "text-subtle" : "text-ink")}>{fieldText}</span>
              <Icon
                name="chevronDown"
                size={18}
                className={cn("shrink-0 text-slate transition-transform motion-reduce:transition-none", open && "rotate-180")}
              />
            </button>
            {open && (
              <div
                id={ids.panel}
                onKeyDown={onPanelKeyDown}
                className="absolute inset-x-0 top-full z-30 mt-2 flex flex-col rounded-2xl border border-sand bg-white p-2 shadow-card motion-safe:animate-rise"
              >
                <label htmlFor={ids.search} className="sr-only">
                  {TEXT.filter}
                </label>
                <div className="flex items-center gap-2 rounded-xl border border-field px-3 focus-within:border-navy focus-within:ring-2 focus-within:ring-gold/50">
                  <Icon name="filter" size={16} className="shrink-0 text-subtle" />
                  <input
                    id={ids.search}
                    ref={searchRef}
                    type="text"
                    autoComplete="off"
                    spellCheck={false}
                    placeholder={TEXT.search}
                    value={query}
                    onChange={(event) => setQuery(event.target.value)}
                    // Enter in a text box would submit the whole form; here it should only filter.
                    onKeyDown={(event) => {
                      if (event.key === "Enter") event.preventDefault();
                    }}
                    className="h-11 min-w-0 flex-1 bg-transparent text-base text-ink placeholder:text-subtle focus:outline-none"
                  />
                </div>
                {shown.length === 0 ? (
                  <p className="px-3 py-4 text-[15px] text-muted">{TEXT.noMatch(query.trim())}</p>
                ) : (
                  <ul ref={listRef} className="mt-1.5 max-h-64 overflow-y-auto overscroll-contain">
                    {shown.map((option) => {
                      const isPicked = picked.has(option.key);
                      return (
                        <li key={option.key}>
                          <label
                            className={cn(
                              "flex min-h-11 cursor-pointer items-center gap-3 rounded-lg px-3 py-2 text-base text-ink hover:bg-ivory has-focus-visible:bg-ivory",
                              isPicked && "bg-mist/60",
                            )}
                          >
                            <input
                              type="checkbox"
                              checked={isPicked}
                              onChange={(event) => {
                                toggle(option.key, event.target.checked);
                                // Safari doesn't focus a clicked checkbox; focus it, so Escape and the arrow keys keep working.
                                event.target.focus({ preventScroll: true });
                              }}
                              className="size-5 shrink-0 cursor-pointer accent-navy"
                            />
                            <span className="min-w-0 flex-1 wrap-anywhere">
                              {option.label}
                              <span className="sr-only"> ({option.count.toLocaleString("en-US")})</span>
                            </span>
                            <span aria-hidden="true" className="shrink-0 text-sm text-subtle tabular-nums">
                              {option.count.toLocaleString("en-US")}
                            </span>
                          </label>
                        </li>
                      );
                    })}
                  </ul>
                )}
                <div className="mt-1.5 flex items-center justify-between gap-3 border-t border-sand px-1 pt-2">
                  <p className="text-sm text-slate">{TEXT.selected(picked.size)}</p>
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      onClick={() => onChange([])}
                      disabled={picked.size === 0}
                      className="min-h-10 cursor-pointer rounded-full px-3 text-[15px] font-semibold text-navy hover:bg-ivory disabled:cursor-not-allowed disabled:text-subtle disabled:hover:bg-transparent"
                    >
                      {TEXT.clear}
                      <span className="sr-only"> {legend}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => close(true)}
                      className="min-h-10 cursor-pointer rounded-full bg-navy px-4 text-[15px] font-semibold text-white hover:bg-navy-deep"
                    >
                      {TEXT.done}
                    </button>
                  </div>
                </div>
              </div>
            )}
          </div>
          <p id={ids.count} aria-live="polite" className="sr-only">
            {TEXT.selected(picked.size)}
          </p>
          {chosen.length > 0 && (
            <ul className="flex flex-wrap gap-1.5">
              {chosen.map((option) => (
                <li key={option.key}>
                  {/* A soft pill with no border: the label, then a round × that darkens on hover. */}
                  <button
                    type="button"
                    onClick={() => toggle(option.key, false)}
                    aria-label={TEXT.remove(option.label)}
                    className="group inline-flex min-h-8 max-w-full cursor-pointer items-center gap-1 rounded-full bg-mist py-1 pr-1 pl-3 text-sm font-medium text-navy transition-colors hover:bg-fog"
                  >
                    <span className="min-w-0 wrap-anywhere">{option.label}</span>
                    <span
                      aria-hidden="true"
                      className="flex size-6 shrink-0 items-center justify-center rounded-full text-slate transition-colors group-hover:bg-white group-hover:text-navy"
                    >
                      <Icon name="close" size={12} strokeWidth={2.5} />
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </>
      )}
      {error && (
        <p id={ids.error} className="text-[15px] font-medium text-red-700">
          {error}
        </p>
      )}
    </fieldset>
  );
}
