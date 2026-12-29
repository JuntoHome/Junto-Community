"use client";

import { useId, useState } from "react";
import { buttonClasses } from "@/components/ui/button";
import { Icon } from "@/components/ui/icon";
import { cn } from "@/lib/cn";
import type { ExcelState } from "../use-excel-download";
import { FilterPanel, fieldClasses, Tick } from "./filter-panel";
import { Menu } from "./menu";
import { type SelectOption, Select } from "./select";
import {
  COLUMN_KEYS,
  COLUMNS,
  describeFilters,
  SORT_KEYS,
  SORT_WORDS,
  type SortDirection,
  type SortKey,
  type TableView,
  type TableViewAction,
  visibleColumns,
} from "./table-view";

// Every string the toolbar shows. Plain language, no em-dashes.
const TEXT = {
  search: "Search your shortlist",
  searchHint: "Search company, contact, email, phone or location",
  clearSearch: "Clear search",
  filters: "Filters",
  sortBy: "Sort by",
  columns: "Columns",
  alwaysShown: "Always shown",
  moveLeft: (label: string) => `Move ${label} left`,
  moveRight: (label: string) => `Move ${label} right`,
  resizeHint: "Drag the line beside a heading to resize its column.",
  reset: "Reset table",
  export: "Export",
  preparing: "Preparing...",
  exportAll: "All businesses",
  exportFiltered: "Filtered businesses",
  exportSelected: "Selected businesses",
  exportHint: "Excel (.xlsx), with contacts, sources and verification.",
} as const;

export type ExportPart = "all" | "filtered" | "selected";

/**
 * Over the table: the search box, Filters (one column each, opened under it), Sort by, Columns (show,
 * hide and move them, and Reset table) and Export (all, the filtered or the selected businesses).
 * Columns isn't shown on a phone, where the shortlist is cards. Render only: every rule is in
 * `table-view.ts`.
 */
export function ResultsToolbar({
  view,
  dispatch,
  locations,
  searchOn,
  cards,
  counts,
  excel,
  onExport,
}: {
  view: TableView;
  dispatch: (action: TableViewAction) => void;
  locations: readonly string[];
  searchOn: boolean;
  /** The shortlist is shown as cards, so there are no columns. */
  cards: boolean;
  /** How many businesses each export has. */
  counts: Record<ExportPart, number>;
  excel: ExcelState;
  onExport: (part: ExportPart) => void;
}) {
  const [filtersOpen, setFiltersOpen] = useState(false);
  const searchId = useId();
  const panelId = useId();
  const { filters, sort } = view;
  // The search box shows its own text, so it isn't in the button's count.
  const active = describeFilters({ ...filters, search: "" }).length;

  return (
    <div className="flex flex-col gap-3">
      <div className="group/toolbar flex flex-wrap items-center gap-2">
        <div className="relative min-w-0 flex-1 basis-64 max-sm:basis-full">
          <label htmlFor={searchId} className="sr-only">
            {TEXT.search}
          </label>
          <Icon name="search" size={17} className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-muted" />
          <input
            id={searchId}
            type="text"
            role="searchbox"
            autoComplete="off"
            placeholder={TEXT.searchHint}
            value={filters.search}
            onChange={(event) => dispatch({ type: "filter", change: { search: event.target.value } })}
            onKeyDown={(event) => {
              if (event.key === "Escape" && filters.search !== "") dispatch({ type: "filter", change: { search: "" } });
            }}
            className={cn(fieldClasses, "pr-11! pl-10! md:h-10!")}
          />
          {filters.search !== "" && (
            <button
              type="button"
              onClick={() => {
                dispatch({ type: "filter", change: { search: "" } });
                document.getElementById(searchId)?.focus();
              }}
              className="absolute top-1/2 right-0 inline-flex size-10 -translate-y-1/2 cursor-pointer items-center justify-center rounded-lg text-muted hover:text-ink"
            >
              <Icon name="close" size={15} />
              <span className="sr-only">{TEXT.clearSearch}</span>
            </button>
          )}
        </div>

        <button
          type="button"
          onClick={() => setFiltersOpen(!filtersOpen)}
          aria-expanded={filtersOpen}
          aria-controls={panelId}
          className={buttonClasses("subtle", "xs", cn("cursor-pointer px-3! max-sm:flex-1", (filtersOpen || active > 0) && "border-navy!"))}
        >
          <Icon name="filter" size={16} className="shrink-0" />
          {TEXT.filters}
          {active > 0 && <span className="rounded-full bg-navy px-1.5 text-[13px] text-white tabular-nums">{active}</span>}
        </button>

        <Select
          label={TEXT.sortBy}
          hideLabel
          icon="sort"
          value={`${sort.key}:${sort.direction}`}
          onChange={(value) => {
            const [key, direction] = value.split(":") as [SortKey, SortDirection];
            dispatch({ type: "sort", sort: { key, direction } });
          }}
          options={sortOptions(searchOn)}
          className="max-sm:order-last max-sm:basis-full sm:w-60"
          triggerClassName="font-semibold md:h-10"
        />

        {!cards && (
          <Menu label={TEXT.columns} icon="columns">
            <ColumnChoices view={view} searchOn={searchOn} dispatch={dispatch} />
          </Menu>
        )}
        <Menu label={excel === "preparing" ? TEXT.preparing : TEXT.export} icon="download" disabled={excel === "preparing"}>
          {(
            [
              ["all", TEXT.exportAll],
              ["filtered", TEXT.exportFiltered],
              ["selected", TEXT.exportSelected],
            ] as const
          ).map(([part, label]) => (
            <button
              key={part}
              type="button"
              disabled={counts[part] === 0}
              data-closes-menu
              onClick={() => onExport(part)}
              className="flex min-h-11 w-full cursor-pointer items-center justify-between gap-3 rounded-lg px-3 text-left text-[15px] font-semibold text-ink transition-colors enabled:hover:bg-mist disabled:cursor-default disabled:text-subtle"
            >
              {label}
              <span className="text-sm font-normal text-muted tabular-nums">{counts[part]}</span>
            </button>
          ))}
          <p className="mt-1 border-t border-sand px-3 pt-2 pb-1 text-sm text-muted">{TEXT.exportHint}</p>
        </Menu>
      </div>

      <div id={panelId} hidden={!filtersOpen}>
        <FilterPanel filters={filters} locations={locations} searchOn={searchOn} dispatch={dispatch} />
      </div>
    </div>
  );
}

