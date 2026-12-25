import { readFileSync } from "node:fs";
import { beforeAll, describe, expect, it } from "vitest";
import { toArrayBuffer } from "../../__fixtures__/build-workbook";
import { worldResult } from "../../__fixtures__/discover-harness";
import { runPipeline } from "../../__fixtures__/pipeline";
import { SAMPLE_PATH } from "../../__fixtures__/records";
import { BUSINESS_OWNER_BRIEF } from "../../criteria/examples";
import { type DiscoveryState, initialDiscoveryState } from "../../discovery";
import type { ShortlistRow } from "../../ranking";
import { INCOMPLETE_STATES, type TableRow, tableCounts, tableRows } from "./table-rows";
import {
  COLUMNS,
  columnLayout,
  columnWidth,
  DEFAULT_COLUMNS,
  describeFilters,
  INITIAL_TABLE_VIEW,
  locationsOf,
  MAX_COLUMN_WIDTH,
  NO_FILTERS,
  SORT_KEYS,
  type TableFilters,
  tablePage,
  type TableRoom,
  type TableView,
  tableViewReducer,
  type TableViewAction,
  visibleColumns,
} from "./table-view";

/**
 * The Results table's search, filters, sorting, paging, columns and selection, on the committed
 * synthetic sample's Phoenix shortlist (40 rows), with four of its businesses searched.
 */
const RANKING = {};
let shortlist: ShortlistRow[];
let discovery: DiscoveryState;
let rows: TableRow[];
/** The record at a 1-based rank. */
const at = (rank: number) => rows[rank - 1];

beforeAll(async () => {
  shortlist = (await runPipeline(toArrayBuffer(readFileSync(SAMPLE_PATH)), BUSINESS_OWNER_BRIEF)).rankResult.shortlist;
  const ids = shortlist.map((row) => row.record.normalized.recordId);
  const [found, inbox, lead, gap] = await Promise.all(
    ["t01-official-email", "t02-general-inbox", "t07-historical-listings", "t12-limits-and-failures"].map(worldResult),
  );
  const done = (result: typeof found) => ({ status: "done" as const, company: "Company", contactName: null, result });
  discovery = {
    ...initialDiscoveryState,
    // Ranks 1 to 5: found, a general inbox, a lead only, a gap, failed.
    runs: {
      [ids[0]]: done(found),
      [ids[1]]: done(inbox),
      [ids[2]]: done(lead),
      [ids[3]]: done(gap),
      [ids[4]]: { status: "failed", company: "Company", message: "No answer." },
    },
    runOrder: [ids[3], ids[4]],
  };
  rows = tableRows(shortlist, discovery);
});

const reduce = (...actions: TableViewAction[]): TableView => actions.reduce(tableViewReducer, INITIAL_TABLE_VIEW);
const ranks = (view: TableView, all = rows) => tablePage(all, view, RANKING).visible.map((row) => row.rank);
const filtered = (change: Partial<TableFilters>) => ranks(reduce({ type: "filter", change }));

describe("tableRows", () => {
  it("has one record per shortlist row, in order, with ranking's own rank and score", () => {
    expect(rows).toHaveLength(40);
    expect(rows[0]).toMatchObject({ id: "SYN-0001", rank: 1, score: 100 });
    expect(rows.map(({ rank, score }) => [rank, score])).toEqual(shortlist.map(({ rank, displayScore }) => [rank, displayScore]));
  });

  it("groups each business by what was found, and gives its search state", () => {
    expect([1, 2, 3, 4, 5, 6].map((rank) => at(rank).state)).toEqual(["completed", "completed", "completed", "partial", "failed", "not-started"]);
    expect([...at(1).groups].sort()).toEqual(["general", "verified"]);
    expect([...at(2).groups]).toContain("general");
    expect([...at(3).groups]).toContain("unverified");
    expect(at(1).outcome).toBe("found");
    expect(at(6).outcome).toBeNull();
    const counts = tableCounts(rows);
    expect(counts).toMatchObject({ completed: 3, incomplete: 2, general: 2, unverified: 1 });
    expect(counts.none).toBe(rows.filter((row) => row.methods.length === 0).length);
  });

  it("without Find contacts every row is unsearched", () => {
    expect(new Set(tableRows(shortlist, null).map((row) => row.state))).toEqual(new Set(["not-started"]));
  });

  it("points a repeated company name to the best other rank", () => {
    const twin = { ...shortlist[5], record: { ...shortlist[5].record, normalized: { ...shortlist[5].record.normalized } } };
    const { company } = shortlist[0].record.normalized;
    if (!company.known) throw new Error("no company");
    twin.record.normalized.company = { known: true, original: "x", value: `  ${company.value.toUpperCase()} ` };
    const twins = tableRows([...shortlist.slice(0, 5), twin], null);
    expect([twins[0].sameCompanyAsRank, twins[1].sameCompanyAsRank, twins[5].sameCompanyAsRank]).toEqual([6, null, 1]);
  });
});

