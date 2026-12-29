"use client";

import { type ReactNode, useEffect, useId, useRef, useState } from "react";
import { Icon } from "@/components/ui/icon";
import { cn } from "@/lib/cn";
import type { RowDiscovery } from "../discovery";
import { DiscoveryStatus } from "./discovery/discovery-status";
import type { UseForIntro } from "./discovery/result-card";
import { ColumnHeader, RIGHT_ALIGNED } from "./results/column-header";
import { ContactCell, linkButton, Method } from "./results/contact-cell";
import { type IntroControls, RowActions, type RowControls } from "./results/row-actions";
import { employeesText, RowDetails } from "./results/row-details";
import type { TableRow } from "./results/table-rows";
import {
  type ColumnKey,
  columnLayout,
  SELECT_WIDTH,
  type TableRoom,
  type TableView,
  type TableViewAction,
  visibleColumns,
} from "./results/table-view";
import { Reasons, ScoreBar, Unknown, Value } from "./row-view";

// Every string the results table shows. Plain language, no em-dashes.
const TEXT = {
  caption: "Your shortlist",
  selectRow: (name: string) => `Select ${name}`,
  selectPage: "Select every business on this page",
  score: "Score",
  /** "Rank 1" on a card. */
  rank: (rank: number) => `Rank ${rank}`,
  details: "Details",
  hideDetails: "Hide details",
  detailsOf: (company: string) => `for ${company}`,
  sameCompany: (rank: number) => `Same company name as rank ${rank}`,
  more: (count: number) => `+${count} more`,
} as const;

/** What the table gets from the shortlist section. */
export type ResultsTableProps = {
  /** The rows of the page on screen, filtered and sorted. */
  rows: readonly TableRow[];
  /** Where `rows` starts in the filtered list, so Omit reports the row's real place. */
  firstIndex: number;
  view: TableView;
  dispatch: (action: TableViewAction) => void;
  /** Cards on a phone, else the table with this much room (`useTableRoom()`). */
  room: TableRoom | "cards";
  /** Find contacts (TR-66), or null when it is off: then there is no Status column. */
  discovery: {
    /** `rowDiscovery()` for one row: its state, status and result. */
    info: (row: TableRow) => RowDiscovery;
    /** Try again or Search again on one row. Left out while a run is going. */
    onRetry?: (row: TableRow) => void;
  } | null;
  controls: RowControls;
  /** Draft intro (TR-49). Left out when the AI is off, so no button is shown. */
  intro?: IntroControls;
};

/** "Use for intro draft" on one row's result card (TR-67), when the AI is on. */
function introForCard(intro: IntroControls | undefined, row: TableRow): UseForIntro | undefined {
  return intro && { onUse: (contact, opener) => intro.onUseContact(row.row, contact, opener), disabledBy: intro.limitMessageId };
}

/** A tick box at least 44px square, so it is easy to hit. `mixed`: some of what it stands for is ticked. */
function SelectBox({ label, checked, mixed = false, onChange, text }: { label: string; checked: boolean; mixed?: boolean; onChange: (on: boolean) => void; text?: string }) {
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (ref.current) ref.current.indeterminate = mixed;
  }, [mixed]);
  return (
    <label className={cn("inline-flex min-h-11 cursor-pointer items-center gap-2", text ? "text-[15px] font-semibold text-ink" : "w-full justify-center")}>
      <input ref={ref} type="checkbox" checked={checked} onChange={(event) => onChange(event.target.checked)} aria-label={label} className="size-[18px] shrink-0 cursor-pointer accent-navy" />
      {text && <span aria-hidden="true">{text}</span>}
    </label>
  );
}

/** Selects every row on the page, or none: in the table's heading and above the phone cards. */
function SelectPage({ rows, selected, dispatch, text }: { rows: readonly TableRow[]; selected: ReadonlySet<string>; dispatch: ResultsTableProps["dispatch"]; text?: string }) {
  const count = rows.filter((row) => selected.has(row.id)).length;
  const all = rows.length > 0 && count === rows.length;
  return (
    <SelectBox
      label={TEXT.selectPage}
      checked={all}
      mixed={count > 0 && !all}
      onChange={() => dispatch({ type: "select", ids: rows.map((row) => row.id), on: !all })}
      text={text}
    />
  );
}

