/**
 * How the user looks at the shortlist: search, filters, sorting, page, columns and the selected
 * rows. A view only: it never changes the ranking, a score or the order of the Excel file, and the
 * same rows with the same view always give the same list.
 *
 * It lives in the wizard's React state, so it survives going to Export and back, and Start over
 * and a new file clear it. Never stored (CLAUDE.md, hard rule 2).
 *
 * Pure and deterministic: no React, no I/O.
 */
import { SEARCH_STATE_WORDS, SEARCH_STATES, type SearchState } from "../../discovery";
import { matchKey } from "../../normalize/match-key";
import { clampPage, DEFAULT_PAGE_SIZE, type PageSize, pageRange } from "../paging";
import type { ContactGroup, TableRow } from "./table-rows";

// ---------------------------------------------------------------------------------------------
// Filters
// ---------------------------------------------------------------------------------------------

export type TableFilters = {
  /** Every column at once: company, contact, title, location, emails, phones, website, record ID. */
  search: string;
  company: string;
  contact: string;
  /** Emails and phone numbers. */
  contactInfo: string;
  /** One of the shortlist's own locations (`TableRow.location`), or null for all. */
  location: string | null;
  /** Lowest score shown, or null. */
  minScore: number | null;
  /** Any of these. Empty: all. */
  groups: readonly ContactGroup[];
  /** Any of these. Empty: all. */
  states: readonly SearchState[];
  sameCompany: boolean;
  latestRun: boolean;
};

export const NO_FILTERS: TableFilters = Object.freeze({
  search: "",
  company: "",
  contact: "",
  contactInfo: "",
  location: null,
  minScore: null,
  groups: [],
  states: [],
  sameCompany: false,
  latestRun: false,
});

export const MIN_SCORES = [90, 75, 50, 25] as const;

export const CONTACT_GROUP_WORDS: Readonly<Record<ContactGroup, string>> = Object.freeze({
  verified: "Verified email",
  unverified: "Unverified lead",
  general: "General inbox",
  none: "No contact info",
});

const digits = (text: string) => text.replace(/\D/g, "");

/** Every word of `query` is somewhere in `text`, or `query` is a phone number that `phones` holds. */
function matches(query: string, text: string, phones = ""): boolean {
  const words = matchKey(query).split(" ").filter(Boolean);
  if (words.every((word) => text.includes(word))) return true;
  // "+1 602 555 0142" finds "(602) 555-0142" too.
  const number = digits(query).replace(/^1(?=\d{10}$)/, "");
  return /^[\d\s().+-]+$/.test(query) && number.length >= 3 && phones.includes(number);
}

function passes(row: TableRow, filters: TableFilters): boolean {
  const { search, company, contact, contactInfo, location, minScore, groups, states } = filters;
  return (
    matches(search, row.searchText, row.phoneDigits) &&
    matches(company, matchKey(row.company ?? "")) &&
    matches(contact, matchKey(`${row.contact ?? ""} ${row.title ?? ""}`)) &&
    matches(contactInfo, row.methods.map((method) => matchKey(method.value)).join("\n"), row.phoneDigits) &&
    (location === null || row.location === location) &&
    (minScore === null || row.score >= minScore) &&
    (groups.length === 0 || groups.some((group) => row.groups.has(group))) &&
    (states.length === 0 || states.includes(row.state)) &&
    (!filters.sameCompany || row.sameCompanyAsRank !== null) &&
    (!filters.latestRun || row.inLatestRun)
  );
}

/** Each filter in use, in words: the count on the Filters button, and the note in a filtered Excel file. */
export function describeFilters(filters: TableFilters): string[] {
  const text = (label: string, value: string) => (value.trim() === "" ? [] : [`${label} contains "${value.trim()}"`]);
  return [
    ...text("Any column", filters.search),
    ...text("Company", filters.company),
    ...text("Contact or title", filters.contact),
    ...text("Email or phone", filters.contactInfo),
    ...(filters.location === null ? [] : [`Location is ${filters.location}`]),
    ...(filters.minScore === null ? [] : [`Score is ${filters.minScore} or more`]),
    ...(filters.groups.length === 0 ? [] : [`Contacts: ${filters.groups.map((group) => CONTACT_GROUP_WORDS[group]).join(" or ")}`]),
    ...(filters.states.length === 0 ? [] : [`Search: ${filters.states.map((state) => SEARCH_STATE_WORDS[state]).join(" or ")}`]),
    ...(filters.sameCompany ? ["Same company name as another row"] : []),
    ...(filters.latestRun ? ["In the latest contact search"] : []),
  ];
}

/** The shortlist's locations, A to Z, for the Location filter. */
export function locationsOf(rows: readonly TableRow[]): string[] {
  return [...new Set(rows.flatMap((row) => row.location ?? []))].sort((a, b) => compareText(a, b));
}

