"use client";

import { useId, useState } from "react";
import { Icon, type IconName } from "@/components/ui/icon";
import { cn } from "@/lib/cn";
import { INTRO_PANEL_TEXT, type PickedIntro } from "../ai";
import { DISCOVERY_TEXT, type IntroContact, type RowDiscovery } from "../discovery";
import type { ShortlistRow } from "../ranking";
import { DiscoveryStatus } from "./discovery/discovery-status";
import { ResultCard, type UseForIntro } from "./discovery/result-card";
import { PinnedBadge, Reasons, type RowView, rowView, ScoreBar, Value } from "./row-view";

// Every string the results table shows. Plain language, no em-dashes.
const TEXT = {
  caption: "Your shortlist",
  columns: {
    select: DISCOVERY_TEXT.tickColumn,
    rank: "Rank",
    company: "Company",
    person: "Person",
    score: "Score",
    why: "Why",
    actions: "Actions",
  },
  /** "Rank 1" on a card. */
  rank: (rank: number) => `Rank ${rank}`,
  pin: "Pin",
  unpin: "Unpin",
  omit: "Omit",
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

/** "Use for intro draft" on one row's result card (TR-67), when the AI is on. */
function introForCard(intro: IntroControls | undefined, row: ShortlistRow): UseForIntro | undefined {
  return intro && { onUse: (contact, opener) => intro.onUseContact(row, contact, opener), disabledBy: intro.limitMessageId };
}

/**
 * One row action (Pin, Omit, Draft intro). In the table it is a 44px icon button whose name is in
 * screen reader text and shows as a tooltip on hover and focus; on a card the words show beside the
 * icon, since a touch screen has no hover. `blockedBy` makes it `aria-disabled` (still focusable, so
 * the tooltip and the reason can be reached) and describes it by that element.
 */
function RowAction({
  icon,
  label,
  recordId,
  onClick,
  buttonRef,
  active = false,
  blockedBy,
  tooltip,
  withText,
}: {
  icon: IconName;
  label: string;
  recordId: string;
  onClick: (opener: HTMLButtonElement) => void;
  buttonRef?: (element: HTMLButtonElement | null) => void;
  /** Pinned: filled navy, so a pinned row's button stands out. */
  active?: boolean;
  blockedBy?: string;
  /** The tooltip's text when it isn't `label` (the reason a button is blocked). */
  tooltip?: string;
  withText: boolean;
}) {
  return (
    <span className={cn("group/action relative", withText ? "flex" : "inline-flex")}>
      <button
        ref={buttonRef}
        type="button"
        onClick={(event) => {
          if (!blockedBy) onClick(event.currentTarget);
        }}
        aria-disabled={blockedBy ? true : undefined}
        aria-describedby={blockedBy}
        className={cn(
          "inline-flex min-h-11 min-w-11 cursor-pointer items-center justify-center gap-2 rounded-lg border text-[15px] font-semibold transition-colors",
          "aria-disabled:cursor-not-allowed aria-disabled:opacity-50",
          active
            ? "border-navy bg-navy text-white hover:bg-navy-deep"
            : "border-sand bg-white text-navy hover:border-navy hover:bg-mist aria-disabled:hover:border-sand aria-disabled:hover:bg-white",
          withText && "w-full px-3",
        )}
      >
        <Icon name={icon} size={18} className="shrink-0" />
        <span className={withText ? undefined : "sr-only"}>{label}</span>
        <span className="sr-only"> {recordId}</span>
      </button>
      {!withText && (
        <span
          aria-hidden="true"
          className="pointer-events-none absolute right-0 bottom-full z-10 mb-2 w-max max-w-56 rounded-md bg-navy-deep px-2 py-1 text-[13px] leading-snug font-semibold text-white opacity-0 shadow-sm transition-opacity group-focus-within/action:opacity-100 group-hover/action:opacity-100 motion-reduce:transition-none"
        >
          {tooltip ?? label}
        </span>
      )}
    </span>
  );
}

/**
 * Pin (or Unpin), Omit and, with the AI on, Draft intro, for one row in the table or on a card.
 * Draft intro is blocked when the row has no company name (the reason, screen reader text in the
 * table and visible on a card) or the session's AI limit is reached (the Results step's message).
 */
function RowActions({
  view,
  row,
  index,
  rendering,
  controls,
  intro,
}: {
  view: RowView;
  row: ShortlistRow;
  /** The row's place in the whole shortlist, not in the page, for where focus goes next. */
  index: number;
  rendering: ResultsView;
  controls: RowControls;
  intro?: IntroControls;
}) {
  const reasonId = useId();
  const withText = rendering === "cards";
  const picked = view.intro;
  return (
    <>
      <div className={withText ? cn("grid gap-2", intro ? "grid-cols-3" : "grid-cols-2") : "flex flex-wrap justify-end gap-2"}>
        <RowAction
          icon="pushpin"
          label={view.pinned ? TEXT.unpin : TEXT.pin}
          recordId={view.id}
          active={view.pinned}
          buttonRef={controls.buttonRef(rendering, "pin", view.id)}
          onClick={() => controls.onPin(rendering, row, index)}
          withText={withText}
        />
        <RowAction
          icon="close"
          label={TEXT.omit}
          recordId={view.id}
          buttonRef={controls.buttonRef(rendering, "omit", view.id)}
          onClick={() => controls.onOmit(rendering, row, index)}
          withText={withText}
        />
        {intro && (
          <RowAction
            icon="mail"
            label={INTRO_PANEL_TEXT.draftIntro}
            recordId={view.id}
            blockedBy={!picked.ok ? reasonId : (intro.limitMessageId ?? undefined)}
            tooltip={!picked.ok ? INTRO_PANEL_TEXT.noCompany : undefined}
            onClick={(opener) => {
              if (picked.ok) intro.onDraft(view.id, picked, opener);
            }}
            withText={withText}
          />
        )}
      </div>
      {intro && !picked.ok && (
        <p id={reasonId} className={withText ? "text-sm text-muted" : "sr-only"}>
          {INTRO_PANEL_TEXT.noCompany}
        </p>
      )}
    </>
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

/**
 * The table's columns, in order, with their widths for the fixed table layout (TR-36). The fixed
 * layout makes the table keep to its box: one long value wraps instead of widening it. Company
 * holds the location too, and Person the name and title. Below 1280px there is no Person column: the person is in the Company cell. Why has no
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
  { key: "actions", width: "w-44" },
] as const satisfies readonly { key: keyof typeof TEXT.columns; width: string }[];

/**
 * With Find contacts on (TR-66): the tick box column first, 44px, and Company and Person 16px
 * narrower each, so Why keeps at least 160px at 1280px (174px; 320px at 1440px).
 *
 * From 1696px up (`3xl`, globals.css) the box is at its widest (about 1240px), enough to give
 * Company and Person more room: names stay on one line, so rows are shorter. Below that, Why
 * needs the room more. Actions holds three 44px icon buttons in one row at every width.
 */
const COLUMNS_WITH_TICKS = [
  { key: "select", width: "w-11" },
  { key: "rank", width: "w-16" },
  { key: "company", width: "w-38 3xl:w-56" },
  { key: "person", width: "w-32 3xl:w-40" },
  { key: "score", width: "w-18" },
  { key: "why", width: "" },
  { key: "actions", width: "w-44" },
] as const satisfies readonly { key: keyof typeof TEXT.columns; width: string }[];

/** Numbers (Rank, Score) are right-aligned, and so are the row buttons; text is left-aligned. */
const RIGHT_ALIGNED: ReadonlySet<string> = new Set(["rank", "score", "actions"]);

const th = "px-3 py-2.5 text-[13px] font-bold tracking-[0.08em] text-muted uppercase";
const td = "px-3 py-2.5 align-top";

/**
 * The shortlist (TR-22): a table from `md` up and stacked cards below it, both built from the
 * same `rowView()`, so they always show the same data. Both are rendered; CSS hides one, and a
 * hidden one (`display: none`) is left out of the accessibility tree.
 *
 * Each row has Pin (or Unpin) and Omit. With the AI on (`intro` given), each row also has Draft
 * intro (TR-49): in the table's Actions column and on each card. Contact, Missing and the row's
 * place in the file are in the Excel export only (the Details button was removed on 2026-12-22). Values are plain text: no `mailto:` or web links, so nothing from
 * the spreadsheet becomes a link. Reasons are shown exactly as ranking wrote them.
 */
export function ResultsTable({
  rows,
  firstIndex = 0,
  controls,
  intro,
  discovery,
}: {
  /** The rows to show: one page of the shortlist. */
  rows: readonly ShortlistRow[];
  /** Where `rows` starts in the whole shortlist, so Pin and Omit report the row's real place. */
  firstIndex?: number;
  controls: RowControls;
  /** Draft intro (TR-49). Left out when the AI is off, so no button is shown. */
  intro?: IntroControls;
  /** Find contacts (TR-66). Left out when discovery is off, so the table is as before. */
  discovery?: DiscoveryRowControls;
}) {
  const views = rows.map((row) => rowView(row));
  const found = discovery ? rows.map((row) => discovery.view(row)) : null;
  const columns = discovery ? COLUMNS_WITH_TICKS : TABLE_COLUMNS;
  const idPrefix = useId();
  // Record IDs of the table rows whose result card is open (TR-66).
  const [openResults, setOpenResults] = useState<ReadonlySet<string>>(() => new Set());
  const captionId = `${idPrefix}-caption`;

  function flip(set: typeof setOpenResults, id: string) {
    set((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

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
                <th
                  key={column.key}
                  scope="col"
                  className={cn(th, column.key === "person" && WIDE_ONLY, RIGHT_ALIGNED.has(column.key) && "text-right")}
                >
                  {column.key === "select" ? <span className="sr-only">{TEXT.columns.select}</span> : TEXT.columns[column.key]}
                </th>
              ))}
            </tr>
          </thead>
          {views.map((view, index) => {
            const row = rows[index];
            const resultId = `${idPrefix}-result-${index}`;
            const info = found?.[index];
            const resultOpen = openResults.has(view.id);
            return (
              // One tbody per record, so a row and its result stay together.
              <tbody key={view.id} className="border-b border-sand last:border-b-0">
                {/* A row ticked for Find contacts is highlighted, so the selection is easy to see. */}
                <tr className={cn("transition-colors", info?.ticked ? "bg-mist" : "hover:bg-panel")}>
                  {discovery && info && (
                    <td className="py-1.5 pl-1 align-top">
                      <TickBox view={view} row={row} info={info} discovery={discovery} />
                    </td>
                  )}
                  <td className={`${td} text-right text-lg font-semibold tracking-tight text-navy tabular-nums`}>{view.rank}</td>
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
                  <td className={`${td} text-right font-semibold text-ink tabular-nums`}>
                    {view.score}
                    <ScoreBar score={view.score} className="mt-1.5" />
                  </td>
                  <td className={`${td} text-[15px] text-ink`}>
                    <Reasons reasons={view.reasons} />
                  </td>
                  <td className={td}>
                    <RowActions view={view} row={row} index={firstIndex + index} rendering="table" controls={controls} intro={intro} />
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
            <li
              key={view.id}
              className={cn(
                "flex min-w-0 flex-col gap-3 rounded-2xl border bg-white p-4",
                found?.[index]?.ticked ? "border-navy ring-1 ring-navy" : "border-sand",
              )}
            >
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
              <RowActions view={view} row={rows[index]} index={firstIndex + index} rendering="cards" controls={controls} intro={intro} />
            </li>
          );
        })}
      </ol>
    </>
  );
}
