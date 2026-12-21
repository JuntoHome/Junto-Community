"use client";

import { useId, useState } from "react";
import { buttonClasses } from "@/components/ui/button";
import { Icon } from "@/components/ui/icon";
import { cn } from "@/lib/cn";
import { INTRO_PANEL_TEXT, type PickedIntro } from "../ai";
import { DISCOVERY_TEXT, type IntroContact, type RowDiscovery } from "../discovery";
import type { MappingRow } from "../import/describe-mapping";
import type { ShortlistRow } from "../ranking";
import { MISSING_SEPARATOR } from "../ranking/missing";
import { DiscoveryStatus } from "./discovery/discovery-status";
import { ResultCard, type UseForIntro } from "./discovery/result-card";
import { Lines, PinnedBadge, Reasons, type RowView, rowView, ScoreBar, Unknown, Value } from "./row-view";

// Every string the results table shows. Plain language, no em-dashes.
const TEXT = {
  caption: "Your shortlist",
  columns: {
    select: DISCOVERY_TEXT.tickColumn,
    rank: "Rank",
    company: "Company",
    person: "Person",
    contact: "Contact",
    score: "Score",
    why: "Why",
    missing: "Missing",
    actions: "Actions",
  },
  none: "None",
  /** "Rank 1" on a card. */
  rank: (rank: number) => `Rank ${rank}`,
  pin: "Pin",
  unpin: "Unpin",
  omit: "Omit",
  details: "Details",
} as const;

/** The pin and omit buttons' handlers and refs, from the Results step. */
export type RowControls = {
  /** Registers a Pin or Omit button, so the Results step can move focus to it. */
  buttonRef: (view: ResultsView, action: "pin" | "omit", recordId: string) => (element: HTMLButtonElement | null) => void;
  onPin: (view: ResultsView, row: ShortlistRow, index: number) => void;
  onOmit: (view: ResultsView, row: ShortlistRow, index: number) => void;
};

/**
 * The Draft intro buttons' handler (TR-49), from the Results step. Given only when the AI is on,
 * so with the AI off no button is shown. `opener` is the button pressed, for focus to return to.
 */
export type IntroControls = {
  onDraft: (recordId: string, picked: Extract<PickedIntro, { ok: true }>, opener: HTMLButtonElement) => void;
  /** "Use for intro draft" on a result card (TR-67): the intro panel for `row`, addressed to `contact`. */
  onUseContact: (row: ShortlistRow, contact: IntroContact, opener: HTMLButtonElement) => void;
  /**
   * The session's AI limit is reached (TR-51): every Draft intro is disabled, described by the
   * limit message the Results step shows once, with this id.
   */
  limitMessageId: string | null;
};

/**
 * Find contacts (TR-66), from the Results step. Given only when discovery is on, so with it off
 * there are no tick boxes and no statuses, and the table is exactly as before.
 */
export type DiscoveryRowControls = {
  /** `rowDiscovery()` for one row: its tick, whether it can be ticked, its status and result. */
  view: (row: ShortlistRow) => RowDiscovery;
  onToggle: (row: ShortlistRow) => void;
  /** Try again or Search again (`RowDiscovery.retry`): ticks the row and opens the confirm box. */
  onRetry: (row: ShortlistRow) => void;
  /** A run is going or the confirm box is open: no tick box can change. */
  locked: boolean;
};

/** The two renderings of the shortlist. Only one is visible at a time. */
export type ResultsView = "table" | "cards";

function Missing({ missing }: { missing: readonly string[] }) {
  return missing.length === 0 ? <>{TEXT.none}</> : <>{missing.join(MISSING_SEPARATOR)}</>;
}

/**
 * A row's Details: Contact and Missing, which have no column (TR-36), the extra items that have a
 * value, then where the row is in the file. The same in the table and on a card.
 */