// ---------------------------------------------------------------------------------------------
// Sorting
// ---------------------------------------------------------------------------------------------

export const SORT_KEYS = ["rank", "company", "contact", "score", "status", "methods"] as const;
export type SortKey = (typeof SORT_KEYS)[number];
export type SortDirection = "asc" | "desc";
export type TableSort = { key: SortKey; direction: SortDirection };

export const DEFAULT_SORT: TableSort = Object.freeze({ key: "rank", direction: "asc" });

/** The first click on a heading: the most useful end first. */
const FIRST_DIRECTION: Record<SortKey, SortDirection> = {
  rank: "asc",
  company: "asc",
  contact: "asc",
  score: "desc",
  status: "asc",
  methods: "desc",
};

/** Every sort, in words, for the Sort by list (the only way to sort the phone cards). */
export const SORT_WORDS: Readonly<Record<SortKey, Record<SortDirection, string>>> = Object.freeze({
  rank: { asc: "Rank: best first", desc: "Rank: last first" },
  company: { asc: "Company: A to Z", desc: "Company: Z to A" },
  contact: { asc: "Contact: A to Z", desc: "Contact: Z to A" },
  score: { desc: "Score: highest first", asc: "Score: lowest first" },
  status: { asc: "Email found: best first", desc: "Email found: least first" },
  methods: { desc: "Contact methods: most first", asc: "Contact methods: fewest first" },
});

/** Code unit order of the match keys: the same in every browser, like `compareRecordIds()`. */
function compareText(a: string, b: string): number {
  const [x, y] = [matchKey(a), matchKey(b)];
  return x < y ? -1 : x > y ? 1 : 0;
}

const STATE_ORDER: Record<SearchState, number> = { completed: 4, partial: 5, failed: 6, searching: 7, pending: 8, "not-started": 9 };

/** How good a business's best email is: verified and personal, verified, from the file, unverified, then how far its search got. */
function emailRank(row: TableRow): number {
  const emails = row.methods.filter((method) => method.kind === "email");
  if (emails.some((method) => method.trust === "verified" && method.person !== null)) return 0;
  if (emails.some((method) => method.trust === "verified")) return 1;
  if (emails.some((method) => method.trust === "file")) return 2;
  if (emails.length > 0) return 3;
  return STATE_ORDER[row.state];
}

/** The value a key sorts by; null (a missing name) always goes last, whichever way the list is sorted. */
function sortValue(row: TableRow, key: SortKey): string | number | null {
  switch (key) {
    case "rank":
    case "score":
    case "company":
    case "contact":
      return row[key];
    case "status":
      return emailRank(row);
    case "methods":
      return row.methods.length;
  }
}

function sortRows(rows: readonly TableRow[], { key, direction }: TableSort): TableRow[] {
  const sign = direction === "asc" ? 1 : -1;
  return [...rows].sort((a, b) => {
    const [x, y] = [sortValue(a, key), sortValue(b, key)];
    if (x === null || y === null) return Number(x === null) - Number(y === null) || a.rank - b.rank;
    const order = typeof x === "string" ? compareText(x, y as string) : x - (y as number);
    return order * sign || a.rank - b.rank;
  });
}

// ---------------------------------------------------------------------------------------------
// Columns
// ---------------------------------------------------------------------------------------------

export const COLUMN_KEYS = [
  "rank",
  "company",
  "contact",
  "status",
  "score",
  "why",
  "email",
  "phone",
  "website",
  "industry",
  "employees",
  "methods",
  "actions",
] as const;
export type ColumnKey = (typeof COLUMN_KEYS)[number];

/** How much room the table has. The widths below fit the page without sideways scrolling in each. */
export type TableRoom = "compact" | "regular" | "wide";

type Column = {
  label: string;
  /** Pixels, per room. */
  width: Record<TableRoom, number>;
  /** Pixels below which it can't be made narrower. */
  min: number;
  /** Always shown, in its fixed place: the company first, the row's buttons last. */
  fixed?: boolean;
  /** Not shown until the user ticks it. */
  optional?: boolean;
  sort?: SortKey;
  /** Takes the room the others leave. */
  grows?: boolean;
};

const same = (width: number): Record<TableRoom, number> => ({ compact: width, regular: width, wide: width });

