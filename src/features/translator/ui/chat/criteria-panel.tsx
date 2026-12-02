"use client";

import { useId, useRef, useState } from "react";
import { buttonClasses } from "@/components/ui/button";
import { Icon } from "@/components/ui/icon";
import { cn } from "@/lib/cn";
import { PROPOSAL_TEXT } from "../../ai";
import { hasAnyCriterion } from "../../criteria/chips";
import type { SearchBrief } from "../../criteria/schema";
import type { GroupedRecord } from "../../normalize/duplicates";
import { SwitchLink } from "../criteria-chooser";
import { formatCount, MatchCount, useMatchCount } from "../match-count";
import { ChipGroups } from "./chip-groups";

// The panel's own strings; the actions' are PROPOSAL_TEXT. Plain language, no em-dashes.
const TEXT = {
  heading: "Your criteria",
  help: "Fills in as you chat. Remove anything with the ×.",
  helpReadOnly: "Your criteria so far. Ask the assistant for a change, or edit them in the form.",
  notYet: "Answer a few questions first. You can confirm once the assistant suggests your criteria.",
  ready: "Ready to review and confirm",
  matches: (count: string, total: string) => `${count} of ${total} businesses match`,
} as const;

/**
 * The criteria beside the chat on the Criteria step (TR-45): the AI's proposal as chips, how many
 * businesses match it, and Confirm and rank, Keep chatting and Edit in form. It only renders and
 * forwards events: the chips come from `chip-groups.tsx`, the state from `use-chat-session.ts`,
 * the count from `filterRecords()` (the ranking's own filter), and what Confirm and Edit in form do
 * from the Criteria step and the wizard.
 *
 * Before the AI proposes anything the panel shows the wizard's brief, if there is one, read-only
 * (it is what the chat sends as the current brief), and Confirm is disabled: only a proposal can
 * be confirmed here.
 *
 * Beside the chat from 1024px, under it on a tablet, and on a phone a closed bar above it that
 * opens (the bar shows the match count, and says when there is something to confirm).
 */
export function CriteriaPanel({
  proposal,
  currentBrief,
  records,
  onRemove,
  onConfirm,
  onKeepChatting,
  onEditInForm,
}: {
  proposal: SearchBrief | null;
  /** The wizard's brief, shown until there is a proposal. */
  currentBrief: SearchBrief | null;
  records: readonly GroupedRecord[];
  /** Removes one chip of the proposal. No AI call. */
  onRemove: (chipId: string) => void;
  /** Ranks the proposal the way the form's Continue and Confirm and rank do. */
  onConfirm: () => void;
  /** Back to the message box. */
  onKeepChatting: () => void;
  /** Opens the form, filled in with the proposal when there is one. */
  onEditInForm: () => void;
}) {
  const brief = proposal ?? currentBrief;
  const total = records.length;
  const matching = useMatchCount(records, brief);
  const hasCriterion = proposal !== null && hasAnyCriterion(proposal);

  const [open, setOpen] = useState(false);
  const id = useId();
  const ids = { heading: `${id}-heading`, body: `${id}-body`, hint: `${id}-hint` };
  const headingRef = useRef<HTMLHeadingElement>(null);

  return (
    <section
      aria-labelledby={ids.heading}
      className="min-w-0 rounded-3xl border border-sand/80 bg-white text-base shadow-soft max-md:order-first"
    >
      <div className="relative flex items-center justify-between gap-3 px-4 py-3 md:px-5 md:pt-6 md:pb-0">
        <div className="min-w-0">
          <h3 id={ids.heading} ref={headingRef} tabIndex={-1} className="text-xl font-semibold tracking-tight text-navy focus:outline-none">
            {TEXT.heading}
          </h3>
          <p className="text-sm text-muted md:hidden">
            {hasCriterion && <span className="font-semibold text-green">{TEXT.ready}. </span>}
            {TEXT.matches(formatCount(matching), formatCount(total))}
          </p>
          <p className="mt-1 hidden text-sm leading-snug text-muted md:block">
            {currentBrief && !proposal ? TEXT.helpReadOnly : TEXT.help}
          </p>
        </div>
        {/* Covers the whole bar, so anywhere on it opens the panel on a phone. */}
        <button
          type="button"
          onClick={() => setOpen((value) => !value)}
          aria-expanded={open}
          aria-controls={ids.body}
          aria-labelledby={ids.heading}
          className="flex size-11 shrink-0 cursor-pointer items-center justify-center rounded-lg text-navy before:absolute before:inset-0 before:rounded-2xl md:hidden"
        >
          <Icon name="chevronDown" size={22} className={cn("transition-transform", open && "rotate-180")} />
        </button>
      </div>

      <div id={ids.body} className={cn("px-4 pb-5 md:px-5 md:pt-5 md:pb-6", !open && "max-md:hidden")}>
        <p className="mb-4 text-sm text-muted md:hidden">{currentBrief && !proposal ? TEXT.helpReadOnly : TEXT.help}</p>
        <div className="grid gap-5 md:max-lg:grid-cols-2 md:max-lg:gap-x-8">
          <div className="flex min-w-0 flex-col gap-5">
            <ChipGroups brief={brief} onRemove={proposal ? onRemove : null} headingRef={headingRef} panel />
          </div>

          <div className="flex min-w-0 flex-col gap-5">
            <MatchCount matching={matching} total={total} />

            <div className="flex flex-col gap-2 text-center">
              <button
                type="button"
                onClick={onConfirm}
                disabled={!hasCriterion}
                aria-describedby={hasCriterion ? undefined : ids.hint}
                className={buttonClasses("navy", "md", "w-full cursor-pointer")}
              >
                {PROPOSAL_TEXT.confirm}
              </button>
              {!hasCriterion && (
                <p id={ids.hint} className={cn("text-sm leading-snug", proposal ? "font-medium text-red-700" : "text-muted")}>
                  {proposal ? PROPOSAL_TEXT.needsCriterion : TEXT.notYet}
                </p>
              )}
              <div className="flex flex-wrap items-center justify-center gap-x-5">
                {proposal && (
                  <SwitchLink
                    onClick={() => {
                      setOpen(false);
                      onKeepChatting();
                    }}
                  >
                    {PROPOSAL_TEXT.keepChatting}
                  </SwitchLink>
                )}
                <SwitchLink onClick={onEditInForm}>{PROPOSAL_TEXT.editInForm}</SwitchLink>
              </div>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
