import { useId } from "react";
import { Icon, type IconName } from "@/components/ui/icon";
import { cn } from "@/lib/cn";
import { INTRO_PANEL_TEXT, type PickedIntro, pickIntroFields } from "../../ai";
import type { IntroContact } from "../../discovery";
import type { ShortlistRow } from "../../ranking";
import type { TableRow } from "./table-rows";
import { Tooltip } from "./tooltip";

// Plain language, no em-dashes.
const TEXT = { omit: "Omit" } as const;

/** The two renderings of the shortlist. Only one is on the page at a time (`useTableRoom()`). */
export type ResultsView = "table" | "cards";

/** The Omit buttons' handlers and refs, from the Results step. */
export type RowControls = {
  /** Registers an Omit button, so the Results step can move focus to it. */
  buttonRef: (view: ResultsView, action: "omit", recordId: string) => (element: HTMLButtonElement | null) => void;
  /** `index` is the row's place in the filtered and sorted list. */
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
 * One row action (Omit, Draft intro). In the table it is a 44px icon button whose name is in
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
  blockedBy,
  tooltip,
  withText,
}: {
  icon: IconName;
  label: string;
  recordId: string;
  onClick: (opener: HTMLButtonElement) => void;
  buttonRef?: (element: HTMLButtonElement | null) => void;
  blockedBy?: string;
  /** The tooltip's text when it isn't `label` (the reason a button is blocked). */
  tooltip?: string;
  withText: boolean;
}) {
  return (
    <span className={cn("group/tip relative", withText ? "flex" : "inline-flex")}>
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
          "border-sand bg-white text-ink hover:border-navy hover:bg-mist aria-disabled:hover:border-sand aria-disabled:hover:bg-white",
          withText && "w-full px-3",
        )}
      >
        <Icon name={icon} size={18} className="shrink-0" />
        <span className={withText ? undefined : "sr-only"}>{label}</span>
        <span className="sr-only"> {recordId}</span>
      </button>
      {!withText && <Tooltip side="left">{tooltip ?? label}</Tooltip>}
    </span>
  );
}

/**
 * Omit and, with the AI on, Draft intro, for one row in the table or on a card.
 * Draft intro is blocked when the row has no company name (the reason, screen reader text in the
 * table and visible on a card) or the session's AI limit is reached (the Results step's message).
 */
export function RowActions({
  row,
  index,
  rendering,
  controls,
  intro,
}: {
  row: TableRow;
  index: number;
  rendering: ResultsView;
  controls: RowControls;
  intro?: IntroControls;
}) {
  const reasonId = useId();
  const withText = rendering === "cards";
  const picked = pickIntroFields(row.row);
  return (
    <>
      <div className={withText ? cn("grid gap-2", intro ? "grid-cols-2" : "grid-cols-1") : "flex flex-wrap justify-end gap-2"}>
        <RowAction
          icon="close"
          label={TEXT.omit}
          recordId={row.id}
          buttonRef={controls.buttonRef(rendering, "omit", row.id)}
          onClick={() => controls.onOmit(rendering, row.row, index)}
          withText={withText}
        />
        {intro && (
          <RowAction
            icon="mail"
            label={INTRO_PANEL_TEXT.draftIntro}
            recordId={row.id}
            blockedBy={!picked.ok ? reasonId : (intro.limitMessageId ?? undefined)}
            tooltip={!picked.ok ? INTRO_PANEL_TEXT.noCompany : undefined}
            onClick={(opener) => {
              if (picked.ok) intro.onDraft(row.id, picked, opener);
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