describe("search and filters", () => {
  it("searches company, contact, location, found emails and record IDs; every word must match, in any case", () => {
    expect(filtered({ search: "dana@SAGUARO" })).toEqual([1]);
    expect(filtered({ search: "syn-0001" })).toEqual([1]);
    expect(filtered({ search: "phoenix" })).toHaveLength(40);
    expect(filtered({ search: "phoenix syn-0001" })).toEqual([1]);
    expect(filtered({ search: "phoenix nowhere" })).toEqual([]);
    expect(filtered({ search: "   " })).toHaveLength(40);
  });

  it("finds a phone number however it is typed", () => {
    const phone: TableRow = { ...at(1), phoneDigits: "6025550142", searchText: "(602) 555-0142" };
    for (const search of ["602-555-0142", "6025550142", "+1 602 555 0142", "555.0142"]) {
      expect(tablePage([phone], reduce({ type: "filter", change: { search } }), RANKING).visible).toHaveLength(1);
    }
    expect(tablePage([phone], reduce({ type: "filter", change: { contactInfo: "480-555" } }), RANKING).visible).toEqual([]);
  });

  it("filters one column at a time", () => {
    const { company, contact } = at(7);
    expect(filtered({ company: company ?? "" })).toContain(7);
    expect(filtered({ contact: contact ?? "" })).toContain(7);
    expect(filtered({ company: "dana@saguaro" })).toEqual([]);
    expect(filtered({ contactInfo: "saguaro-metal" })).toEqual([1]);
    expect(filtered({ minScore: 90 })).toEqual(rows.filter((row) => row.score >= 90).map((row) => row.rank));
    expect(filtered({ location: locationsOf(rows)[0] })).toHaveLength(40);
    expect(filtered({ latestRun: true })).toEqual([4, 5]);
  });

  it("contact groups and search states: any of each kind, all kinds together", () => {
    expect(ranks(reduce({ type: "toggle-group", group: "general" }))).toEqual([1, 2]);
    expect(ranks(reduce({ type: "toggle-group", group: "general" }, { type: "toggle-group", group: "unverified" }))).toEqual([1, 2, 3]);
    expect(ranks(reduce({ type: "toggle-states", states: INCOMPLETE_STATES }))).toEqual([4, 5]);
    expect(ranks(reduce({ type: "toggle-states", states: INCOMPLETE_STATES }, { type: "toggle-group", group: "verified" }))).toEqual([]);
    const off = reduce({ type: "toggle-states", states: INCOMPLETE_STATES }, { type: "toggle-states", states: INCOMPLETE_STATES });
    expect(off.filters).toEqual(NO_FILTERS);
  });

  it("names every filter in use, and clearing removes them all but keeps the sort", () => {
    const view = reduce(
      { type: "sort-by", key: "company" },
      { type: "filter", change: { search: " metal ", minScore: 75, sameCompany: true, latestRun: true, location: "Phoenix, AZ" } },
      { type: "toggle-group", group: "verified" },
      { type: "toggle-states", states: INCOMPLETE_STATES },
    );
    expect(describeFilters(view.filters)).toEqual([
      'Any column contains "metal"',
      "Location is Phoenix, AZ",
      "Score is 75 or more",
      "Contacts: Verified email",
      "Search: Partially completed or Failed",
      "Same company name as another row",
      "In the latest contact search",
    ]);
    const cleared = tableViewReducer(view, { type: "clear-filters" });
    expect(describeFilters(cleared.filters)).toEqual([]);
    expect(cleared.sort).toEqual({ key: "company", direction: "asc" });
  });
});

