"use client";

import { type RefObject, useEffect, useId, useRef, useState } from "react";
import { Icon } from "@/components/ui/icon";
import { cn } from "@/lib/cn";
import { type ChipMark, PROPOSAL_TEXT, REVISE_TEXT, TOPIC_TEXT } from "../../ai";
import {
  briefChips,
  type Chip,
  CHIP_GROUP_NAMES,
  CHIP_GROUPS,
  type ChipGroup,
  type ChipGroupView,
  focusAfterRemoval,
} from "../../criteria/chips";
import { LIST_SIZE_DEFAULT, type SearchBrief } from "../../criteria/schema";

// What the criteria panel shows for a group with nothing in it yet. Plain language, no em-dashes.
const EMPTY_TEXT: Partial<Record<ChipGroup, string>> = {
  goal: "Your goal will appear here",
  mustHaves: "Must-haves, such as a city, will appear here",
  preferences: "Industry, title and size will appear here",
};

/** The panel's chip colors: must-haves are solid navy, preferences outlined, so the two can't be mixed up. */
const PANEL_CHIPS: Record<ChipGroup, string> = {
  goal: "border-mist bg-mist text-ink",
  mustHaves: "border-navy bg-navy text-white",
  preferences: "border-navy/35 bg-white text-ink",
  exclusions: "border-red-200 bg-red-50 text-red-800",
  listSize: "border-sand bg-ivory text-ink",
  assumptions: "border-peach-border bg-peach-soft text-peach-text",
};

/**
 * A brief as groups of removable chips (TR-45), shared by the criteria panel and the revise card.
 * It only renders and forwards events: the chips and the rules come from `criteria/chips.ts`.
 *
 * After a chip is removed, focus goes to the next chip's remove button (or the group's heading,
 * or `headingRef` when the group is gone), and a live region says "Removed City: Phoenix."
 *
 * `panel` is the criteria panel's look: Goal, Must have, Prefer and List size always show, with a
 * placeholder while empty (`showEmpty`, on by default; the search dock turns it off, so only what
 * is set shows). `marks` are the revise card's "(new)" and "(changed)" labels.
 */