function DetailsContent({
  view,
  intro,
}: {
  view: RowView;
  /** Shows Draft intro under the details (the table's Details, TR-49). */
  intro?: IntroControls;
}) {
  return (
    <div className="flex flex-col gap-3">
      <dl className="grid gap-x-6 gap-y-2 sm:grid-cols-[auto_1fr]">
        <dt className="font-semibold text-navy">{TEXT.columns.contact}</dt>
        <dd className="min-w-0 wrap-anywhere text-ink">
          <Lines lines={view.contact} fallback={<Unknown />} />
        </dd>
        <dt className="font-semibold text-navy">{TEXT.columns.missing}</dt>
        <dd className="min-w-0 wrap-break-word text-ink">
          <Missing missing={view.missing} />
        </dd>
        {view.details.map((item) => (
          <div key={item.label} className="contents">
            <dt className="font-semibold text-navy">{item.label}</dt>
            <dd className="min-w-0 wrap-break-word text-ink">
              <Lines lines={item.lines} fallback={null} />
            </dd>
          </div>
        ))}
      </dl>
      <ul className="flex flex-col gap-1 text-muted">
        {view.source.map((line) => (
          <li key={line}>{line}</li>
        ))}
      </ul>
      {intro && (
        <div className="flex">
          <DraftIntroButton view={view} intro={intro} />
        </div>
      )}
    </div>
  );
}

/**
 * A row's buttons: small, two by two (in one row from 1696px up), so a row is as tall as its
 * reasons. Taller on a touch screen.
 */
const action =
  "inline-flex min-h-9 w-full min-w-0 3xl:w-auto 3xl:px-2.5 cursor-pointer items-center justify-center rounded-lg border border-sand bg-white px-2 text-center text-sm leading-tight font-semibold text-navy transition-colors hover:border-navy hover:bg-mist disabled:cursor-not-allowed disabled:opacity-60 max-md:min-h-11 pointer-coarse:min-h-11";

/** "Use for intro draft" on one row's result card (TR-67), when the AI is on. */
function introForCard(intro: IntroControls | undefined, row: ShortlistRow): UseForIntro | undefined {
  return intro && { onUse: (contact, opener) => intro.onUseContact(row, contact, opener), disabledBy: intro.limitMessageId };
}

/**
 * Draft intro (TR-49) for one row. With no company name in the file there is nothing to
 * introduce: the button is disabled, with the reason as visible text linked by `aria-describedby`.
 * `compact` is one of a row's small buttons; otherwise it is the button in a row's Details.
 */
function DraftIntroButton({ view, intro, compact = false }: { view: RowView; intro: IntroControls; compact?: boolean }) {
  const reasonId = useId();
  const picked = view.intro;
  const classes = compact ? action : buttonClasses("outline", "sm", "cursor-pointer px-4");
  if (!picked.ok) {
    return (
      <div className={cn("flex min-w-0 flex-col gap-1", compact && "col-span-2")}>
        <button type="button" disabled aria-describedby={reasonId} className={classes}>
          {INTRO_PANEL_TEXT.draftIntro}
          <span className="sr-only"> {view.id}</span>
        </button>
        <p id={reasonId} className="text-sm text-muted">
          {INTRO_PANEL_TEXT.noCompany}
        </p>
      </div>
    );
  }
  if (intro.limitMessageId) {
    return (
      <button type="button" disabled aria-describedby={intro.limitMessageId} className={classes}>
        {INTRO_PANEL_TEXT.draftIntro}
        <span className="sr-only"> {view.id}</span>
      </button>
    );
  }
  return (
    <button type="button" onClick={(event) => intro.onDraft(view.id, picked, event.currentTarget)} className={classes}>
      {INTRO_PANEL_TEXT.draftIntro}
      <span className="sr-only"> {view.id}</span>
    </button>
  );
}

/**
 * A row's Find contacts tick box (TR-66), named for its company ("Select Saguaro Metal Works for
 * Find contacts"). A row with no company can't be ticked: disabled, with the reason. The label is
 * at least 44 px square, so it is easy to hit. `withText` adds visible words (the phone cards).
 */
