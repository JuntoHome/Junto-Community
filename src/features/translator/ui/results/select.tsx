"use client";

import { type KeyboardEvent, type ReactNode, useEffect, useId, useMemo, useRef, useState } from "react";
import { Icon, type IconName } from "@/components/ui/icon";
import { cn } from "@/lib/cn";

// Plain language, no em-dashes.
const TEXT = {
  search: (label: string) => `Search ${label.toLowerCase()}`,
  none: (query: string) => `Nothing matches "${query}". Try fewer letters.`,
} as const;

export type SelectOption = {
  value: string;
  label: string;
  /** What the button shows when this is chosen, if not `label` (e.g. "Contact: A to Z" for "A to Z" under Contact). */
  chosenLabel?: string;
  /** Options with the same group are shown together under its name, in the order given. */
  group?: string;
  icon?: IconName;
  /** Drawn in place of `icon`, e.g. a small score meter. Decorative. */
  leading?: ReactNode;
};

/**
 * A dropdown in place of a native `<select>`: a button that shows the choice, and a list under it with
 * icons, groups and a tick on the chosen option. With `searchable` the list has a search box first.
 *
 * Keyboard: Arrow keys, Enter or Space open it; in it, Arrow keys and Home/End move, Enter (or Space
 * without a search box) chooses, typing a letter jumps to the next option starting with it, Esc closes
 * and gives focus back to the button, Tab closes and moves on. A click outside closes it too.
 */