function DetailsButton({ row, open, controls, onToggle }: { row: TableRow; open: boolean; controls: string; onToggle: () => void }) {
  return (
    <button type="button" onClick={onToggle} aria-expanded={open} aria-controls={controls} className={linkButton}>
      {open ? TEXT.hideDetails : TEXT.details}
      <span className="sr-only"> {TEXT.detailsOf(row.company ?? row.id)}</span>
      <Icon name="chevronDown" size={15} className={cn("shrink-0 transition-transform motion-reduce:transition-none", open && "rotate-180")} />
    </button>
  );
}

function SameCompany({ rank }: { rank: number | null }) {
  if (rank === null) return null;
  return (
    <span className="mt-1 inline-flex items-start gap-1 text-[13px] leading-snug font-semibold text-peach-text">
      <Icon name="copy" size={12} strokeWidth={2.5} className="mt-0.5 shrink-0" />
      {TEXT.sameCompany(rank)}
    </span>
  );
}

/**
 * The shortlist (TR-22) as a table from `md` up and stacked cards below it, both from the same
 * `TableRow`s, so they show the same data. Which rows, in what order and which columns come from
 * `table-view.ts`; nothing here filters or sorts.
 *
 * - A tick box selects a row for the bulk actions; the heading's selects the page.
 * - Details opens everything known about the business under its row (`RowDetails`).
 * - Each row has Omit and, with the AI on (`intro` given), Draft intro (TR-49).
 * - Reasons are shown exactly as ranking wrote them. Spreadsheet values are plain text, never links.
 */
export function ResultsTable(props: ResultsTableProps) {
  const { room } = props;
  const [open, setOpen] = useState<ReadonlySet<string>>(() => new Set());
  const toggle = (id: string) =>
    setOpen((current) => {
      const next = new Set(current);
      if (!next.delete(id)) next.add(id);
      return next;
    });
  return room === "cards" ? <Cards {...props} open={open} toggle={toggle} /> : <Table {...props} room={room} open={open} toggle={toggle} />;
}

type OpenRows = { open: ReadonlySet<string>; toggle: (id: string) => void };

const cell = "border-b border-sand px-3 py-3 align-top";