function TickBox({
  view,
  row,
  info,
  discovery,
  withText = false,
}: {
  view: RowView;
  row: ShortlistRow;
  info: RowDiscovery;
  discovery: DiscoveryRowControls;
  withText?: boolean;
}) {
  const reasonId = useId();
  return (
    <label
      className={cn(
        "inline-flex min-h-11 cursor-pointer items-center gap-2 has-disabled:cursor-not-allowed",
        withText ? "text-[15px] font-semibold text-navy has-disabled:text-muted" : "min-w-11 justify-center",
      )}
    >
      <input
        type="checkbox"
        checked={info.ticked}
        disabled={!info.canTick || discovery.locked}
        onChange={() => discovery.onToggle(row)}
        aria-label={DISCOVERY_TEXT.tickLabel(view.company ?? view.id)}
        aria-describedby={info.canTick ? undefined : reasonId}
        className="size-5 shrink-0 cursor-pointer accent-navy disabled:cursor-not-allowed"
      />
      {withText && <span aria-hidden="true">{DISCOVERY_TEXT.tickColumn}</span>}
      {!info.canTick && (
        <span id={reasonId} className="sr-only">
          {DISCOVERY_TEXT.noCompany}
        </span>
      )}
    </label>
  );
}

/**
 * Try again (a failed row) or Search again (an incomplete or unsearched result), beside the status:
 * ticks the row and opens the confirm box, so the user sees what is sent and what it costs first.
 * Not shown while a run is going or the confirm box is open.
 */
function RetryButton({ label, company, onRetry }: { label: string; company: string; onRetry: () => void }) {
  return (
    <button type="button" onClick={onRetry} className={resultToggle}>
      <Icon name="search" size={15} className="shrink-0" />
      {label}
      <span className="sr-only"> {company}</span>
    </button>
  );
}

/** A link-like button under a row's status that shows or hides its result card. */
const resultToggle =
  "inline-flex min-h-9 cursor-pointer items-center gap-1 rounded-lg px-2 -ml-2 text-[15px] font-semibold text-navy underline-offset-2 transition-colors hover:bg-mist hover:underline max-md:min-h-11";

function PinOmitButtons({
  view,
  row,
  index,
  rendering,
  controls,
}: {
  view: RowView;
  row: ShortlistRow;
  index: number;
  rendering: ResultsView;
  controls: RowControls;
}) {
  return (
    <>
      <button
        ref={controls.buttonRef(rendering, "pin", view.id)}
        type="button"
        onClick={() => controls.onPin(rendering, row, index)}
        className={action}
      >
        {view.pinned ? TEXT.unpin : TEXT.pin}
        <span className="sr-only"> {view.id}</span>
      </button>
      <button
        ref={controls.buttonRef(rendering, "omit", view.id)}
        type="button"
        onClick={() => controls.onOmit(rendering, row, index)}
        className={action}
      >
        {TEXT.omit}
        <span className="sr-only"> {view.id}</span>
      </button>
    </>
  );
}

/**
 * The table's columns, in order, with their widths for the fixed table layout (TR-36). The fixed
 * layout makes the table keep to its box: one long value wraps instead of widening it. Company
 * holds the location too, and Person the name and title; Contact and Missing are in each row's
 * Details. Below 1280px there is no Person column: the person is in the Company cell. Why has no
 * width, so it gets the rest: the most of any column.
 *
 * The table's `min-w-168` (672px) keeps Why at least 160px wide without Person. The box is wider
 * than that from 768px up, so the table fits without sideways scrolling.
 */
/** A column only from 1280px up. */
const WIDE_ONLY = "max-xl:hidden";

const TABLE_COLUMNS = [
  { key: "rank", width: "w-16" },
  { key: "company", width: "w-42 3xl:w-60" },
  { key: "person", width: "w-36 3xl:w-44" },
  { key: "score", width: "w-18" },
  { key: "why", width: "" },
  { key: "actions", width: "w-52 3xl:w-80" },
] as const satisfies readonly { key: keyof typeof TEXT.columns; width: string }[];

