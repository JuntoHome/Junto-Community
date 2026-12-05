"use client";

import type { Ref, RefObject } from "react";
import { buttonClasses } from "@/components/ui/button";
import { Icon } from "@/components/ui/icon";
import { cn } from "@/lib/cn";
import { APP_LABELS, PROPOSAL_TEXT } from "../../ai";
import { briefChips, type ChipGroup } from "../../criteria/chips";
import type { SearchBrief } from "../../criteria/schema";
import { SwitchLink } from "../criteria-chooser";
import { formatCount } from "../match-count";
import { ChipGroups } from "./chip-groups";

// Plain language, no em-dashes.
export const DOCK_TEXT = {
  soFar: `${APP_LABELS.search} so far`,
  ready: `${APP_LABELS.search} is ready`,
  matches: (count: string, total: string) => `${count} of ${total} businesses match`,
  ofTotal: (total: string) => `of ${total} businesses match`,
  matchHelp: "Must-haves narrow this number. Preferences only change the order.",
  /** Fewer businesses match than the list size asks for (QA 2026-12-02: a third of chats, with nothing said). */
  fewer: (count: string, size: string) =>
    `Only ${count} match your must-haves, fewer than the ${size} you asked for. To get more, remove a must-have with ×, or say in the chat which one to make a preference.`,
  /** The bar's short form, shown at every width so it is never missed. */
  fewerShort: (count: string) => `Only ${count} match`,
  none: "No businesses match all your must-haves. Remove one with ×, or say in the chat which one to make a preference.",
  review: "Review",
  hide: "Hide",
  reviewHeading: { ready: `${APP_LABELS.search} is ready`, soFar: `${APP_LABELS.search} so far` },
  readyHelp: "Check it, then confirm. Nothing is ranked until you do.",
  soFarHelp: "Keep chatting to add to it, or remove anything with the ×.",
} as const;

/** The groups the bar shows as small chips. The goal shows only when nothing else is set yet. */
const BAR_GROUPS: readonly ChipGroup[] = ["mustHaves", "preferences", "exclusions"];

/** The bar's small chips, in the panel's colors: must-haves solid, preferences outlined, leave-outs red. */
const BAR_CHIP: Partial<Record<ChipGroup, string>> = {
  goal: "border-mist bg-mist text-ink",
  mustHaves: "border-navy bg-navy text-white",
  preferences: "border-navy/30 bg-white text-ink",
  exclusions: "border-red-200 bg-red-50 text-red-800",
};

/** What the bar and the review card both show about the search. */
export type SearchState = {
  brief: SearchBrief;
  /** The AI has finished asking and there is something to confirm. */
  ready: boolean;
  /** The proposal has at least one must-have or preference. */
  canConfirm: boolean;
  matching: number;
  total: number;
};

/**
 * "Your search" bar, just above the message box (Chat first layout): the criteria the AI has
 * built. A title ("Your search is ready" with a gold tick, or "Your search so far" while a later
 * change is being worked out), how many businesses match, the criteria as small chips on one line
 * (what doesn't fit fades out), Review (opens the review card in the conversation) and Confirm and
 * rank once there is something to confirm. The chat renders it from the first time the search is
 * ready, so the conversation comes first; it rises into view once, then updates in place.
 */
export function SearchBar({
  search,
  reviewOpen,
  onToggleReview,
  onConfirm,
  reviewId,
}: {
  search: SearchState;
  reviewOpen: boolean;
  onToggleReview: () => void;
  onConfirm: () => void;
  /** The review card's id, for `aria-controls`. */
  reviewId: string;
}) {
  const { brief, ready, canConfirm, matching, total } = search;
  const groups = briefChips(brief);
  const chipsOf = (wanted: readonly ChipGroup[]) =>
    groups.filter(({ group }) => wanted.includes(group)).flatMap(({ group, chips }) => chips.map((chip) => ({ group, chip })));
  const barChips = chipsOf(BAR_GROUPS);
  const shown = barChips.length > 0 ? barChips : chipsOf(["goal"]);

  return (
    <section
      aria-label={ready ? DOCK_TEXT.ready : DOCK_TEXT.soFar}
      className={cn(
        "flex flex-wrap items-center gap-x-3 gap-y-2 rounded-2xl border bg-white px-3.5 py-2.5 shadow-sm transition-colors motion-safe:animate-rise",
        ready ? "border-gold/60 ring-2 ring-gold/15" : "border-sand/80",
      )}
    >
      <span
        aria-hidden="true"
        className={cn("flex size-8 shrink-0 items-center justify-center rounded-lg", ready ? "bg-gold text-white" : "bg-sage text-green")}
      >
        <Icon name={ready ? "check" : "filter"} size={16} />
      </span>
      {/* At least 10rem wide, so on a narrow screen the buttons move to their own line instead of squeezing the title. */}
      <div className="min-w-40 flex-1">
        <p className="text-sm font-semibold text-navy">
          {ready ? DOCK_TEXT.ready : DOCK_TEXT.soFar}
          {/* Fewer matches than the list size: said here at every width, in full on the review card. */}
          {matching < brief.listSize && (
            <span className="font-medium whitespace-nowrap text-amber-800"> · {DOCK_TEXT.fewerShort(formatCount(matching))}</span>
          )}
          {/* Where the chat is narrow, the count and the chips wait under Review, so the bar stays small. */}
          {matching >= brief.listSize && (
            <span className="font-normal text-muted @max-2xl:hidden"> · {DOCK_TEXT.matches(formatCount(matching), formatCount(total))}</span>
          )}
        </p>
        <ul className="mt-1 flex flex-nowrap gap-1.5 overflow-hidden [mask-image:linear-gradient(to_right,black_85%,transparent)] @max-2xl:hidden">
          {shown.map(({ group, chip }) => (
            <li key={chip.id} className={cn("shrink-0 rounded-md border px-2 py-0.5 text-[13px] whitespace-nowrap", BAR_CHIP[group])}>
              {chip.label}
            </li>
          ))}
        </ul>
      </div>
      <div className="flex shrink-0 items-center gap-2">
        <button
          type="button"
          onClick={onToggleReview}
          aria-expanded={reviewOpen}
          aria-controls={reviewId}
          className={buttonClasses("subtle", "xs", "cursor-pointer rounded-full! @max-xl:px-3 @max-xl:text-sm")}
        >
          {reviewOpen ? DOCK_TEXT.hide : DOCK_TEXT.review}
          <Icon name="chevronDown" size={16} className={cn("transition-transform motion-reduce:transition-none", !reviewOpen && "rotate-180")} />
        </button>
        {canConfirm && (
          <button type="button" onClick={onConfirm} className={buttonClasses("navy", "xs", "cursor-pointer rounded-full! @max-xl:px-3.5 @max-xl:text-sm")}>
            {PROPOSAL_TEXT.confirm}
          </button>
        )}
      </div>
    </section>
  );
}