describe("sorting", () => {
  it("starts in rank order, and a heading pressed again turns round", () => {
    expect(ranks(INITIAL_TABLE_VIEW)).toEqual(rows.map((row) => row.rank));
    const scores = (view: TableView) => tablePage(rows, view, RANKING).visible.map((row) => row.score);
    const high = reduce({ type: "sort-by", key: "score" });
    expect(high.sort.direction).toBe("desc");
    expect(scores(high)).toEqual([...rows.map((row) => row.score)].sort((a, b) => b - a));
    expect(scores(tableViewReducer(high, { type: "sort-by", key: "score" }))).toEqual([...rows.map((row) => row.score)].sort((a, b) => a - b));
  });

  it("best email first: verified, then an inbox, then an unverified lead, then how far the search got", () => {
    const bare = rows.map((row) => ({ ...row, methods: row.methods.filter((method) => !method.inFile) }));
    expect(ranks(reduce({ type: "sort-by", key: "status" }), bare).slice(0, 6)).toEqual([1, 2, 3, 4, 5, 6]);
    expect(ranks(reduce({ type: "sort-by", key: "methods" }), bare)[0]).toBe(1);
  });

  it("a missing name goes last both ways, and ties go by rank", () => {
    const some = [{ ...at(1), company: null }, { ...at(2), company: "b" }, { ...at(3), company: "A" }, { ...at(4), company: "B" }];
    expect(ranks(reduce({ type: "sort-by", key: "company" }), some)).toEqual([3, 2, 4, 1]);
    expect(ranks(reduce({ type: "sort", sort: { key: "company", direction: "desc" } }), some)).toEqual([2, 4, 3, 1]);
  });

  it("never changes the rows it is given, and gives the same order twice", () => {
    const before = [...rows];
    for (const key of SORT_KEYS) {
      const view = reduce({ type: "sort-by", key });
      expect(ranks(view)).toEqual(ranks(view));
      expect([...ranks(view)].sort((a, b) => a - b)).toEqual(before.map((row) => row.rank));
    }
    expect(rows).toEqual(before);
  });
});

describe("pages", () => {
  const page = (number: number, ranking: object | null = RANKING): TableViewAction => ({ type: "page", number, ranking });

  it("pages the filtered and sorted rows, and keeps both across pages", () => {
    const view = reduce({ type: "sort-by", key: "score" }, { type: "size", size: 25 }, page(2));
    const { rows: shown, start, page: number } = tablePage(rows, view, RANKING);
    expect([shown.length, start, number]).toEqual([15, 25, 2]);
    expect(shown).toEqual(tablePage(rows, view, RANKING).visible.slice(25));
  });

  it("a filter, a sort, another size and a new ranking go back to page 1", () => {
    const third = reduce(page(3));
    expect(tablePage(rows, third, RANKING).page).toBe(3);
    expect(tablePage(rows, third, {}).page).toBe(1);
    for (const action of [
      { type: "filter", change: { search: "p" } },
      { type: "sort-by", key: "score" },
      { type: "size", size: 10 },
      { type: "clear-filters" },
    ] as const) {
      expect(tablePage(rows, tableViewReducer(third, action), RANKING).page).toBe(1);
    }
  });

  it("a page past the end shows the last one", () => {
    expect(tablePage(rows.slice(0, 11), reduce(page(4)), RANKING)).toMatchObject({ page: 2, start: 10 });
    expect(tablePage([], INITIAL_TABLE_VIEW, RANKING)).toMatchObject({ rows: [], page: 1 });
  });
});

describe("selection", () => {
  const select = (ids: string[], on = true): TableViewAction => ({ type: "select", ids, on });

  it("holds across pages and sorting, in rank order, and is cleared at once", () => {
    const view = reduce(select([at(30).id, at(2).id]), { type: "sort-by", key: "score" }, { type: "page", number: 3, ranking: RANKING });
    expect(tablePage(rows, view, RANKING).selected.map((row) => row.rank)).toEqual([2, 30]);
    expect(tableViewReducer(view, select([at(2).id], false)).selected).toEqual(new Set([at(30).id]));
    expect(tableViewReducer(view, { type: "clear-selection" }).selected.size).toBe(0);
  });

  it("never acts on a row the filters hide, or one no longer in the shortlist", () => {
    const view = reduce(select([at(1).id, at(4).id, "SYN-9999"]), { type: "toggle-states", states: INCOMPLETE_STATES });
    const { selected, selectedHidden } = tablePage(rows, view, RANKING);
    expect(selected.map((row) => row.rank)).toEqual([4]);
    expect(selectedHidden).toBe(1);
    // Omitted: out of the shortlist, so out of the selection.
    expect(tablePage(rows.slice(0, 3), reduce(select([at(1).id, at(4).id])), RANKING)).toMatchObject({ selectedHidden: 0, selected: [{ rank: 1 }] });
  });
});