/**
 * With Find contacts on (TR-66): the tick box column first, 44px, and Company and Person 16px
 * narrower each, so Why keeps at least 160px at 1280px (174px; 320px at 1440px).
 *
 * From 1696px up (`3xl`, globals.css) the box is at its widest (about 1240px), enough to give
 * Company, Person and Actions more room: names stay on one line and a row's buttons sit in one
 * row, so rows are shorter. Why keeps about 330px, so a reason still fits on one line. Below
 * that, Why needs the room more.
 */
const COLUMNS_WITH_TICKS = [
  { key: "select", width: "w-11" },
  { key: "rank", width: "w-16" },
  { key: "company", width: "w-38 3xl:w-56" },
  { key: "person", width: "w-32 3xl:w-40" },
  { key: "score", width: "w-18" },
  { key: "why", width: "" },
  { key: "actions", width: "w-52 3xl:w-80" },
] as const satisfies readonly { key: keyof typeof TEXT.columns; width: string }[];

const th = "px-3 py-2.5 text-[13px] font-bold tracking-[0.08em] text-muted uppercase";
const td = "px-3 py-2.5 align-top";

/**
 * The shortlist (TR-22): a table from `md` up and stacked cards below it, both built from the
 * same `rowView()`, so they always show the same data. Both are rendered; CSS hides one, and a
 * hidden one (`display: none`) is left out of the accessibility tree.
 *
 * Each row has Details, Pin (or Unpin) and Omit. In the table Details opens a row under it; on
 * a card it is a `<details>`. With the AI on (`intro` given), each row also has Draft intro
 * (TR-49): in the table's Actions column and its Details, and on each card. Values are plain text: no `mailto:` or web links, so nothing from
 * the spreadsheet becomes a link. Reasons are shown exactly as ranking wrote them.
 */
