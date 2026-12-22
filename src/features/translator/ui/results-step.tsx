"use client";

import { type FormEvent, type ReactNode, useEffect, useId, useMemo, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { buttonClasses } from "@/components/ui/button";
import { inputClasses } from "@/components/ui/form";
import { Icon, type IconName } from "@/components/ui/icon";
import { cn } from "@/lib/cn";
import {
  canUseAi,
  diffBriefs,
  explainChange,
  type FileSummary,
  type IntroFields,
  INTRO_PANEL_TEXT,
  limitNotice,
  pickIntroFields,
  REVISE_TEXT,
  SESSION_LIMIT_TEXT,
} from "../ai";
import type { CriteriaForm } from "../criteria/from-form";
import type { SearchBrief } from "../criteria/schema";
import {
  confirmItems,
  findContactsBar,
  isRunning,
  rowDiscovery,
  type ShownRow,
  usesTestDomains,
  withoutWebsite,
} from "../discovery";
import type { GroupedRecord } from "../normalize/duplicates";
import type { ImportSummary } from "../normalize/summary";
import type { RankedRow, RankResult } from "../ranking";
import { buildCounts } from "../ranking/counts";
import { diagnoseEmpty } from "../ranking/diagnose";
import { checkPin, hasId, omit, type Overrides, pin, type PinContext, restore, unpin } from "../ranking/overrides";
import { type AiBudget, ChatPanel, type ChatPanelHandle } from "./chat/chat-panel";
import { ChipLine } from "./chat/chip-groups";
import { IntroPanel } from "./chat/intro-panel";
import type { IntroDrafts } from "./chat/use-intro-drafts";
import { CountsSummary } from "./counts-summary";
import { ConfirmDialog } from "./discovery/confirm-dialog";
import { FindContactsBar } from "./discovery/find-contacts-bar";
import type { Discovery } from "./discovery/use-discovery";
import { errorText } from "./criteria-controls";
import { CRITERIA_SUMMARY_HEADING_ID, CriteriaSummary, type CriteriaSummaryHandle } from "./criteria-summary";
import { NoResults } from "./no-results";
import { Pagination } from "./pagination";
import { clampPage, DEFAULT_PAGE_SIZE, type PageSize, pageOf, pageRange } from "./paging";
import { stepCard } from "./step-card";
import { type DiscoveryRowControls, type IntroControls, ResultsTable, type ResultsView, type RowControls } from "./results-table";

/** "SYN-0001", "SYN-0001 and SYN-0016", "SYN-0001, SYN-0016 and SYN-0021". */
function joinIds(ids: readonly string[]): string {
  return ids.length <= 1 ? ids.join("") : `${ids.slice(0, -1).join(", ")} and ${ids[ids.length - 1]}`;
}

const TEXT = {
  searchHeading: "Your search",
  editCriteria: "Edit criteria",
  askAssistant: "Ask for a change",
  counts: "How we got here",
  pinRecord: "Pin a record",
  shortlistHeading: (count: number) => `Your shortlist (${count})`,
  continueToExport: "Continue to export",
  restore: "Restore",
  pinByIdLabel: "Pin by Record ID",
  pinByIdHint: "A pinned record shows at the top of the list, even if its score would leave it out.",
  pinByIdButton: "Pin record",
  omittedHeading: (count: number) => `Omitted by you (${count})`,
  /** "SYN-0001 (100)" */
  omittedRow: (row: RankedRow) => `${row.record.normalized.recordId} (${row.displayScore})`,
  pinned: (id: string) => `${id} is pinned and shows at the top of the list.`,
  pinnedAndRestored: (id: string) => `${id} is pinned and shows at the top of the list. It is no longer omitted.`,
  alreadyPinned: (id: string) => `${id} is already pinned.`,
  unpinned: (id: string) => `${id} is no longer pinned.`,
  omitted: (id: string) => `${id} is omitted. It is listed under Omitted by you.`,
  restored: (id: string) => `${id} is back in the results.`,
  /** After a brief change: "SYN-0001 was unpinned because it no longer matches your criteria." */
  droppedPins: (ids: readonly string[]) =>
    ids.length === 1
      ? `${ids[0]} was unpinned because it no longer matches your criteria.`
      : `${joinIds(ids)} were unpinned because they no longer match your criteria.`,
} as const;

/** The button an override was pressed on, so focus can go back to it after the lists change. */
type OverrideAction = "pin" | "omit" | "restore";
/** The list an override button is in: the shortlist's table or cards (TR-22), or Omitted by you. */
type OverrideList = ResultsView | "omitted";
type PendingFocus = { list: OverrideList; action: OverrideAction; recordId: string; index: number };

/** The parts of "Your search" that open under its buttons. */
type SearchPanel = "criteria" | "chat" | "counts" | "pin";

const buttonKey = (list: OverrideList, action: OverrideAction, recordId: string) => `${list}:${action}:${recordId}`;

/**
 * The Results step: the criteria summary (TR-16), then, once confirmed, the results.
 *
 * With results, "Your search" shows the criteria as chips and four buttons, each opening one part
 * under them: Edit criteria (the summary, with focus on its heading), Ask for a change (the chat),
 * How we got here (the counts summary, TR-23, from the rows read to the rows in the shortlist and
 * export) and Pin a record ("Pin by Record ID"). One part is open at a time and all stay mounted,
 * hidden, so an open editor, the chat and a typed ID are kept. Then the shortlist as a table, or cards on a phone (`ResultsTable`,
 * TR-22), with Continue to export beside its heading, then "Omitted by you" with Restore. (The
 * figures row and the top three cards were removed on 2026-12-22: How we got here has the figures.) An empty shortlist shows the no-results helper instead of the
 * table (TR-24, `NoResults` with `diagnoseEmpty()`), whose Edit buttons open that item in the
 * summary through its `openItem()`. Continue to export opens the Export step (TR-25); it isn't
 * shown for an empty shortlist.
 *
 * Pin and omit (TR-21): each shortlist row has Pin (or Unpin) and Omit buttons, "Pin by Record
 * ID" pins any eligible record, including one below the cut, and "Omitted by you" lists the
 * omitted rows with Restore. The overrides live in the wizard; this step only asks for changes.
 * After a button, focus stays on that row's button, or moves to the row now in its place when
 * it left the list, and a live region says what changed.
 *
 * The summary describes `results.brief` once there are results, the exact brief `rank()` got,
 * and the pending brief before that. It is never rebuilt from form state.
 *
 * With the AI on and results showing, "Want to change something? Tell me." (TR-46) is under Ask
 * for a change: a compact chat of its own (not the Criteria step's), whose proposals are compared
 * with the confirmed brief. Nothing re-ranks until Confirm and rank on its card, which goes
 * through the same wizard path as the Criteria step's card (`onConfirmRevision`). Then the card
 * closes and, once the results have re-ranked, the explanation of how the list moved (TR-47,
 * `explainChange()`, from the results before and after) is added to the chat as a note, takes
 * focus and is announced. The previous results are kept only until then. The summary's inline
 * edits keep working as before (both change the same confirmed brief) but add no explanation.
 *
 * When the AI fails (TR-50) the chat shows the message with its buttons and never leaves the
 * page on its own; Use the form opens the Criteria form filled in with the confirmed brief, with
 * "Your current results haven't changed." A 503 turns the AI off: the chat and Draft intro go,
 * and `aiOffNote` says why.
 *
 * With the AI on, each row has Draft intro (TR-49), which opens the intro panel for that business
 * as a modal dialog. The drafts live in the wizard (`introDrafts`); the confirmed brief's intent is
 * sent with each request. Closing the panel cancels a request in flight and puts focus back on
 * the button that opened it.
 *
 * With discovery on (`discovery` given, TR-66), each shortlist row has a tick box, and the
 * Find contacts bar sits above the table: Find contacts (N), Clear ticks, Stop while a run is
 * going, and the run's cost when it has finished. Find contacts opens the confirm box; its Find
 * contacts starts the run, and Cancel or Esc closes it. Focus comes back to the Find contacts
 * button either way. Each row then shows its status and, once there is a result, View result. A
 * live region says when a business finishes. The state and the requests live in the wizard
 * (`useDiscovery()`); every rule is in `discovery/discovery-session.ts`. Without `discovery` the
 * step is exactly as before.
 */
export function ResultsStep({
  aiEnabled,
  layout,
  onConfirmRevision,
  onEditRevision,
  onUseForm,
  records,
  importSummary,
  pendingBrief,
  pendingForm,
  results,
  pinContext,
  unpinned,
  onSave,
  onConfirm,
  onOverridesChange,
  onContinueToExport,
  introDrafts,
  aiOffNote,
  simulateAiFailure,
  onAiUnavailable,
  aiBudget,
  discovery,
}: {
  /** Find contacts (TR-66), held by the wizard. Null when discovery is off: no tick boxes, no bar. */
  discovery: Discovery | null;
  /** The session's AI request count (TR-51): at the limit the chat and Draft intro are disabled. */
  aiBudget: AiBudget;
  /** Why the AI went away this session (the route answered 503), or null (TR-50). */
  aiOffNote: string | null;
  /** TR-50 test mode: every chat message fails, without calling the route. */
  simulateAiFailure: boolean;
  /** The route said the AI isn't available (`503`). */
  onAiUnavailable: () => void;
  /** Chat with AI may run: shows the chat for changes once there are results. */
  aiEnabled: boolean;
  /** The intro drafts (TR-49), held by the wizard. Null when the AI is off: no Draft intro buttons. */
  introDrafts: IntroDrafts | null;
  /** The workbook's layout id, for the file summary the chat sends and Find contacts' demo note. */
  layout: FileSummary["layout"];
  /** Confirm and rank on the chat's card: confirms `brief` and re-ranks (TR-46). */
  onConfirmRevision: (brief: SearchBrief, firstRequest: string | null) => void;
  /** Edit in form on the chat's card: opens the Criteria step's form filled in with `brief`. */
  onEditRevision: (brief: SearchBrief) => void;
  /** Use the form, after a chat failure: opens the Criteria step's form filled in with `brief` (the confirmed brief). */
  onUseForm: (brief: SearchBrief | null) => void;
  records: readonly GroupedRecord[];
  /** `summarizeImport()` for the loaded workbook, for the counts summary. */
  importSummary: ImportSummary;
  pendingBrief: SearchBrief;
  /** The form that produced `pendingBrief`; the summary's editors start from it. */
  pendingForm: CriteriaForm;
  results: RankResult | null;
  /** What a typed Record ID is checked against. Null until there are results. */
  pinContext: PinContext | null;
  /** Pins the last brief change removed because their rows stopped matching. Empty for none. */
  unpinned: readonly string[];
  onSave: (brief: SearchBrief, form: CriteriaForm) => void;
  onConfirm: () => void;
  /** Changes the overrides, given the current ones. */
  onOverridesChange: (change: (current: Overrides) => Overrides) => void;
  /** Opens the Export step. */
  onContinueToExport: () => void;
}) {
  // After Confirm and rank the button disappears, so move focus to what replaced it.
  const resultsRef = useRef<HTMLDivElement>(null);
  const focusResults = useRef(false);
  useEffect(() => {
    if (!focusResults.current || !results) return;
    focusResults.current = false;
    resultsRef.current?.focus();
  }, [results]);

  // A chat change being confirmed (TR-46): the results it replaces and the brief it confirmed.
  // Once the results come from that brief, the chat gets the explanation (TR-47) and this is
  // cleared. Nothing else keeps the old results, and nothing is sent anywhere.
  const chatRef = useRef<ChatPanelHandle>(null);
  const pendingRevision = useRef<{ before: RankResult; brief: SearchBrief } | null>(null);
  useEffect(() => {
    const pending = pendingRevision.current;
    if (!pending || !results || results.brief !== pending.brief) return;
    pendingRevision.current = null;
    const lines = explainChange({ before: pending.before, after: results, changes: diffBriefs(pending.before.brief, results.brief) });
    chatRef.current?.addNote(lines.join(" "));
  }, [results]);

  // The business whose intro panel is open (TR-49), and the button that opened it, for focus to return to.
  // `addressedTo` is set when the intro uses a contact the search found (TR-67).
  const [introOpen, setIntroOpen] = useState<{
    recordId: string;
    intro: IntroFields;
    opener: HTMLButtonElement;
    addressedTo: string | null;
  } | null>(null);
  const atAiLimit = !canUseAi(aiBudget.used);
  const limitMessageId = "translator-ai-limit";
  const introControls: IntroControls | undefined = introDrafts
    ? {
        onDraft: (recordId, picked, opener) => setIntroOpen({ recordId, intro: picked.intro, opener, addressedTo: null }),
        // The same six fields, with the found person's name and role in place of the row's (TR-67).
        onUseContact: (row, contact, opener) => {
          const picked = pickIntroFields(row, { name: contact.name, role: contact.role });
          if (!picked.ok) return;
          const { contactName } = picked.intro;
          const addressedTo = contactName === null ? null : INTRO_PANEL_TEXT.addressedTo(contactName, contact.foundOn);
          setIntroOpen({ recordId: row.record.normalized.recordId, intro: picked.intro, opener, addressedTo });
        },
        limitMessageId: atAiLimit ? limitMessageId : null,
      }
    : undefined;

  /** The intro panel closed: cancel a request in flight, and put focus back on its button. */
  function closeIntro() {
    const opener = introOpen?.opener;
    introDrafts?.cancel();
    setIntroOpen(null);
    // A disabled button can't take focus (the request just made was the session's last).
    if (opener?.isConnected && !opener.disabled) opener.focus();
    else resultsRef.current?.focus();
  }

  // The AI turned off while the panel was open (a 503): the panel and the Draft intro buttons are
  // gone, so forget which one was open. Done while rendering, like the wizard's dropped pins.
  if (!introDrafts && introOpen) setIntroOpen(null);
  // ...and the dialog took focus with it: put it on the results, but only when it was lost.
  const aiOn = Boolean(introDrafts);
  useEffect(() => {
    if (!aiOn && document.activeElement === document.body) resultsRef.current?.focus();
  }, [aiOn]);

  const [pinId, setPinId] = useState("");
  // The Pin by Record ID message; `count` makes the same message be announced again.
  const [pinMessage, setPinMessage] = useState({ text: "", error: false, count: 0 });
  // What the last Pin, Unpin, Omit or Restore button changed.
  const [announcement, setAnnouncement] = useState({ text: "", count: 0 });

  // Recomputed from the same `results` as the table, so the two always agree.
  const counts = useMemo(() => (results ? buildCounts(importSummary, results) : null), [importSummary, results]);
  const shownRows = useMemo(() => results?.shortlist ?? [], [results]);

  // The shortlist's page and page size. A new brief (new criteria) starts again on page 1, set
  // while rendering like the dropped pins; pins and omits keep the page, kept inside the list.
  const shownBrief = results?.brief ?? null;
  const [paging, setPaging] = useState<{ brief: SearchBrief | null; page: number; size: PageSize }>(() => ({
    brief: shownBrief,
    page: 1,
    size: DEFAULT_PAGE_SIZE,
  }));
  if (paging.brief !== shownBrief) setPaging({ ...paging, brief: shownBrief, page: 1 });
  const page = clampPage(paging.page, shownRows.length, paging.size);
  const { start: pageStart, end: pageEnd } = pageRange(page, shownRows.length, paging.size);
  const pageRows = useMemo(() => shownRows.slice(pageStart, pageEnd), [shownRows, pageStart, pageEnd]);
  const shortlistRef = useRef<HTMLElement>(null);

  /** Another page or size: the top of the list comes into view if it was scrolled past. */
  function showPage(next: { page?: number; size?: PageSize }) {
    setPaging((current) => ({ ...current, page: next.page ?? 1, size: next.size ?? current.size }));
    const top = shortlistRef.current;
    if (top && top.getBoundingClientRect().top < 0) {
      const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
      top.scrollIntoView({ block: "start", behavior: reduce ? "auto" : "smooth" });
    }
  }
  const omittedRows = useMemo(() => results?.omittedRows ?? [], [results]);
  // Only worked out for an empty shortlist, from the same `results` as the counts.
  const diagnosis = useMemo(
    () => (results && results.shortlist.length === 0 ? diagnoseEmpty(records, results.brief, results) : null),
    [records, results],
  );
  // The no-results helper's Edit buttons open an item in the criteria summary.
  const summaryRef = useRef<CriteriaSummaryHandle>(null);

  // After an override button, focus goes to the same button on that row once the lists have
  // changed. When the row left that list, it goes to the row now in its place (or the last
  // one), and to the results when the list is empty.
  const overrideButtons = useRef(new Map<string, HTMLButtonElement>());
  const focusNext = useRef<PendingFocus | null>(null);
  useEffect(() => {
    const next = focusNext.current;
    if (!next) return;
    const ids = (next.list === "omitted" ? omittedRows : shownRows).map((row) => row.record.normalized.recordId);
    const target = ids.includes(next.recordId) ? next.recordId : ids[Math.min(next.index, ids.length - 1)];
    // A pinned row moves to the top, so it can be on another page: show that page first, and
    // focus its button on the next render (this effect runs after every render).
    const targetPage = target === undefined || next.list === "omitted" ? page : pageOf(ids.indexOf(target), paging.size);
    if (targetPage !== page) {
      setPaging((current) => ({ ...current, page: targetPage }));
      return;
    }
    focusNext.current = null;
    const button = target === undefined ? undefined : overrideButtons.current.get(buttonKey(next.list, next.action, target));
    (button ?? resultsRef.current)?.focus();
    // `announcement` changes on every override button, so this runs after each one even when the
    // lists come out the same.
  }, [announcement, shownRows, omittedRows, page, paging.size]);

  /** Registers an override button, so focus can be moved to it. */
  const buttonRef = (key: string) => (element: HTMLButtonElement | null) => {
    if (element) overrideButtons.current.set(key, element);
    else overrideButtons.current.delete(key);
  };

  /** Applies an override button's change, announces it and keeps focus on its row. */
  function press(at: PendingFocus, change: (current: Overrides) => Overrides, message: string) {
    onOverridesChange(change);
    setAnnouncement((a) => ({ text: message, count: a.count + 1 }));
    focusNext.current = at;
  }

  /** The table's and cards' Pin and Omit buttons. */
  const rowControls: RowControls = {
    buttonRef: (view, action, recordId) => buttonRef(buttonKey(view, action, recordId)),
    onPin: (view, row, index) => {
      const id = row.record.normalized.recordId;
      const pinned = row.override === "pinned";
      press(
        { list: view, action: "pin", recordId: id, index },
        (current) => (pinned ? unpin(current, id) : pin(current, id)),
        pinned ? TEXT.unpinned(id) : TEXT.pinned(id),
      );
    },
    onOmit: (view, row, index) => {
      const id = row.record.normalized.recordId;
      press({ list: view, action: "omit", recordId: id, index }, (current) => omit(current, id), TEXT.omitted(id));
    },
  };

  // Find contacts (TR-66): the rows as shown, which the rules read every tick against.
  const shown = useMemo<ShownRow[]>(() => shownRows.map((row) => ({ recordId: row.record.normalized.recordId, rank: row.rank })), [shownRows]);
  const findButtonRef = useRef<HTMLButtonElement>(null);
  const discoveryState = discovery?.state ?? null;
  const discoveryControls: DiscoveryRowControls | undefined =
    discovery && discoveryState
      ? {
          view: (row) => rowDiscovery(discoveryState, row),
          onToggle: (row) => discovery.toggle(row, shown),
          onRetry: (row) => discovery.retry(row, shown),
          locked: isRunning(discoveryState) || discoveryState.confirming,
        }
      : undefined;
  const toConfirm = discoveryState?.confirming ? confirmItems(discoveryState, shown) : [];

  // The part of "Your search" that is open, once there are results.
  const [panel, setPanel] = useState<SearchPanel | null>(null);
  const panelIdPrefix = useId();
  const panelId = (id: SearchPanel) => `${panelIdPrefix}-${id}`;

  /** Opens a part of "Your search", or closes it when it is the open one. */
  function togglePanel(id: SearchPanel) {
    if (panel === id) setPanel(null);
    else if (id === "criteria") editCriteria();
    else setPanel(id);
  }

  /** Edit criteria: opens the criteria summary, scrolls to it and moves focus to its heading. */
  function editCriteria() {
    flushSync(() => setPanel("criteria"));
    const heading = document.getElementById(CRITERIA_SUMMARY_HEADING_ID);
    if (!heading) return;
    heading.scrollIntoView({ block: "nearest" });
    heading.focus({ preventScroll: true });
  }

  function pinById(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!results || !pinContext) return;
    const check = checkPin(pinId, pinContext);
    if (!check.ok) {
      setPinMessage((m) => ({ text: check.message, error: true, count: m.count + 1 }));
      return;
    }
    const { recordId } = check;
    const text = hasId(results.overrides.pinned, recordId)
      ? TEXT.alreadyPinned(recordId)
      : hasId(results.overrides.omitted, recordId)
        ? TEXT.pinnedAndRestored(recordId)
        : TEXT.pinned(recordId);
    onOverridesChange((current) => pin(current, recordId));
    setPinMessage((m) => ({ text, error: false, count: m.count + 1 }));
    setPinId("");
  }

  const pinIds = { input: "translator-pin-id", hint: "translator-pin-id-hint", message: "translator-pin-id-message" };

  const panelButtons: { id: SearchPanel; label: string; icon: IconName }[] = [
    { id: "criteria", label: TEXT.editCriteria, icon: "pencil" },
    ...(aiEnabled ? [{ id: "chat" as const, label: TEXT.askAssistant, icon: "sparkles" as const }] : []),
    { id: "counts", label: TEXT.counts, icon: "filter" },
    { id: "pin", label: TEXT.pinRecord, icon: "pin" },
  ];
  // A part that is gone (the chat, once the AI turns off) is closed.
  const openPanel = panelButtons.some(({ id }) => id === panel) ? panel : null;

  const continueButton = (
    <button type="button" onClick={onContinueToExport} className={buttonClasses("navy", "md", "cursor-pointer")}>
      {TEXT.continueToExport}
    </button>
  );

  return (
    <div className="flex flex-col gap-6">
      <section aria-label={results ? TEXT.searchHeading : undefined} className={stepCard}>
        {results && (
          <div className="flex flex-col gap-4">
            <ChipLine brief={results.brief} />
            <div className="flex flex-wrap gap-2 border-t border-sand pt-4">
              {panelButtons.map(({ id, label, icon }) => (
                <button
                  key={id}
                  type="button"
                  onClick={() => togglePanel(id)}
                  aria-expanded={openPanel === id}
                  aria-controls={panelId(id)}
                  className={buttonClasses(
                    openPanel === id ? "navy" : "subtle",
                    "xs",
                    "cursor-pointer max-sm:flex-1 max-sm:basis-[calc(50%-0.25rem)] max-sm:px-2",
                  )}
                >
                  <Icon name={icon} size={16} className="shrink-0" />
                  {label}
                </button>
              ))}
            </div>
          </div>
        )}
        {/* Before there are results the criteria summary is the whole step, with its Confirm and rank. */}
        <Panel id={panelId("criteria")} framed={results !== null} open={results === null || openPanel === "criteria"}>
          <CriteriaSummary
            ref={summaryRef}
            records={records}
            brief={results?.brief ?? pendingBrief}
            form={pendingForm}
            afterRanking={results !== null}
            onSave={onSave}
            onConfirm={() => {
              focusResults.current = true;
              onConfirm();
            }}
          />
        </Panel>
        {aiEnabled && results && (
          <Panel id={panelId("chat")} framed open={openPanel === "chat"}>
            <section aria-labelledby="translator-revise-heading" className="flex flex-col gap-3">
              <h3 id="translator-revise-heading" className="text-xl font-semibold tracking-tight text-navy">
                {REVISE_TEXT.opening}
              </h3>
              <ChatPanel
                ref={chatRef}
                records={records}
                layout={layout}
                mode="revise"
                opening={REVISE_TEXT.opening}
                getCurrentBrief={() => results.brief}
                simulateFailure={simulateAiFailure}
                aiBudget={aiBudget}
                onUseForm={onUseForm}
                onAiUnavailable={onAiUnavailable}
                onConfirmProposal={(brief, firstRequest) => {
                  pendingRevision.current = { before: results, brief };
                  onConfirmRevision(brief, firstRequest);
                }}
                onEditProposal={onEditRevision}
              />
            </section>
          </Panel>
        )}
        {results && counts && (
          <Panel id={panelId("counts")} framed open={openPanel === "counts"}>
            <CountsSummary counts={counts} />
          </Panel>
        )}
        {results && (
          <Panel id={panelId("pin")} framed open={openPanel === "pin"}>
            <form onSubmit={pinById} noValidate className="flex flex-col gap-2">
              <label htmlFor={pinIds.input} className="font-semibold text-ink">
                {TEXT.pinByIdLabel}
              </label>
              <p id={pinIds.hint} className="-mt-1 text-[15px] text-slate">
                {TEXT.pinByIdHint}
              </p>
              <div className="flex flex-wrap gap-3">
                <input
                  id={pinIds.input}
                  type="text"
                  autoComplete="off"
                  spellCheck={false}
                  value={pinId}
                  onChange={(event) => setPinId(event.target.value)}
                  aria-describedby={`${pinIds.hint} ${pinIds.message}`}
                  aria-invalid={pinMessage.error ? true : undefined}
                  className={cn(inputClasses, "w-56 max-w-full")}
                />
                <button type="submit" className={buttonClasses("outline", "sm", "cursor-pointer")}>
                  {TEXT.pinByIdButton}
                </button>
              </div>
              <p id={pinIds.message} aria-live="polite" className={pinMessage.error ? errorText : "text-[15px] text-ink"}>
                <span key={pinMessage.count}>{pinMessage.text}</span>
              </p>
            </form>
          </Panel>
        )}
      </section>

      {/* Always rendered, so the note is announced when it appears. */}
      <div role="status" className="empty:hidden">
        {aiOffNote && results && (
          <p className="rounded-lg border border-peach-border bg-peach-soft p-3 text-base text-peach-text">{aiOffNote}</p>
        )}
      </div>

      {results && counts && (
        <div ref={resultsRef} tabIndex={-1} className="flex flex-col gap-6 focus:outline-none">
          {/* Always rendered, so the notice is announced when it appears. */}
          <div role="status" className="empty:hidden">
            {unpinned.length > 0 && (
              <p className="rounded-lg border border-peach-border bg-peach-soft p-3 text-base text-peach-text">
                {TEXT.droppedPins(unpinned)}
              </p>
            )}
          </div>

          {introDrafts && atAiLimit && (
            <p id={limitMessageId} className="rounded-lg border border-peach-border bg-peach-soft p-3 text-base text-peach-text">
              {SESSION_LIMIT_TEXT.reached}
            </p>
          )}

          {diagnosis ? (
            <NoResults
              diagnosis={diagnosis}
              onEdit={(id) => {
                // Shown first, so the editor can take focus.
                flushSync(() => setPanel("criteria"));
                summaryRef.current?.openItem(id);
              }}
            />
          ) : (
            <>
              <section ref={shortlistRef} aria-labelledby="translator-shortlist-heading" className="flex min-w-0 scroll-mt-4 flex-col gap-3">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <h3 id="translator-shortlist-heading" className="text-xl font-semibold tracking-tight text-navy">
                    {TEXT.shortlistHeading(shownRows.length)}
                  </h3>
                  {shownRows.length > 0 && continueButton}
                </div>
                {discovery && discoveryState && shownRows.length > 0 && (
                  <FindContactsBar
                    bar={findContactsBar(discoveryState, shown)}
                    buttonRef={findButtonRef}
                    onFind={() => discovery.openConfirm(shown)}
                    onClear={discovery.clearSelection}
                    onStop={discovery.stop}
                  />
                )}
                <ResultsTable
                  rows={pageRows}
                  firstIndex={pageStart}
                  controls={rowControls}
                  intro={introControls}
                  discovery={discoveryControls}
                />
                <Pagination
                  total={shownRows.length}
                  page={page}
                  size={paging.size}
                  onPage={(to) => showPage({ page: to })}
                  onSize={(size) => showPage({ size })}
                />
              </section>
            </>
          )}

          {omittedRows.length > 0 && (
            <section aria-labelledby="translator-omitted-heading" className={stepCard}>
              <h3 id="translator-omitted-heading" className="text-xl font-semibold tracking-tight text-navy">
                {TEXT.omittedHeading(omittedRows.length)}
              </h3>
              <ul className="mt-3 flex flex-col gap-2 text-base text-muted">
                {omittedRows.map((row, index) => {
                  const id = row.record.normalized.recordId;
                  return (
                    <li key={id} className="flex flex-wrap items-center gap-x-3 gap-y-2">
                      <span>{TEXT.omittedRow(row)}</span>
                      <button
                        ref={buttonRef(buttonKey("omitted", "restore", id))}
                        type="button"
                        onClick={() =>
                          press(
                            { list: "omitted", action: "restore", recordId: id, index },
                            (current) => restore(current, id),
                            TEXT.restored(id),
                          )
                        }
                        className={buttonClasses("outline", "sm", "cursor-pointer px-4")}
                      >
                        {TEXT.restore}
                        <span className="sr-only"> {id}</span>
                      </button>
                    </li>
                  );
                })}
              </ul>
            </section>
          )}

          <p role="status" className="sr-only">
            <span key={announcement.count}>{announcement.text}</span>
          </p>
          {discoveryState && (
            // Find contacts' own live region (TR-66): "Desert Fab Co: contact found".
            <p role="status" aria-live="polite" className="sr-only">
              <span key={discoveryState.announcement.count}>{discoveryState.announcement.text}</span>
            </p>
          )}
        </div>
      )}
      {discovery && discoveryState?.confirming && results && (
        <ConfirmDialog
          items={toConfirm}
          // The synthetic layout's businesses are all made up, and it has no website to check.
          demoNote={usesTestDomains(toConfirm) || layout === "synthetic"}
          noWebsite={withoutWebsite(toConfirm)}
          onCancel={() => {
            discovery.cancelConfirm();
            findButtonRef.current?.focus();
          }}
          onConfirm={() => {
            // The box closes by unmounting; then focus goes back to Find contacts.
            flushSync(() => discovery.confirm(shown));
            findButtonRef.current?.focus();
          }}
        />
      )}
      {introDrafts && introOpen && results && (
        <IntroPanel
          key={introOpen.recordId}
          recordId={introOpen.recordId}
          intro={introOpen.intro}
          addressedTo={introOpen.addressedTo}
          intent={results.brief.intent}
          session={introDrafts}
          aiNotice={limitNotice(aiBudget.used)}
          atAiLimit={atAiLimit}
          onClose={closeIntro}
        />
      )}
    </div>
  );
}

/**
 * One part of "Your search". Hidden rather than unmounted while closed, so what is in it is kept.
 * `framed`: under the buttons, with a line above it.
 */
function Panel({ id, open, framed, children }: { id: string; open: boolean; framed: boolean; children: ReactNode }) {
  return (
    <div id={id} hidden={!open} className={framed ? "mt-5 border-t border-sand pt-5" : undefined}>
      {children}
    </div>
  );
}