function Table({ rows, firstIndex, view, dispatch, room, discovery, controls, intro, open, toggle }: ResultsTableProps & OpenRows & { room: TableRoom }) {
  const idPrefix = useId();
  const captionId = `${idPrefix}-caption`;
  const columns = visibleColumns(view.columns, discovery !== null);
  const { widths, min } = columnLayout(view.columns, columns, room);
  const cols = useRef(new Map<ColumnKey, HTMLTableColElement>());
  const scroller = useRef<HTMLDivElement>(null);

  // Another page, sort or filter starts at the top of the box.
  useEffect(() => {
    scroller.current?.scrollTo({ top: 0 });
  }, [view.page, view.sort, view.filters, view.size]);

  const content: Record<ColumnKey, (row: TableRow, index: number, info: RowDiscovery | null) => ReactNode> = {
    rank: (row) => <span className="font-semibold text-muted tabular-nums">{row.rank}</span>,
    company: (row) => (
      <>
        <span className="block font-semibold text-ink">
          <Value value={row.company} />
        </span>
        <span className="block text-[15px] text-muted">
          <Value value={row.location} />
        </span>
        <SameCompany rank={row.sameCompanyAsRank} />
        <span className="mt-1 block">
          <DetailsButton row={row} open={open.has(row.id)} controls={`${idPrefix}-${row.id}`} onToggle={() => toggle(row.id)} />
        </span>
      </>
    ),
    contact: (row) => <ContactCell row={row} onMore={() => !open.has(row.id) && toggle(row.id)} />,
    status: (row, _, info) =>
      info && <DiscoveryStatus info={info} company={row.company ?? row.id} onRetry={discovery?.onRetry && (() => discovery.onRetry?.(row))} />,
    score: (row) => (
      <span className="font-semibold text-ink tabular-nums">
        {row.score}
        <ScoreBar score={row.score} className="mt-1" />
      </span>
    ),
    why: (row) => (
      <div className={cn("text-ink", room !== "wide" ? "text-sm leading-5" : "text-[15px] leading-6")}>
        <Reasons reasons={row.row.reasons} />
      </div>
    ),
    email: (row) => <MethodsOf row={row} kind="email" />,
    phone: (row) => <MethodsOf row={row} kind="phone" />,
    website: (row) => <Fact text={row.row.record.normalized.website} />,
    industry: (row) => <Fact text={row.row.record.normalized.industry} />,
    employees: (row) => <span className="text-[15px] text-ink">{employeesText(row) ?? <Unknown />}</span>,
    methods: (row) => <span className="text-[15px] text-ink tabular-nums">{row.methods.length}</span>,
    actions: (row, index) => <RowActions row={row} index={firstIndex + index} rendering="table" controls={controls} intro={intro} />,
  };

  return (
    // Scrolls inside its box both ways, so the heading stays on top and the company on the left and
    // the page never scrolls sideways. A container, so the details under a row are as wide as the box.
    <div
      ref={scroller}
      role="region"
      aria-labelledby={captionId}
      tabIndex={0}
      style={{ scrollPaddingLeft: widths[columns.indexOf("company")] ?? undefined }}
      className="@container relative max-h-[max(26rem,82dvh)] scroll-pt-12 overflow-auto rounded-2xl border border-sand bg-white shadow-soft"
    >
      <table style={{ minWidth: min }} className="w-full table-fixed border-separate border-spacing-0 text-left text-base">
        <caption id={captionId} className="sr-only">
          {TEXT.caption}
        </caption>
        <colgroup>
          <col style={{ width: SELECT_WIDTH }} />
          {columns.map((key, i) => (
            <col
              key={key}
              ref={(element) => {
                if (element) cols.current.set(key, element);
                else cols.current.delete(key);
              }}
              style={{ width: widths[i] ?? undefined }}
            />
          ))}
        </colgroup>
        <thead>
          <tr>
            <th scope="col" className="sticky top-0 z-20 border-b border-sand bg-ivory p-0">
              <SelectPage rows={rows} selected={view.selected} dispatch={dispatch} />
            </th>
            {columns.map((key) => (
              <ColumnHeader
                key={key}
                column={key}
                sort={view.sort}
                hideLabel={key === "actions" && room !== "wide"}
                className={cn("sticky top-0", key === "company" ? "left-0 z-30" : "z-20")}
                onSort={(sortKey) => dispatch({ type: "sort-by", key: sortKey })}
                onDrag={(column, width) => {
                  const element = cols.current.get(column);
                  if (element) element.style.width = `${width}px`;
                }}
                onResize={(column, width) => dispatch({ type: "resize-column", key: column, width })}
              />
            ))}
          </tr>
        </thead>
        {rows.map((row, index) => {
          const info = discovery?.info(row) ?? null;
          const isOpen = open.has(row.id);
          const selected = view.selected.has(row.id);
          return (
            // One tbody per record, so a row and its details stay together.
            <tbody key={row.id} className="[&:last-child>tr:not([hidden]):last-child>td]:border-b-0">
              <tr className={cn("transition-colors", selected ? "bg-mist" : "bg-white hover:bg-ivory")}>
                <td className="border-b border-sand p-0 align-top">
                  <SelectBox label={TEXT.selectRow(row.company ?? row.id)} checked={selected} onChange={(on) => dispatch({ type: "select", ids: [row.id], on })} />
                </td>
                {columns.map((key) =>
                  key === "company" ? (
                    // Solid, so what scrolls under it doesn't show through.
                    <th key={key} scope="row" className={cn(cell, "sticky left-0 z-10 bg-inherit font-normal wrap-anywhere")}>
                      {content[key](row, index, info)}
                    </th>
                  ) : (
                    <td key={key} className={cn(cell, "min-w-0", RIGHT_ALIGNED.has(key) && "text-right", key === "actions" && "py-2!")}>
                      {content[key](row, index, info)}
                    </td>
                  ),
                )}
              </tr>
              <tr id={`${idPrefix}-${row.id}`} hidden={!isOpen} className="bg-ivory">
                <td colSpan={columns.length + 1} className="border-b border-sand p-0">
                  {isOpen && (
                    <div className="sticky left-0 w-[100cqi] p-3">
                      <RowDetails row={row} info={info} intro={introForCard(intro, row)} />
                    </div>
                  )}
                </td>
              </tr>
            </tbody>
          );
        })}
      </table>
    </div>
  );
}