export function ResultsTable({
  rows,
  mapping,
  controls,
  intro,
  discovery,
}: {
  rows: readonly ShortlistRow[];
  /** `describeMapping()` for the loaded file, for the Missing column. */
  mapping: readonly MappingRow[];
  controls: RowControls;
  /** Draft intro (TR-49). Left out when the AI is off, so no button is shown. */
  intro?: IntroControls;
  /** Find contacts (TR-66). Left out when discovery is off, so the table is as before. */
  discovery?: DiscoveryRowControls;
}) {
  const views = rows.map((row) => rowView(row, mapping));
  const found = discovery ? rows.map((row) => discovery.view(row)) : null;
  const columns = discovery ? COLUMNS_WITH_TICKS : TABLE_COLUMNS;
  const idPrefix = useId();
  // Record IDs of the table rows whose Details are open.
  const [open, setOpen] = useState<ReadonlySet<string>>(() => new Set());
  // Record IDs of the table rows whose result card is open (TR-66).
  const [openResults, setOpenResults] = useState<ReadonlySet<string>>(() => new Set());
  const captionId = `${idPrefix}-caption`;

  function flip(set: typeof setOpen, id: string) {
    set((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }
  const toggle = (id: string) => flip(setOpen, id);

  return (
    <>
      {/*
        Desktop: a table that fits its box (see TABLE_COLUMNS) and otherwise scrolls inside it, so it
        never widens the page.
        `relative` keeps the buttons' screen reader text (absolutely positioned) inside the box,
        so it can't widen the page.
      */}
      <div
        role="region"
        aria-labelledby={captionId}
        tabIndex={0}
        className="relative hidden overflow-x-auto rounded-2xl border border-sand bg-white [contain:inline-size] md:block"
      >
        <table className={cn("w-full table-fixed text-left text-base", discovery ? "min-w-176" : "min-w-168")}>
          <caption id={captionId} className="sr-only">
            {TEXT.caption}
          </caption>
          <colgroup>
            {columns.map((column) => (
              <col key={column.key} className={cn(column.width, column.key === "person" && WIDE_ONLY)} />
            ))}
          </colgroup>
          <thead className="border-b border-sand bg-ivory">
            <tr>
              {columns.map((column) => (
                <th key={column.key} scope="col" className={cn(th, column.key === "person" && WIDE_ONLY)}>
                  {column.key === "select" ? <span className="sr-only">{TEXT.columns.select}</span> : TEXT.columns[column.key]}
                </th>
              ))}
            </tr>
          </thead>
          {views.map((view, index) => {
            const row = rows[index];
            const detailsId = `${idPrefix}-details-${index}`;
            const resultId = `${idPrefix}-result-${index}`;
            const isOpen = open.has(view.id);
            const info = found?.[index];
            const resultOpen = openResults.has(view.id);
            return (
              // One tbody per record, so a row, its Details and its result stay together.
              <tbody key={view.id} className="border-b border-sand last:border-b-0">
                <tr className="transition-colors hover:bg-panel">
                  {discovery && info && (
                    <td className="py-1.5 pl-1 align-top">
                      <TickBox view={view} row={row} info={info} discovery={discovery} />
                    </td>
                  )}
                  <td className={`${td} text-lg font-semibold tracking-tight text-navy`}>{view.rank}</td>
                  <th scope="row" className={`${td} font-normal wrap-anywhere`}>
                    <span className="block font-semibold text-navy">
                      <Value value={view.company} />
                    </span>
                    <span className="mt-0.5 block text-[15px] text-muted">
                      <Value value={view.location} />
                    </span>
                    <span className="mt-1 block text-[15px] xl:hidden">
                      <span className="block text-ink">
                        <Value value={view.name} />
                      </span>
                      <span className="block text-muted">
                        <Value value={view.title} />
                      </span>
                    </span>
                    {view.pinned && (
                      <span className="mt-1.5 block">
                        <PinnedBadge />
                      </span>
                    )}
                    {info?.status && (
                      // The status and View result share a line when the cell is wide enough.
                      <span className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1">
                        <DiscoveryStatus status={info.status} />
                        {info.retry && discovery && !discovery.locked && (
                          <RetryButton label={info.retry} company={view.company ?? view.id} onRetry={() => discovery.onRetry(row)} />
                        )}
                        {info.result && (
                          <button
                            type="button"
                            onClick={() => flip(setOpenResults, view.id)}
                            aria-expanded={resultOpen}
                            aria-controls={resultId}
                            className={resultToggle}
                          >
                            {resultOpen ? DISCOVERY_TEXT.hideResult : DISCOVERY_TEXT.viewResult}
                            <span className="sr-only"> {view.company ?? view.id}</span>
                            <Icon
                              name="chevronDown"
                              size={16}
                              className={cn("shrink-0 transition-transform motion-reduce:transition-none", resultOpen && "rotate-180")}
                            />
                          </button>
                        )}
                      </span>
                    )}
                  </th>
                  <td className={cn(td, "text-[15px] wrap-anywhere", WIDE_ONLY)}>
                    <span className="block text-ink">
                      <Value value={view.name} />
                    </span>
                    <span className="mt-0.5 block text-muted">
                      <Value value={view.title} />
                    </span>
                  </td>
                  <td className={`${td} font-semibold text-ink`}>
                    {view.score}
                    <ScoreBar score={view.score} className="mt-1.5" />
                  </td>
                  <td className={`${td} text-[15px] text-ink`}>
                    <Reasons reasons={view.reasons} />
                  </td>
                  <td className={td}>
                    <div className="grid grid-cols-2 gap-2 3xl:flex 3xl:flex-wrap 3xl:gap-1.5">
                      <button
                        type="button"
                        onClick={() => toggle(view.id)}
                        aria-expanded={isOpen}
                        aria-controls={detailsId}
                        className={action}
                      >
                        {TEXT.details}
                        <span className="sr-only"> {view.id}</span>
                      </button>
                      {intro && <DraftIntroButton view={view} intro={intro} compact />}
                      <PinOmitButtons view={view} row={row} index={index} rendering="table" controls={controls} />
                    </div>
                  </td>
                </tr>
                <tr id={detailsId} hidden={!isOpen} className="bg-ivory">
                  <td colSpan={columns.length} className="px-3 py-3">
                    {/* Sticky, so it shows at the box's left edge even when the table is scrolled sideways. */}
                    <div className="sticky left-3 max-w-xl">
                      <DetailsContent view={view} intro={intro} />
                    </div>
                  </td>
                </tr>
                {info?.result && (
                  <tr id={resultId} hidden={!resultOpen} className="bg-ivory">
                    <td colSpan={columns.length} className="px-3 py-3">
                      <div className="sticky left-3">
                        <ResultCard company={view.company ?? view.id} view={info.result} intro={introForCard(intro, row)} />
                      </div>
                    </td>
                  </tr>
                )}
              </tbody>
            );
          })}
        </table>
      </div>

      {/* Phone: the same rows as stacked cards. */}
      <ol aria-label={TEXT.caption} className="flex flex-col gap-3 md:hidden">
        {views.map((view, index) => {
          const info = found?.[index];
          return (
            <li key={view.id} className="flex min-w-0 flex-col gap-3 rounded-2xl border border-sand bg-white p-4">
              {discovery && info && (
                <div className="-my-2 border-b border-sand pb-1">
                  <TickBox view={view} row={rows[index]} info={info} discovery={discovery} withText />
                </div>
              )}
              <div className="flex items-start justify-between gap-3">
                <div className="flex min-w-0 flex-col gap-0.5">
                  <div className="flex flex-wrap items-center gap-2 text-sm text-muted">
                    <span>{TEXT.rank(view.rank)}</span>
                    {view.pinned && <PinnedBadge />}
                  </div>
                  <h4 className="text-lg leading-snug font-semibold tracking-tight wrap-anywhere text-navy">
                    <Value value={view.company} />
                  </h4>
                  <p className="text-[15px] wrap-anywhere text-muted">
                    <Value value={view.location} />
                  </p>
                </div>
                <p className="flex w-16 shrink-0 flex-col items-end text-sm text-muted">
                  {TEXT.columns.score}
                  <span className="text-2xl leading-tight font-semibold tracking-tight text-navy">{view.score}</span>
                  <ScoreBar score={view.score} className="mt-1 w-full" />
                </p>
              </div>
              <p className="text-[15px] wrap-anywhere text-ink">
                <Value value={view.name} />
                <span className="block text-muted">
                  <Value value={view.title} />
                </span>
              </p>
              {info?.status && (
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                  <DiscoveryStatus status={info.status} />
                  {info.retry && discovery && !discovery.locked && (
                    <RetryButton label={info.retry} company={view.company ?? view.id} onRetry={() => discovery.onRetry(rows[index])} />
                  )}
                </div>
              )}
              {info?.result && (
                <details className="rounded-lg border border-sand">
                  <summary className="cursor-pointer px-3 py-2.5 text-[15px] font-semibold text-navy">
                    {DISCOVERY_TEXT.viewResult}
                    <span className="sr-only"> {view.company ?? view.id}</span>
                  </summary>
                  <div className="border-t border-sand bg-ivory p-2">
                    <ResultCard company={view.company ?? view.id} view={info.result} intro={introForCard(intro, rows[index])} />
                  </div>
                </details>
              )}
              <div className="border-t border-sand pt-3 text-[15px] text-ink">
                <Reasons reasons={view.reasons} />
              </div>
              <details className="rounded-lg border border-sand">
                <summary className="cursor-pointer px-3 py-2.5 text-[15px] font-semibold text-navy">
                  {TEXT.details}
                  <span className="sr-only"> {view.id}</span>
                </summary>
                <div className="border-t border-sand bg-ivory px-3 py-3 text-[15px]">
                  <DetailsContent view={view} />
                </div>
              </details>
              <div className={cn("grid gap-2", intro ? "grid-cols-3" : "grid-cols-2")}>
                <PinOmitButtons view={view} row={rows[index]} index={index} rendering="cards" controls={controls} />
                {intro && <DraftIntroButton view={view} intro={intro} compact />}
              </div>
            </li>
          );
        })}
      </ol>
    </>
  );
}