/**
 * Each sort under its column ("Contact", then "A to Z" and "Z to A"), with an arrow for its direction.
 * The button shows the whole words, "Contact: A to Z".
 */
function sortOptions(searchOn: boolean): SelectOption[] {
  return SORT_KEYS.filter((key) => searchOn || key !== "status").flatMap((key) =>
    (Object.entries(SORT_WORDS[key]) as [SortDirection, string][]).map(([direction, words]) => {
      const [group, rest = words] = words.split(": ");
      return {
        value: `${key}:${direction}`,
        label: rest.charAt(0).toUpperCase() + rest.slice(1),
        chosenLabel: words,
        group,
        icon: direction === "asc" ? "arrowUp" : "arrowDown",
      };
    }),
  );
}

/** The columns in the order they are shown, then the hidden ones: a tick box, and arrows to move a shown one. */
function ColumnChoices({ view, searchOn, dispatch }: { view: TableView; searchOn: boolean; dispatch: (action: TableViewAction) => void }) {
  const shown = visibleColumns(view.columns, searchOn);
  const hidden = COLUMN_KEYS.filter((key) => !shown.includes(key) && (searchOn || key !== "status"));
  // Rank, Company and Actions keep their places; the rest can be moved among themselves.
  const movable = shown.filter((key) => !COLUMNS[key].fixed && key !== "rank");
  return (
    <>
      <ul className="max-h-[min(24rem,60vh)] overflow-y-auto">
        {[...shown, ...hidden].map((key) => {
          const { label, fixed } = COLUMNS[key];
          const place = movable.indexOf(key);
          return (
            <li key={key} className="flex items-center justify-between gap-1 rounded-lg pl-2 hover:bg-ivory">
              <Tick label={label} checked={shown.includes(key)} disabled={fixed} onChange={() => dispatch({ type: "toggle-column", key })} />
              {fixed && <span className="pr-2 text-[13px] text-muted">{TEXT.alwaysShown}</span>}
              {place >= 0 && (
                <span className="flex">
                  {([-1, 1] as const).map((by) => (
                    <button
                      key={by}
                      type="button"
                      aria-disabled={(by === -1 ? place === 0 : place === movable.length - 1) || undefined}
                      onClick={() => dispatch({ type: "move-column", key, by, searchOn })}
                      className="inline-flex size-9 cursor-pointer items-center justify-center rounded-md text-slate hover:bg-mist hover:text-ink aria-disabled:cursor-default aria-disabled:opacity-30"
                    >
                      <Icon name={by === -1 ? "arrowUp" : "arrowDown"} size={15} />
                      <span className="sr-only">{by === -1 ? TEXT.moveLeft(label) : TEXT.moveRight(label)}</span>
                    </button>
                  ))}
                </span>
              )}
            </li>
          );
        })}
      </ul>
      <div className="mt-1 border-t border-sand px-2 pt-2 pb-1">
        <p className="text-sm text-muted">{TEXT.resizeHint}</p>
        <button type="button" onClick={() => dispatch({ type: "reset-table" })} className={buttonClasses("subtle", "xs", "mt-2 w-full cursor-pointer")}>
          <Icon name="refresh" size={15} className="shrink-0" />
          {TEXT.reset}
        </button>
      </div>
    </>
  );
}