/** The optional Email and Phone columns: the best one, and how many more. */
function MethodsOf({ row, kind }: { row: TableRow; kind: "email" | "phone" }) {
  const methods = row.methods.filter((method) => method.kind === kind);
  if (methods.length === 0) return <Unknown />;
  return (
    <>
      <Method method={methods[0]} />
      {methods.length > 1 && <span className="text-sm text-muted">{TEXT.more(methods.length - 1)}</span>}
    </>
  );
}

function Fact({ text }: { text: { known: true; value: string } | { known: false } }) {
  return (
    <span className="text-[15px] wrap-anywhere text-ink">
      <Value value={text.known ? text.value : null} />
    </span>
  );
}

/** Phone: the same rows as stacked cards. */
function Cards({ rows, firstIndex, view, dispatch, discovery, controls, intro, open, toggle }: ResultsTableProps & OpenRows) {
  const idPrefix = useId();
  return (
    <div className="flex flex-col gap-1">
      <div className="px-1">
        <SelectPage rows={rows} selected={view.selected} dispatch={dispatch} text={TEXT.selectPage} />
      </div>
      <ol aria-label={TEXT.caption} className="flex flex-col gap-3">
        {rows.map((row, index) => {
          const info = discovery?.info(row) ?? null;
          const isOpen = open.has(row.id);
          const selected = view.selected.has(row.id);
          const detailsId = `${idPrefix}-${row.id}`;
          return (
            <li key={row.id} className={cn("flex min-w-0 flex-col gap-3 rounded-2xl border bg-white p-4 shadow-soft", selected ? "border-navy ring-1 ring-navy" : "border-sand")}>
              <div className="flex items-start justify-between gap-3">
                <div className="flex min-w-0 flex-col items-start gap-0.5">
                  <SelectBox
                    label={TEXT.selectRow(row.company ?? row.id)}
                    checked={selected}
                    onChange={(on) => dispatch({ type: "select", ids: [row.id], on })}
                    text={TEXT.rank(row.rank)}
                  />
                  <h4 className="text-lg leading-snug font-semibold tracking-tight wrap-anywhere text-ink">
                    <Value value={row.company} />
                  </h4>
                  <p className="text-[15px] wrap-anywhere text-muted">
                    <Value value={row.location} />
                  </p>
                  <SameCompany rank={row.sameCompanyAsRank} />
                </div>
                <p className="flex w-16 shrink-0 flex-col items-end text-sm text-muted">
                  {TEXT.score}
                  <span className="text-2xl leading-tight font-semibold tracking-tight text-ink">{row.score}</span>
                  <ScoreBar score={row.score} className="mt-1 w-full" />
                </p>
              </div>
              <ContactCell row={row} onMore={() => !isOpen && toggle(row.id)} />
              {info && (
                <div className="border-t border-sand pt-3">
                  <DiscoveryStatus info={info} company={row.company ?? row.id} onRetry={discovery?.onRetry && (() => discovery.onRetry?.(row))} />
                </div>
              )}
              <div className="border-t border-sand pt-3 text-[15px] text-ink">
                <Reasons reasons={row.row.reasons} />
              </div>
              <div className="border-t border-sand pt-1">
                <DetailsButton row={row} open={isOpen} controls={detailsId} onToggle={() => toggle(row.id)} />
                <div id={detailsId} hidden={!isOpen} className="-mx-2 mt-1 rounded-xl bg-ivory p-2">
                  {isOpen && <RowDetails row={row} info={info} intro={introForCard(intro, row)} />}
                </div>
              </div>
              <RowActions row={row} index={firstIndex + index} rendering="cards" controls={controls} intro={intro} />
            </li>
          );
        })}
      </ol>
    </div>
  );
}