export const COLUMNS: Readonly<Record<ColumnKey, Column>> = Object.freeze({
  rank: { label: "Rank", width: { compact: 78, regular: 80, wide: 84 }, min: 70, sort: "rank" },
  company: { label: "Company", width: { compact: 156, regular: 196, wide: 240 }, min: 140, fixed: true, sort: "company" },
  contact: { label: "Contact", width: { compact: 200, regular: 256, wide: 306 }, min: 180, sort: "contact" },
  status: { label: "Status", width: { compact: 136, regular: 168, wide: 200 }, min: 130, sort: "status" },
  score: { label: "Score", width: { compact: 80, regular: 88, wide: 96 }, min: 78, sort: "score" },
  why: { label: "Why", width: { compact: 190, regular: 190, wide: 230 }, min: 160, grows: true },
  email: { label: "Email", width: same(240), min: 140, optional: true },
  phone: { label: "Phone", width: same(160), min: 120, optional: true },
  website: { label: "Website", width: same(200), min: 120, optional: true },
  industry: { label: "Industry", width: same(170), min: 100, optional: true },
  employees: { label: "Employees", width: same(120), min: 100, optional: true },
  methods: { label: "Contact methods", width: same(120), min: 100, optional: true, sort: "methods" },
  actions: { label: "Actions", width: { compact: 68, regular: 68, wide: 124 }, min: 68, fixed: true },
});

/** The tick box column, always first. */
export const SELECT_WIDTH = 42;
export const MAX_COLUMN_WIDTH = 640;

/** The columns the user can show, hide and move, in their first order. */
const MOVABLE: readonly ColumnKey[] = COLUMN_KEYS.filter((key) => !COLUMNS[key].fixed && key !== "rank");

export type ColumnSettings = {
  /** The movable columns' order. Rank, Company and Actions keep their places. */
  order: readonly ColumnKey[];
  hidden: readonly ColumnKey[];
  /** Only the columns the user resized. */
  widths: Readonly<Partial<Record<ColumnKey, number>>>;
};

export const DEFAULT_COLUMNS: ColumnSettings = Object.freeze({
  order: MOVABLE,
  hidden: COLUMN_KEYS.filter((key) => COLUMNS[key].optional),
  widths: {},
});

/** The columns to show, left to right. The Status column needs Find contacts to be on. */
export function visibleColumns({ order, hidden }: ColumnSettings, searchOn: boolean): ColumnKey[] {
  const all: ColumnKey[] = ["rank", "company", ...order, "actions"];
  return all.filter((key) => !hidden.includes(key) && (searchOn || key !== "status"));
}

export const columnWidth = (key: ColumnKey, { widths }: ColumnSettings, room: TableRoom): number => widths[key] ?? COLUMNS[key].width[room];

/**
 * The widths of `keys` for a fixed table layout. One column has none (null) and takes the room the
 * others leave: Why, or without it the last column the user hasn't resized. `min` is the narrowest
 * the table gets before it scrolls sideways in its box, the tick boxes included.
 */
export function columnLayout(settings: ColumnSettings, keys: readonly ColumnKey[], room: TableRoom): { widths: (number | null)[]; min: number } {
  const free = keys.filter((key) => settings.widths[key] === undefined && !COLUMNS[key].fixed);
  const growing = free.find((key) => COLUMNS[key].grows) ?? free.at(-1);
  const floor = (key: ColumnKey) => (key === growing && COLUMNS[key].grows ? COLUMNS[key].min : columnWidth(key, settings, room));
  return {
    widths: keys.map((key) => (key === growing ? null : columnWidth(key, settings, room))),
    min: keys.reduce((sum, key) => sum + floor(key), SELECT_WIDTH),
  };
}

export const clampWidth = (key: ColumnKey, width: number) => Math.round(Math.min(MAX_COLUMN_WIDTH, Math.max(COLUMNS[key].min, width)));

// ---------------------------------------------------------------------------------------------
// The view's state
// ---------------------------------------------------------------------------------------------

export type TableView = {
  filters: TableFilters;
  sort: TableSort;
  columns: ColumnSettings;
  size: PageSize;
  /** The page, and the ranking it was chosen in: a new ranking starts on page 1. */
  page: { number: number; ranking: object | null };
  /** Record IDs the user selected. Which of them count is `tablePage()`'s to say. */
  selected: ReadonlySet<string>;
};

export const INITIAL_TABLE_VIEW: TableView = Object.freeze({
  filters: NO_FILTERS,
  sort: DEFAULT_SORT,
  columns: DEFAULT_COLUMNS,
  size: DEFAULT_PAGE_SIZE,
  page: Object.freeze({ number: 1, ranking: null }),
  selected: new Set<string>(),
});

export type TableViewAction =
  | { type: "filter"; change: Partial<TableFilters> }
  | { type: "toggle-group"; group: ContactGroup }
  /** Turns the given states on together, or off when they are the ones on. */
  | { type: "toggle-states"; states: readonly SearchState[] }
  | { type: "clear-filters" }
  | { type: "sort"; sort: TableSort }
  /** A click on a column heading: sorts by it, then the other way. */
  | { type: "sort-by"; key: SortKey }
  | { type: "page"; number: number; ranking: object | null }
  | { type: "size"; size: PageSize }
  | { type: "toggle-column"; key: ColumnKey }
  | { type: "move-column"; key: ColumnKey; by: -1 | 1; searchOn: boolean }
  | { type: "resize-column"; key: ColumnKey; width: number }
  /** Columns, sorting and rows per page as they were. The filters have their own Clear. */
  | { type: "reset-table" }
  | { type: "select"; ids: readonly string[]; on: boolean }
  | { type: "clear-selection" };