/**
 * The review card at the end of the conversation (Chat first layout): the full criteria by group,
 * each chip removable with × (the wizard's pending brief, before any proposal, is read-only), the
 * assumptions, the list size, the live match count, Confirm and rank, Keep chatting and Edit in
 * form. In the conversation, so it scrolls with it and never squeezes the chat. Only the bar's
 * Review button opens and closes it: it never opens by itself, so the search isn't shown twice.
 */
export function SearchReview({
  ref,
  id,
  search,
  proposal,
  headingRef,
  onRemove,
  onConfirm,
  onKeepChatting,
  onEditInForm,
}: {
  ref?: Ref<HTMLElement>;
  id: string;
  search: SearchState;
  /** The AI's proposal, whose chips can be removed. Null: the brief is the wizard's, read-only. */
  proposal: SearchBrief | null;
  headingRef: RefObject<HTMLHeadingElement | null>;
  onRemove: (chipId: string) => void;
  onConfirm: () => void;
  onKeepChatting: () => void;
  onEditInForm: () => void;
}) {
  const { brief, ready, canConfirm, matching, total } = search;
  const share = total === 0 ? 0 : (matching / total) * 100;
  return (
    <section
      ref={ref}
      id={id}
      aria-labelledby={`${id}-heading`}
      className={cn(
        "rounded-2xl border bg-white p-4 shadow-soft motion-safe:animate-rise sm:ml-11 md:p-5",
        ready ? "border-gold/60" : "border-sand/80",
      )}
    >
      <div className="flex items-start gap-3">
        <span
          aria-hidden="true"
          className={cn("flex size-8 shrink-0 items-center justify-center rounded-lg", ready ? "bg-gold text-white" : "bg-sage text-green")}
        >
          <Icon name={ready ? "check" : "filter"} size={16} />
        </span>
        <div className="min-w-0">
          <h4 id={`${id}-heading`} ref={headingRef} tabIndex={-1} className="text-base font-semibold tracking-tight text-navy focus:outline-none">
            {ready ? DOCK_TEXT.reviewHeading.ready : DOCK_TEXT.reviewHeading.soFar}
          </h4>
          <p className="text-sm text-muted">{ready ? DOCK_TEXT.readyHelp : DOCK_TEXT.soFarHelp}</p>
        </div>
      </div>

      <div className="mt-4 grid gap-4 sm:grid-cols-2 sm:gap-x-6">
        <ChipGroups brief={brief} onRemove={proposal ? onRemove : null} headingRef={headingRef} panel showEmpty={false} />
      </div>

      <div className={cn("mt-4 rounded-xl px-3.5 py-3", matching < brief.listSize ? "bg-amber-50 ring-1 ring-amber-200" : "bg-ivory")}>
        <p className="flex flex-wrap items-baseline gap-x-2">
          <span className="text-2xl leading-tight font-semibold tracking-tight text-navy tabular-nums">{formatCount(matching)}</span>
          <span className="text-sm text-muted">{DOCK_TEXT.ofTotal(formatCount(total))}</span>
        </p>
        <div aria-hidden="true" className="mt-2 h-1.5 overflow-hidden rounded-full bg-sand">
          <div className="h-full rounded-full bg-gold transition-[width] duration-300" style={{ width: `${share}%` }} />
        </div>
        {matching < brief.listSize ? (
          <p className="mt-2 flex gap-1.5 text-sm leading-snug text-amber-900">
            <Icon name="info" size={16} className="mt-0.5 shrink-0" />
            <span>{matching === 0 ? DOCK_TEXT.none : DOCK_TEXT.fewer(formatCount(matching), formatCount(brief.listSize))}</span>
          </p>
        ) : (
          <p className="mt-2 text-xs leading-snug text-muted">{DOCK_TEXT.matchHelp}</p>
        )}
      </div>

      {proposal && !canConfirm && <p className="mt-3 text-sm font-medium text-red-700">{PROPOSAL_TEXT.needsCriterion}</p>}

      <div className="mt-4 flex flex-wrap items-center gap-x-5 gap-y-2">
        {canConfirm && (
          <button type="button" onClick={onConfirm} className={buttonClasses("navy", "sm", "cursor-pointer rounded-full!")}>
            {PROPOSAL_TEXT.confirm}
          </button>
        )}
        {proposal && <SwitchLink onClick={onKeepChatting}>{PROPOSAL_TEXT.keepChatting}</SwitchLink>}
        <SwitchLink onClick={onEditInForm}>{PROPOSAL_TEXT.editInForm}</SwitchLink>
      </div>
    </section>
  );
}
