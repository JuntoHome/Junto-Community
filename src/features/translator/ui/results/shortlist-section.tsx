"use client";

import { type ReactNode, type Ref, useMemo, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { buttonClasses } from "@/components/ui/button";
import { Icon } from "@/components/ui/icon";
import { ConfirmDialog } from "../confirm-dialog";
import { ConfirmBusinesses } from "./confirm-businesses";
import type { ExportScope } from "../../export/scope";
import { confirmItems, DISCOVERY_TEXT, isRunning, rowDiscovery, runProgress, type ShownRow } from "../../discovery";
import type { Discovery } from "../discovery/use-discovery";
import { Pagination } from "../pagination";
import type { PageSize } from "../paging";
import { ResultsTable } from "../results-table";
import { type ExcelInput, useExcelDownload } from "../use-excel-download";
import { BulkBar } from "./bulk-bar";
import { QuickFilters } from "./quick-filters";
import { type ExportPart, ResultsToolbar } from "./results-toolbar";
import type { IntroControls, RowControls } from "./row-actions";
import { type TableRow, tableCounts } from "./table-rows";
import { describeFilters, locationsOf, type TablePage, type TableView, type TableViewAction } from "./table-view";
import { useTableRoom } from "./use-table-room";

// Every string the section shows. Plain language, no em-dashes.
const TEXT = {
  heading: (count: number) => `Your shortlist (${count})`,
  matching: (count: number, total: number) => `${count} of ${total} businesses match`,
  clearFilters: "Clear all filters",
  pageSelected: (count: number) => `All ${count} on this page are selected.`,
  selectAll: (count: number) => `Select all ${count}`,
  emptyHeading: "No businesses match your filters",
  emptyBody: "Your shortlist hasn't changed. Change a filter, or clear them all to see every business.",
  exported: (count: number) => `Your file with ${count} ${count === 1 ? "business" : "businesses"} was created. Look in your browser's downloads.`,
  exportFailed: "The file couldn't be created. Try again.",
  removeTitle: (count: number) => `Remove ${count} ${count === 1 ? "business" : "businesses"} from your shortlist?`,
  removeBody: "If more businesses match your criteria, the next best ones take their place. You can bring removed ones back under Omitted by you.",
  remove: "Remove",
} as const;

/**
 * The shortlist with everything that works on it: the toolbar (search, Filters, Sort by, Columns,
 * Export), the quick filters, the bar of actions for the selected businesses, the table or cards, and
 * the pages. The view's state lives in the wizard, and every rule in `table-view.ts`; this only
 * wires them up, with the two confirm boxes (Find contacts, Remove) and where focus goes after them.
 *
 * Without `discovery` (Find contacts off) there is no Status column, no search filters and no Find
 * contacts; everything else works the same.
 */
export function ShortlistSection({
  ref,
  rows,
  table,
  view,
  dispatch,
  ranking,
  discovery,
  controls,
  intro,
  excelInput,
  onRemove,
  onPage,
  continueButton,
}: {
  ref: Ref<HTMLElement>;
  /** Every shortlist row, and the part of it `view` shows (`tablePage()`). */
  rows: readonly TableRow[];
  table: TablePage;
  view: TableView;
  dispatch: (action: TableViewAction) => void;
  /** The current ranking (its brief), for the page. */
  ranking: object | null;
  discovery: Discovery | null;
  controls: RowControls;
  intro?: IntroControls;
  excelInput: ExcelInput;
  /** Remove, confirmed: omits these businesses. The Results step moves focus and announces it. */
  onRemove: (recordIds: readonly string[]) => void;
  /** Another page or page size was chosen: brings the top of the list into view. */
  onPage: () => void;
  continueButton: ReactNode;
}) {
  const room = useTableRoom();
  const excel = useExcelDownload(excelInput);
  const [exportedCount, setExportedCount] = useState(0);
  const [removing, setRemoving] = useState<readonly string[] | null>(null);
  const findRef = useRef<HTMLButtonElement>(null);
  const headingRef = useRef<HTMLHeadingElement>(null);
  /** The button that opened a confirm box, for focus to go back to. */
  const opener = useRef<HTMLElement | null>(null);

  const counts = useMemo(() => tableCounts(rows), [rows]);
  const locations = useMemo(() => locationsOf(rows), [rows]);
  // Find contacts reads every request against the whole shortlist, whatever the filters show.
  const shown = useMemo<ShownRow[]>(() => rows.map(({ id, rank }) => ({ recordId: id, rank })), [rows]);
  const filters = describeFilters(view.filters);
  const { visible, selected } = table;

  const state = discovery?.state ?? null;
  const running = state !== null && isRunning(state);

  function requestSearch(of: readonly TableRow[]) {
    opener.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    discovery?.request(of.map((row) => row.row), shown);
  }

  /** Focus after a confirm box: the button that opened it, or Find contacts when that one is gone. */
  function focusBack() {
    (opener.current?.isConnected ? opener.current : (findRef.current ?? headingRef.current))?.focus();
  }

  function exportPart(part: ExportPart) {
    const of = part === "selected" ? selected : visible;
    // The part is every business (nothing filtered out): that is the whole file.
    const whole = part === "all" || (part === "filtered" && visible.length === rows.length);
    const scope: ExportScope | undefined = whole ? undefined : { kind: part, recordIds: of.map((row) => row.id), filters: part === "filtered" ? filters : [] };
    setExportedCount(whole ? rows.length : of.length);
    void excel.download(scope);
  }

  const pageAllSelected = table.rows.length > 0 && table.rows.every((row) => view.selected.has(row.id));
  const toConfirm = state?.confirming ? confirmItems(state, shown) : [];

  return (
    <section ref={ref} aria-labelledby="translator-shortlist-heading" className="flex min-w-0 scroll-mt-4 flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h3 id="translator-shortlist-heading" ref={headingRef} tabIndex={-1} className="text-xl font-semibold tracking-tight text-ink focus:outline-none">
          {TEXT.heading(rows.length)}
        </h3>
        {rows.length > 0 && continueButton}
      </div>

      <ResultsToolbar
        view={view}
        dispatch={dispatch}
        locations={locations}
        searchOn={discovery !== null}
        cards={room === "cards"}
        counts={{ all: rows.length, filtered: visible.length, selected: selected.length }}
        excel={excel.state}
        onExport={exportPart}
      />
      {/* What the last export did. */}
      <p role="status" className={excel.state === "failed" ? "text-[15px] font-medium text-red-700 empty:hidden" : "text-[15px] font-medium text-green empty:hidden"}>
        {excel.state === "failed" ? TEXT.exportFailed : excel.state === "done" ? TEXT.exported(exportedCount) : ""}
      </p>

      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
        <QuickFilters counts={counts} filters={view.filters} searchOn={discovery !== null} dispatch={dispatch} />
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <p role="status" className="text-[15px] text-muted empty:hidden">
            {filters.length > 0 ? TEXT.matching(visible.length, rows.length) : ""}
          </p>
          {filters.length > 0 && visible.length > 0 && <ClearFilters onClear={() => dispatch({ type: "clear-filters" })} />}
        </div>
      </div>

      <BulkBar
        selected={selected}
        selectedHidden={table.selectedHidden}
        search={
          discovery &&
          state && {
            running,
            progress: runProgress(state),
            canSearch: (row) => rowDiscovery(state, row.row).canTick,
            onFind: requestSearch,
            onStop: () => {
              flushSync(discovery.stop);
              findRef.current?.focus();
            },
          }
        }
        onRemove={() => {
          opener.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
          setRemoving(selected.map((row) => row.id));
        }}
        onClear={() => {
          flushSync(() => dispatch({ type: "clear-selection" }));
          (findRef.current ?? headingRef.current)?.focus();
        }}
        findRef={findRef}
      />

      {visible.length === 0 ? (
        <div className="flex flex-col items-center gap-3 rounded-2xl border border-dashed border-fog bg-white px-5 py-12 text-center">
          <span aria-hidden="true" className="flex size-11 items-center justify-center rounded-xl bg-mist text-navy">
            <Icon name="filter" size={20} />
          </span>
          <h4 className="text-lg font-semibold tracking-tight text-ink">{TEXT.emptyHeading}</h4>
          <p className="max-w-md text-[15px] text-muted">{TEXT.emptyBody}</p>
          <button
            type="button"
            onClick={() => {
              flushSync(() => dispatch({ type: "clear-filters" }));
              headingRef.current?.focus();
            }}
            className={buttonClasses("navy", "xs", "cursor-pointer")}
          >
            {TEXT.clearFilters}
          </button>
        </div>
      ) : (
        <>
          {pageAllSelected && visible.length > table.rows.length && selected.length < visible.length && (
            <p className="flex flex-wrap items-center gap-x-2 text-[15px] text-ink">
              {TEXT.pageSelected(table.rows.length)}
              <button
                type="button"
                onClick={() => {
                  flushSync(() => dispatch({ type: "select", ids: visible.map((row) => row.id), on: true }));
                  headingRef.current?.focus({ preventScroll: true });
                }}
                className="min-h-10 cursor-pointer font-semibold text-navy underline underline-offset-2 max-md:min-h-11"
              >
                {TEXT.selectAll(visible.length)}
              </button>
            </p>
          )}
          <ResultsTable
            rows={table.rows}
            firstIndex={table.start}
            view={view}
            dispatch={dispatch}
            room={room}
            discovery={
              discovery && state
                ? { info: (row) => rowDiscovery(state, row.row), onRetry: running ? undefined : (row) => requestSearch([row]) }
                : null
            }
            controls={controls}
            intro={intro}
          />
          <Pagination
            total={visible.length}
            outOf={rows.length}
            page={table.page}
            size={view.size}
            onPage={(number) => {
              dispatch({ type: "page", number, ranking });
              onPage();
            }}
            onSize={(size: PageSize) => {
              dispatch({ type: "size", size });
              onPage();
            }}
          />
        </>
      )}

      {discovery && state?.confirming && (
        <ConfirmDialog
          title={DISCOVERY_TEXT.confirm.title(toConfirm.length)}
          body={DISCOVERY_TEXT.confirm.body}
          icon="search"
          confirmLabel={DISCOVERY_TEXT.confirm.find}
          onCancel={() => {
            discovery.cancelConfirm();
            focusBack();
          }}
          onConfirm={() => {
            // The box closes by unmounting; then focus goes back.
            flushSync(() => discovery.confirm(shown));
            focusBack();
          }}
        >
          <ConfirmBusinesses items={toConfirm} />
        </ConfirmDialog>
      )}
      {removing && (
        <ConfirmDialog
          title={TEXT.removeTitle(removing.length)}
          body={TEXT.removeBody}
          icon="trash"
          confirmLabel={TEXT.remove}
          danger
          onCancel={() => {
            setRemoving(null);
            focusBack();
          }}
          onConfirm={() => {
            flushSync(() => setRemoving(null));
            // Out of the selection too, so restoring one doesn't bring its tick back.
            dispatch({ type: "select", ids: removing, on: false });
            onRemove(removing);
            headingRef.current?.focus();
          }}
        />
      )}
    </section>
  );
}

function ClearFilters({ onClear }: { onClear: () => void }) {
  return (
    <button
      type="button"
      onClick={onClear}
      className="inline-flex min-h-9 cursor-pointer items-center gap-1.5 rounded-lg px-2 text-[15px] font-semibold text-navy hover:bg-mist max-md:min-h-11"
    >
      <Icon name="close" size={13} strokeWidth={2.5} className="shrink-0" />
      {TEXT.clearFilters}
    </button>
  );
}