describe("columns", () => {
  const searchOn = true;

  it("shows the main ones first, Company and Actions always, and Status only with Find contacts", () => {
    expect(visibleColumns(DEFAULT_COLUMNS, searchOn)).toEqual(["rank", "company", "contact", "status", "score", "why", "actions"]);
    expect(visibleColumns(DEFAULT_COLUMNS, false)).not.toContain("status");
    const view = reduce({ type: "toggle-column", key: "company" }, { type: "toggle-column", key: "actions" }, { type: "toggle-column", key: "rank" });
    expect(visibleColumns(view.columns, searchOn).slice(0, 1)).toEqual(["company"]);
    expect(visibleColumns(view.columns, searchOn)).toContain("actions");
  });

  it("moves a column past the next one on screen, and stops at the ends", () => {
    const move = (key: "contact" | "why" | "score", by: -1 | 1): TableViewAction => ({ type: "move-column", key, by, searchOn });
    expect(visibleColumns(reduce(move("why", -1)).columns, searchOn)).toEqual(["rank", "company", "contact", "status", "why", "score", "actions"]);
    expect(reduce(move("contact", -1))).toBe(INITIAL_TABLE_VIEW);
    expect(reduce(move("why", 1))).toBe(INITIAL_TABLE_VIEW);
    // Status isn't on screen, so Score swaps with Contact.
    const off = reduce({ type: "move-column", key: "score", by: -1, searchOn: false });
    expect(visibleColumns(off.columns, false).slice(2, 4)).toEqual(["score", "contact"]);
  });

  it("keeps a width between its minimum and the most", () => {
    const width = (to: number) => columnWidth("contact", reduce({ type: "resize-column", key: "contact", width: to }).columns, "regular");
    expect([width(10), width(300.4), width(9999)]).toEqual([COLUMNS.contact.min, 300, MAX_COLUMN_WIDTH]);
    expect(columnWidth("contact", DEFAULT_COLUMNS, "regular")).toBe(COLUMNS.contact.width.regular);
  });

  it("the standard columns fit the page at each size", () => {
    // The table's box in windows 1280, 1440 and 1600 px wide.
    const fits: Record<TableRoom, number> = { compact: 942, regular: 1100, wide: 1260 };
    for (const [room, box] of Object.entries(fits) as [TableRoom, number][]) {
      expect(columnLayout(DEFAULT_COLUMNS, visibleColumns(DEFAULT_COLUMNS, searchOn), room).min, room).toBeLessThanOrEqual(box);
    }
  });

  it("one column takes the room left: Why, or the last one not resized", () => {
    const growing = (view: TableView) => {
      const keys = visibleColumns(view.columns, searchOn);
      return keys.filter((_, i) => columnLayout(view.columns, keys, "regular").widths[i] === null);
    };
    expect(growing(INITIAL_TABLE_VIEW)).toEqual(["why"]);
    expect(growing(reduce({ type: "resize-column", key: "why", width: 200 }))).toEqual(["score"]);
    expect(growing(reduce({ type: "toggle-column", key: "why" }, { type: "toggle-column", key: "phone" }))).toEqual(["phone"]);
  });

  it("Reset puts the columns, the sort and the page size back, and leaves the filters and the selection", () => {
    const changed = reduce(
      { type: "toggle-column", key: "email" },
      { type: "resize-column", key: "contact", width: 400 },
      { type: "sort-by", key: "score" },
      { type: "size", size: 50 },
      { type: "filter", change: { search: "metal" } },
      { type: "select", ids: ["SYN-0001"], on: true },
    );
    const reset = tableViewReducer(changed, { type: "reset-table" });
    expect(reset).toMatchObject({ columns: DEFAULT_COLUMNS, sort: INITIAL_TABLE_VIEW.sort, size: 10 });
    expect([reset.filters.search, reset.selected.size]).toEqual(["metal", 1]);
  });
});