export function Select({
  label,
  hideLabel,
  icon,
  value,
  options,
  onChange,
  searchable,
  highlight,
  className,
  triggerClassName,
}: {
  label: string;
  /** The label is for screen readers only. */
  hideLabel?: boolean;
  icon?: IconName;
  value: string;
  options: readonly SelectOption[];
  onChange: (value: string) => void;
  searchable?: boolean;
  /** Mark the button as holding a choice, e.g. a filter that is on. */
  highlight?: boolean;
  className?: string;
  triggerClassName?: string;
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const rootRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const id = useId();
  const [labelId, valueId, listId] = [`${id}-label`, `${id}-value`, `${id}-list`];
  const optionId = (index: number) => `${id}-option-${index}`;

  const chosen = options.find((option) => option.value === value);
  const shown = useMemo(() => {
    const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
    return words.length === 0 ? options : options.filter((option) => words.every((word) => `${option.group ?? ""} ${option.label}`.toLowerCase().includes(word)));
  }, [options, query]);

  // Close on a press outside.
  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: PointerEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener("pointerdown", onPointerDown);
    return () => document.removeEventListener("pointerdown", onPointerDown);
  }, [open]);

  // Focus the search box or the list once it is shown.
  useEffect(() => {
    if (open) (searchable ? searchRef.current : listRef.current)?.focus();
  }, [open, searchable]);

  // Keep the active option in view.
  useEffect(() => {
    if (open) document.getElementById(`${id}-option-${active}`)?.scrollIntoView({ block: "nearest" });
  }, [open, active, id]);

  function show() {
    setQuery("");
    setActive(Math.max(0, options.indexOf(chosen ?? options[0])));
    setOpen(true);
  }

  function close(refocus: boolean) {
    setOpen(false);
    if (refocus) buttonRef.current?.focus();
  }

  function choose(option: SelectOption | undefined) {
    if (!option) return;
    if (option.value !== value) onChange(option.value);
    close(true);
  }

  function onListKeyDown(event: KeyboardEvent) {
    const last = shown.length - 1;
    const move = (to: number) => {
      event.preventDefault();
      setActive(Math.min(Math.max(to, 0), Math.max(last, 0)));
    };
    switch (event.key) {
      case "ArrowDown":
        return move(active + 1);
      case "ArrowUp":
        return move(active - 1);
      case "PageDown":
        return move(active + 8);
      case "PageUp":
        return move(active - 8);
      case "Home":
      case "End":
        // In the search box these move the caret.
        if (searchable) return;
        return move(event.key === "Home" ? 0 : last);
      case "Enter":
        event.preventDefault();
        return choose(shown[active]);
      case " ":
        if (searchable) return;
        event.preventDefault();
        return choose(shown[active]);
      case "Escape":
        event.preventDefault();
        event.stopPropagation();
        return close(true);
      case "Tab":
        return close(false);
      default:
        // Type a letter to jump to the next option that starts with it.
        if (!searchable && event.key.length === 1 && !event.ctrlKey && !event.metaKey && !event.altKey) {
          const letter = event.key.toLowerCase();
          const order = [...shown.slice(active + 1), ...shown.slice(0, active + 1)];
          const next = order.find((option) => option.label.toLowerCase().startsWith(letter));
          if (next) move(shown.indexOf(next));
        }
    }
  }

  // The options in their groups, each with its place in `shown`.
  const groups: { name: string | undefined; items: { option: SelectOption; index: number }[] }[] = [];
  shown.forEach((option, index) => {
    const current = groups.at(-1);
    if (current && current.name === option.group) current.items.push({ option, index });
    else groups.push({ name: option.group, items: [{ option, index }] });
  });

  const activeId = open && shown.length > 0 ? optionId(active) : undefined;

  return (
    <div
      ref={rootRef}
      className={cn("relative flex min-w-0 flex-col gap-1", className)}
      onBlur={(event) => {
        if (event.relatedTarget && !rootRef.current?.contains(event.relatedTarget)) setOpen(false);
      }}
    >
      <span id={labelId} className={hideLabel ? "sr-only" : "text-sm font-semibold text-ink"}>
        {label}
      </span>
      <button
        ref={buttonRef}
        type="button"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={listId}
        aria-labelledby={`${labelId} ${valueId}`}
        onClick={() => (open ? close(false) : show())}
        onKeyDown={(event) => {
          if (!open && (event.key === "ArrowDown" || event.key === "ArrowUp")) {
            event.preventDefault();
            show();
          }
        }}
        className={cn(
          "flex h-11 w-full min-w-0 cursor-pointer items-center gap-2 rounded-lg border px-3 text-left text-[15px] text-ink transition-colors hover:border-navy focus-visible:border-navy focus-visible:ring-3 focus-visible:ring-gold/20 focus-visible:outline-none",
          open || highlight ? "border-navy" : "border-field",
          highlight ? "bg-mist/50 font-semibold" : "bg-white",
          triggerClassName,
        )}
      >
        {icon && <Icon name={icon} size={16} className={cn("shrink-0", highlight ? "text-navy" : "text-muted")} />}
        <span id={valueId} className="min-w-0 flex-1 truncate">
          {chosen ? (chosen.chosenLabel ?? chosen.label) : ""}
        </span>
        <Icon name="chevronDown" size={15} className={cn("shrink-0 text-muted transition-transform motion-reduce:transition-none", open && "rotate-180")} />
      </button>

      {open && (
      <div
        className="absolute top-full left-0 z-40 mt-1.5 flex w-full min-w-64 flex-col overflow-hidden rounded-xl border border-sand bg-white shadow-card max-sm:min-w-0"
      >
        {searchable && (
          <div className="relative border-b border-sand p-2">
            <Icon name="search" size={15} className="pointer-events-none absolute top-1/2 left-5 -translate-y-1/2 text-muted" />
            <input
              ref={searchRef}
              type="text"
              role="combobox"
              autoComplete="off"
              aria-label={TEXT.search(label)}
              aria-expanded={open}
              aria-controls={listId}
              aria-autocomplete="list"
              aria-activedescendant={activeId}
              placeholder={TEXT.search(label)}
              value={query}
              onChange={(event) => {
                setQuery(event.target.value);
                setActive(0);
              }}
              onKeyDown={onListKeyDown}
              className="h-10 w-full rounded-lg border border-field bg-ivory pr-3 pl-9 text-[15px] text-ink placeholder:text-subtle focus:border-navy focus:bg-white focus:ring-3 focus:ring-gold/20 focus:outline-none"
            />
          </div>
        )}
        <div
          ref={listRef}
          id={listId}
          role="listbox"
          tabIndex={searchable ? undefined : -1}
          aria-labelledby={labelId}
          aria-activedescendant={searchable ? undefined : activeId}
          onKeyDown={searchable ? undefined : onListKeyDown}
          className="max-h-72 overflow-y-auto overscroll-contain p-1.5 focus:outline-none"
        >
          {shown.length === 0 && <p className="px-3 py-4 text-center text-sm text-muted">{TEXT.none(query.trim())}</p>}
          {groups.map(({ name, items }, groupIndex) => {
            const rows = items.map(({ option, index }) => (
              <OptionRow
                key={option.value}
                id={optionId(index)}
                option={option}
                selected={option.value === value}
                active={index === active}
                onHover={() => setActive(index)}
                onChoose={() => choose(option)}
              />
            ));
            if (name === undefined) return <div key={`none-${groupIndex}`}>{rows}</div>;
            const headingId = `${id}-group-${groupIndex}`;
            return (
              <div key={`${name}-${groupIndex}`} role="group" aria-labelledby={headingId} className={cn(groupIndex > 0 && "mt-1 border-t border-sand pt-1")}>
                <div id={headingId} role="presentation" className="px-3 pt-2 pb-1 text-xs font-semibold tracking-wider text-muted uppercase">
                  {name}
                </div>
                {rows}
              </div>
            );
          })}
        </div>
      </div>
      )}
    </div>
  );
}

function OptionRow({
  id,
  option,
  selected,
  active,
  onHover,
  onChoose,
}: {
  id: string;
  option: SelectOption;
  selected: boolean;
  active: boolean;
  onHover: () => void;
  onChoose: () => void;
}) {
  return (
    <div
      id={id}
      role="option"
      aria-selected={selected}
      onPointerMove={onHover}
      // Keep focus in the search box or the list while clicking.
      onMouseDown={(event) => event.preventDefault()}
      onClick={onChoose}
      className={cn(
        "flex min-h-10 cursor-pointer items-center gap-2.5 rounded-lg px-3 text-[15px] text-ink max-md:min-h-11",
        active && "bg-mist",
        selected && "font-semibold text-navy",
      )}
    >
      {(option.leading || option.icon) && (
        <span aria-hidden="true" className={cn("flex w-4 shrink-0 justify-center", selected ? "text-navy" : "text-muted")}>
          {option.leading ?? (option.icon && <Icon name={option.icon} size={16} />)}
        </span>
      )}
      <span className="min-w-0 flex-1 truncate">{option.label}</span>
      {selected && <Icon name="check" size={16} className="shrink-0 text-navy" />}
    </div>
  );
}
