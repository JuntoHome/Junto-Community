"use client";

import { useId, useRef } from "react";
import { buttonClasses } from "@/components/ui/button";
import { type BriefChange, type ChipMark, PROPOSAL_TEXT, REVISE_TEXT } from "../../ai";
import { hasAnyCriterion } from "../../criteria/chips";
import type { SearchBrief } from "../../criteria/schema";
import { SwitchLink } from "../criteria-chooser";
import { ChipGroups } from "./chip-groups";

/**
 * "Here's what I understood" on the Results step (TR-45, TR-46): the AI's proposal as groups of
 * chips and what it changes compared with the confirmed brief: a "Changed:" list (with a warning
 * when there is more than one change), new and changed chips marked with a colour and a "(new)" or
 * "(changed)" label, and Confirm and rank, Cancel and Edit in form. Removed values have no chip:
 * they are only in the list. On the Criteria step the proposal shows in the search dock under the chat
 * (`search-dock.tsx`) instead.
 *
 * It only renders and forwards events: the chips come from `chip-groups.tsx`, the state from
 * `use-chat-session.ts`, and what Confirm and Edit in form do from the Results step and the wizard.
 */
export function ProposalCard({
  proposal,
  onRemove,
  onConfirm,
  onEditInForm,
  revise,
}: {
  proposal: SearchBrief;
  /** Removes one chip (its id from `briefChips(proposal)`). No AI call. */
  onRemove: (chipId: string) => void;
  /** Ranks `proposal` the way the form's Continue and Confirm and rank do. */
  onConfirm: () => void;
  /** Opens the form filled in with `proposal`. */
  onEditInForm: () => void;
  /** The changes (`diffBriefs()`), the chip marks (`chipMarks()`) and Cancel. */
  revise: { changes: readonly BriefChange[]; marks: Readonly<Record<string, ChipMark>>; onCancel: () => void };
}) {
  const canConfirm = hasAnyCriterion(proposal);
  const id = useId();
  const headingId = `${id}-heading`;
  const needsId = `${id}-needs`;
  const headingRef = useRef<HTMLHeadingElement>(null);

  return (
    <section
      aria-labelledby={headingId}
      className="flex w-full min-w-0 flex-col gap-5 rounded-xl border border-navy bg-white p-4 text-base md:p-5"
    >
      <h4 id={headingId} ref={headingRef} tabIndex={-1} className="text-lg font-semibold tracking-tight text-navy focus:outline-none">
        {PROPOSAL_TEXT.heading}
      </h4>

      <div className="flex flex-col gap-2 rounded-lg border border-peach-border bg-peach-soft p-3">
        <p className="font-semibold text-navy">{REVISE_TEXT.changed}</p>
        <ul className="flex list-disc flex-col gap-1 pl-5 text-ink">
          {revise.changes.map((change) => (
            <li key={change.text} className="wrap-anywhere">
              {change.text}
            </li>
          ))}
        </ul>
        {revise.changes.length > 1 && <p className="font-medium text-ink">{REVISE_TEXT.several}</p>}
      </div>

      <ChipGroups brief={proposal} onRemove={onRemove} headingRef={headingRef} marks={revise.marks} />

      <div className="flex flex-col items-start gap-3 border-t border-sand pt-4">
        {!canConfirm && (
          <p id={needsId} className="font-medium text-red-700">
            {PROPOSAL_TEXT.needsCriterion}
          </p>
        )}
        <div className="flex flex-wrap items-center gap-3">
          <button
            type="button"
            onClick={onConfirm}
            disabled={!canConfirm}
            aria-describedby={canConfirm ? undefined : needsId}
            className={buttonClasses("navy", "md", "cursor-pointer")}
          >
            {PROPOSAL_TEXT.confirm}
          </button>
          <button type="button" onClick={revise.onCancel} className={buttonClasses("outline", "sm", "cursor-pointer")}>
            {REVISE_TEXT.cancel}
          </button>
          <SwitchLink onClick={onEditInForm}>{PROPOSAL_TEXT.editInForm}</SwitchLink>
        </div>
      </div>
    </section>
  );
}