const FIRST_PAGE = INITIAL_TABLE_VIEW.page;

function withFilters(view: TableView, change: Partial<TableFilters>): TableView {
  return { ...view, filters: { ...view.filters, ...change }, page: FIRST_PAGE };
}

export function tableViewReducer(view: TableView, action: TableViewAction): TableView {
  switch (action.type) {
    case "filter":
      return withFilters(view, action.change);
    case "toggle-group": {
      const { groups } = view.filters;
      return withFilters(view, { groups: groups.includes(action.group) ? groups.filter((group) => group !== action.group) : [...groups, action.group] });
    }
    case "toggle-states": {
      const { states } = view.filters;
      const on = action.states.every((state) => states.includes(state));
      const next = on ? states.filter((state) => !action.states.includes(state)) : [...states, ...action.states];
      return withFilters(view, { states: SEARCH_STATES.filter((state) => next.includes(state)) });
    }
    case "clear-filters":
      return withFilters(view, NO_FILTERS);
    case "sort":
      return { ...view, sort: action.sort, page: FIRST_PAGE };
    case "sort-by": {
      const { key, direction } = view.sort;
      const next = key !== action.key ? FIRST_DIRECTION[action.key] : direction === "asc" ? "desc" : "asc";
      return { ...view, sort: { key: action.key, direction: next }, page: FIRST_PAGE };
    }
    case "page":
      return { ...view, page: { number: action.number, ranking: action.ranking } };
    case "size":
      return { ...view, size: action.size, page: FIRST_PAGE };
    case "toggle-column": {
      if (COLUMNS[action.key].fixed) return view;
      const { hidden } = view.columns;
      const next = hidden.includes(action.key) ? hidden.filter((key) => key !== action.key) : [...hidden, action.key];
      return { ...view, columns: { ...view.columns, hidden: next } };
    }
    case "move-column": {
      // Swapped with the next column that is on screen, so every press is seen to do something.
      const shown = visibleColumns(view.columns, action.searchOn).filter((key) => MOVABLE.includes(key));
      const other = shown[shown.indexOf(action.key) + action.by];
      if (!shown.includes(action.key) || other === undefined) return view;
      const order = view.columns.order.map((key) => (key === action.key ? other : key === other ? action.key : key));
      return { ...view, columns: { ...view.columns, order } };
    }
    case "resize-column":
      return { ...view, columns: { ...view.columns, widths: { ...view.columns.widths, [action.key]: clampWidth(action.key, action.width) } } };
    case "reset-table":
      return { ...view, columns: DEFAULT_COLUMNS, sort: DEFAULT_SORT, size: DEFAULT_PAGE_SIZE, page: FIRST_PAGE };
    case "select": {
      const selected = new Set(view.selected);
      for (const id of action.ids) {
        if (action.on) selected.add(id);
        else selected.delete(id);
      }
      return { ...view, selected };
    }
    case "clear-selection":
      return { ...view, selected: new Set() };
  }
}

// ---------------------------------------------------------------------------------------------
// What the table shows
// ---------------------------------------------------------------------------------------------

export type TablePage = {
  /** The rows that pass the filters, sorted. */
  visible: TableRow[];
  /** The rows of the page on screen. */
  rows: TableRow[];
  page: number;
  /** Where `rows` starts in `visible`. */
  start: number;
  /**
   * The selected rows that pass the filters, on any page, best rank first: exactly what the bulk
   * actions act on. A selected row the filters hide is never acted on.
   */
  selected: TableRow[];
  /** Selected rows the filters hide. */
  selectedHidden: number;
};

/** `ranking` identifies the current ranking (its brief): the page of an earlier one doesn't count. */
export function tablePage(all: readonly TableRow[], view: TableView, ranking: object | null): TablePage {
  const passing = all.filter((row) => passes(row, view.filters));
  const visible = sortRows(passing, view.sort);
  const page = clampPage(view.page.ranking === ranking ? view.page.number : 1, visible.length, view.size);
  const { start, end } = pageRange(page, visible.length, view.size);
  const selected = passing.filter((row) => view.selected.has(row.id));
  return {
    visible,
    rows: visible.slice(start, end),
    page,
    start,
    selected,
    selectedHidden: all.filter((row) => view.selected.has(row.id)).length - selected.length,
  };
}