export function ChipGroups({
  brief,
  onRemove,
  headingRef,
  marks = {},
  panel = false,
  showEmpty = true,
}: {
  /** Null before there are any criteria (`panel` only). */
  brief: SearchBrief | null;
  /** Removes one chip (its id from `briefChips(brief)`). Null: the chips are read-only. */
  onRemove: ((chipId: string) => void) | null;
  /** The heading above the groups, for focus when a group is gone. */
  headingRef: RefObject<HTMLHeadingElement | null>;
  marks?: Readonly<Record<string, ChipMark>>;
  panel?: boolean;
  /** With `panel`: show the empty groups with a placeholder. */
  showEmpty?: boolean;
}) {
  const groups = brief ? briefChips(brief) : [];
  const id = useId();
  const groupHeadingId = (group: ChipGroup) => `${id}-${group}`;

  const groupHeadings = useRef(new Map<ChipGroup, HTMLHeadingElement>());
  const removeButtons = useRef(new Map<string, HTMLButtonElement>());
  const [announcement, setAnnouncement] = useState({ text: "", count: 0 });

  // The chips before the last removal and the chip removed, so focus can move once the new
  // brief has rendered.
  const removed = useRef<{ before: ChipGroupView[]; id: string } | null>(null);
  useEffect(() => {
    const last = removed.current;
    if (!last || !brief) return;
    removed.current = null;
    const target = focusAfterRemoval(last.before, briefChips(brief), last.id);
    const element =
      target.to === "chip"
        ? removeButtons.current.get(target.id)
        : target.to === "group"
          ? groupHeadings.current.get(target.group)
          : headingRef.current;
    (element ?? headingRef.current)?.focus();
  }, [brief, headingRef]);

  function remove(chip: Chip) {
    removed.current = { before: groups, id: chip.id };
    onRemove?.(chip.id);
    setAnnouncement((a) => ({ text: PROPOSAL_TEXT.removed(chip.label), count: a.count + 1 }));
  }

  const Heading = panel ? "h4" : "h5";
  const shown: { group: ChipGroup; view: ChipGroupView | undefined }[] = CHIP_GROUPS.map((group) => ({
    group,
    view: groups.find((view) => view.group === group),
  })).filter(({ group, view }) => view || (panel && (group === "listSize" || (showEmpty && EMPTY_TEXT[group]))));

  return (
    <>
      {shown.map(({ group, view }) => (
        <div key={group} className="flex min-w-0 flex-col gap-2">
          <Heading
            id={groupHeadingId(group)}
            ref={(element) => {
              if (element) groupHeadings.current.set(group, element);
              else groupHeadings.current.delete(group);
            }}
            tabIndex={-1}
            className={cn(
              "focus:outline-none",
              panel ? "text-[13px] font-bold tracking-[0.08em] text-muted uppercase" : "text-base font-semibold text-navy",
            )}
          >
            {CHIP_GROUP_NAMES[group]}
          </Heading>
          {group === "assumptions" && <p className="text-sm text-muted">{PROPOSAL_TEXT.assumptionsHelp}</p>}
          {view?.note && <p className="text-sm text-muted">{view.note}</p>}
          {panel && group === "listSize" ? (
            <p className="text-ink">{listSizeLine(brief)}</p>
          ) : view ? (
            <ul aria-labelledby={groupHeadingId(group)} className="flex min-w-0 flex-wrap gap-2">
              {view.chips.map((chip) => {
                const mark = marks[chip.id];
                const removable = chip.removable && onRemove !== null;
                return (
                  <li
                    key={chip.id}
                    className={cn(
                      "inline-flex min-w-0 max-w-full items-center border text-[15px]",
                      panel ? "rounded-lg" : "rounded-full",
                      removable ? "gap-0.5 py-0.5 pr-0.5 pl-3" : "px-3 py-1.5",
                      mark
                        ? "border-2 border-gold bg-gold-light text-on-gold"
                        : panel
                          ? PANEL_CHIPS[group]
                          : "border-sand bg-ivory text-ink",
                    )}
                  >
                    <span className="min-w-0 wrap-anywhere">
                      {chip.label}
                      {mark && <span className="font-semibold"> {REVISE_TEXT.marks[mark]}</span>}
                    </span>
                    {removable && (
                      <button
                        type="button"
                        ref={(element) => {
                          if (element) removeButtons.current.set(chip.id, element);
                          else removeButtons.current.delete(chip.id);
                        }}
                        onClick={() => remove(chip)}
                        aria-label={PROPOSAL_TEXT.remove(chip.label)}
                        className={cn(
                          "inline-flex size-9 shrink-0 cursor-pointer items-center justify-center transition-colors",
                          panel ? "rounded-md" : "rounded-full",
                          panel && group === "mustHaves" ? "hover:bg-white/15" : "hover:bg-navy/10",
                        )}
                      >
                        <Icon name="close" size={14} />
                      </button>
                    )}
                  </li>
                );
              })}
            </ul>
          ) : (
            <p className="rounded-lg border border-dashed border-field px-3.5 py-2.5 text-[15px] leading-snug text-muted">
              {EMPTY_TEXT[group]}
            </p>
          )}
        </div>
      ))}

      <p role="status" className="sr-only">
        <span key={announcement.count}>{announcement.text}</span>
      </p>
    </>
  );
}

/**
 * A brief on one line of read-only chips, in the panel's colors: Goal, Must have, Prefer, Leave
 * out and List size. Assumptions are information only, so they are left to the full criteria.
 */
export function ChipLine({ brief }: { brief: SearchBrief }) {
  return (
    <dl className="flex min-w-0 flex-wrap gap-x-5 gap-y-2.5">
      {briefChips(brief)
        .filter(({ group }) => group !== "assumptions")
        .map(({ group, chips }) => (
          <div key={group} className="flex min-w-0 flex-col gap-1">
            <dt className="text-xs font-bold tracking-[0.08em] text-muted uppercase">{CHIP_GROUP_NAMES[group]}</dt>
            {chips.length > 0 && (
              <dd className="flex min-w-0 flex-wrap gap-1.5">
                {chips.map((chip) => (
                  <span
                    key={chip.id}
                    className={cn("rounded-md border px-2.5 py-0.5 text-[15px] wrap-anywhere", PANEL_CHIPS[group])}
                  >
                    {chip.label}
                  </span>
                ))}
              </dd>
            )}
          </div>
        ))}
    </dl>
  );
}

/** "40 businesses (default)", "30 businesses". */
function listSizeLine(brief: SearchBrief | null): string {
  const size = brief?.listSize ?? LIST_SIZE_DEFAULT;
  return size === LIST_SIZE_DEFAULT ? TOPIC_TEXT.listSizeDefault(size) : TOPIC_TEXT.listSize(size);
}
