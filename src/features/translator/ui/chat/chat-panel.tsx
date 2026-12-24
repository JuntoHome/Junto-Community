"use client";

import { type KeyboardEvent, type ReactNode, type Ref, useEffect, useId, useImperativeHandle, useMemo, useRef, useState } from "react";
import { buttonClasses } from "@/components/ui/button";
import { Icon } from "@/components/ui/icon";
import { cn } from "@/lib/cn";
import type { SearchBrief } from "../../criteria/schema";
import {
  aiTurnedOff,
  buildFileSummary,
  canSend,
  canUseAi,
  changesAnnouncement,
  CHAT_TEXT,
  chatSuggestions,
  type ChatItem,
  type ChatMode,
  characterCount,
  chipMarks,
  diffBriefs,
  failureActions,
  fallbackBrief,
  firstUserMessage,
  FALLBACK_TEXT,
  type FileSummary,
  isAddedNote,
  isPicked,
  latestAnnouncement,
  limitNotice,
  limitReached,
  LOGIN_PATH,
  MAX_USER_MESSAGE_CHARS,
  pickOption,
  REVISE_TEXT,
  shouldSwitchToForm,
  sizeRanges,
  type Suggestions,
  TOPIC_TEXT,
  type TopicProgress,
  topicProgress,
  asksQuestion,
} from "../../ai";
import type { GroupedRecord } from "../../normalize/duplicates";
import { hasAnyCriterion } from "../../criteria/chips";
import { CHOOSER_TEXT } from "../criteria-chooser";
import { useMatchCount } from "../match-count";
import { AssistantAvatar } from "./assistant-avatar";
import { ProposalCard } from "./proposal-card";
import { SearchBar, SearchReview, type SearchState } from "./search-dock";
import { TypedText } from "./typed-text";
import { useChatSession } from "./use-chat-session";
import { useFitToViewport } from "./use-fit-to-viewport";

/** The chat header's status, beside the green dot ("Thinking..." while the AI answers). */
const HEADER_TEXT = { online: "Online" } as const;

/** What the Results step may do to its chat: add the explanation after a confirmed revision (TR-47). */
export type ChatPanelHandle = {
  /** Adds `text` as a note at the end of the chat, moves focus to it and has it announced. Never sent. */
  addNote: (text: string) => void;
};

/**
 * Chat with AI (TR-44): the conversation, the message box, Send and Restart chat. It only
 * renders and forwards events; the rules are in `ai/chat-session.ts` and the state and the
 * request in `use-chat-session.ts`.
 *
 * Screen readers: a separate, visually hidden live region says only the newest AI reply and its
 * note, so the history isn't read again. Errors use `role="alert"`. After sending, focus goes
 * back to the message box.
 *
 * When the AI has proposed a brief, the criteria panel beside the chat (TR-45) shows it. Its chips
 * edit the proposal in the chat state; Confirm and rank and Edit in form hand the current proposal
 * to the Criteria step. Above the conversation are the topics of the interview, and under the AI's
 * question suggested answers that fill the message box (`ai/chat-topics.ts`). Neither makes a request.
 *
 * `mode="revise"` is the compact chat on the Results step (TR-46). Its opening line is the
 * panel's heading, so the conversation list shows only from the first message on (the line is
 * still sent). The card compares the proposal with the confirmed brief (`diffBriefs()`), the
 * live region reads the changes after the reply, Cancel closes the card, and Confirm and rank
 * hands the proposal up and closes the card. Nothing is ranked before Confirm.
 *
 * `ref` gives `addNote()`: once the results re-rank, the Results step adds TR-47's explanation
 * (`explainChange()`) as a note. It takes focus, and the live region reads only that note.
 *
 * When the AI fails (TR-50) the message and its buttons come from `failureActions()`: Try again
 * (sends the failed message again, which is back in the box), Use the form (with
 * `fallbackBrief()`), Log in again (a new tab, so nothing here is lost), Restart chat. After
 * the second AI failure in a row, `onTwoFailures` gets the same brief (the Criteria step switches
 * to the form); a `503` calls `onAiUnavailable` (the wizard turns the AI off).
 *
 * `aiBudget` is the session's AI request count (TR-51): with 5 or fewer left the count shows
 * near the message box, and at the limit the box and Send are disabled with the limit message.
 */
export function ChatPanel({
  ref,
  records,
  layout,
  getCurrentBrief,
  mode = "criteria",
  opening,
  onUseForm,
  onTwoFailures,
  onAiUnavailable,
  simulateFailure = false,
  aiBudget,
  onConfirmProposal,
  onEditProposal,
  headingId,
  headingRef,
  composerNote,
}: {
  ref?: Ref<ChatPanelHandle>;
  records: readonly GroupedRecord[];
  layout: FileSummary["layout"];
  /** The wizard's brief, read at send time: the pending one (Criteria step) or the confirmed one (Results step). */
  getCurrentBrief: () => SearchBrief | null;
  mode?: ChatMode;
  /** The chat's first assistant message (the greeting by default). */
  opening?: string;
  /** Use the form, after a failure: `brief` is `fallbackBrief()`, to fill the form with (null: leave it as it is). */
  onUseForm: (brief: SearchBrief | null) => void;
  /** The second AI failure in a row, with `fallbackBrief()`. The Criteria step switches to the form; Results leaves it out. */
  onTwoFailures?: (brief: SearchBrief | null) => void;
  /** The route said the AI isn't available (`503`). */
  onAiUnavailable: () => void;
  /** TR-50 test mode: every message fails after 1.5 seconds, without calling the route. */
  simulateFailure?: boolean;
  /** The session's AI requests so far and how to count one (TR-51). */
  aiBudget: AiBudget;
  /**
   * Confirm and rank on the proposal card, with the proposal as it is on screen and the chat's
   * first user message (`firstUserMessage()`), for the export's "What you asked for" (TR-52).
   */
  onConfirmProposal: (brief: SearchBrief, firstRequest: string | null) => void;
  /** Edit in form on the proposal card, with the proposal as it is on screen. */
  onEditProposal: (brief: SearchBrief) => void;
  /** The chat card's heading on the Criteria step: its id, and a ref so focus can go to it. */
  headingId?: string;
  headingRef?: Ref<HTMLHeadingElement>;
  /** A line under the message box, before the privacy note (the Criteria step's "Prefer clicking? Use the form"). */
  composerNote?: ReactNode;
}) {
  const { state, send, edit, resetChat, removeChip, dismissProposal, addNote } = useChatSession({
    records,
    layout,
    getCurrentBrief,
    opening,
    mode,
    simulateFailure,
    onSent: aiBudget.onSent,
    limitReached: !canUseAi(aiBudget.used),
  });
  const atLimit = !canUseAi(aiBudget.used);
  const budgetNotice = limitNotice(aiBudget.used);
  const { proposal } = state;
  const revise = mode === "revise";
  // On the Results step: what the proposal changes, compared with the confirmed brief now.
  const base = revise ? getCurrentBrief() : null;
  const changes = revise && proposal && base ? diffBriefs(base, proposal) : [];
  const marks = revise && proposal && base ? chipMarks(base, proposal) : {};
  // The opening line is the heading on the Results step, so the list starts at the first message.
  const shownItems = revise ? state.items.slice(1) : state.items;
  const latest = latestAnnouncement(state);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const inputId = useId();
  const helpId = useId();
  const counterId = useId();

  // Keep the newest item in view.
  useEffect(() => {
    const list = listRef.current;
    if (list) list.scrollTop = list.scrollHeight;
  }, [state.items.length, state.status]);

  // After `addNote()`, focus goes to the note once it is on screen.
  const addedNoteRef = useRef<HTMLLIElement>(null);
  const focusAddedNote = useRef(false);
  useEffect(() => {
    if (!focusAddedNote.current || !addedNoteRef.current) return;
    focusAddedNote.current = false;
    addedNoteRef.current.focus();
  });
  useImperativeHandle(ref, () => ({
    addNote: (text: string) => {
      focusAddedNote.current = true;
      addNote(text);
    },
  }));
  const lastItemId = state.items.at(-1)?.id;

  // What the live region says, fixed when a new item arrives, so the history isn't read again:
  // Cancel, removing a chip or a Save in the criteria summary change the proposal, not this text.
  // State adjusted while rendering, as React recommends for state that follows a prop.
  const liveText = latest && revise && proposal ? `${latest} ${changesAnnouncement(changes)}` : latest;
  const [announced, setAnnounced] = useState({ id: lastItemId, text: liveText });
  if (announced.id !== lastItemId) setAnnounced({ id: lastItemId, text: liveText });

  // On the Results step the card gives way to the "nothing to update" line when its last change
  // is removed. The focused remove button goes with it, so focus that line, which says why, but
  // only when focus was lost (a Save in the criteria summary keeps its own focus).
  const showNoChange = Boolean(proposal && revise && changes.length === 0);
  const noChangeRef = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    if (showNoChange && document.activeElement === document.body) noChangeRef.current?.focus();
  }, [showNoChange]);

  // After a failure: two AI failures in a row, or the AI turned off. Once per failure.
  const failureKey = state.status === "error" ? state.requestId : -1;
  useEffect(() => {
    if (failureKey === -1) return;
    const brief = fallbackBrief(state, getCurrentBrief(), mode);
    // After this render: switching announces the change, and the announcer can't flush mid-render.
    if (aiTurnedOff(state)) queueMicrotask(onAiUnavailable);
    else if (shouldSwitchToForm(state)) queueMicrotask(() => onTwoFailures?.(brief));
    // Only when a new failure arrives.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [failureKey]);

  const waiting = state.status === "waiting";
  const full = limitReached(state);
  const counter = characterCount(state.draft);

  // The topic pills and the suggested answers (Criteria step only): read from what is already
  // here, never sent or asked for.
  const summary = useMemo(() => (revise ? null : buildFileSummary(records, layout)), [revise, records, layout]);
  const sizes = useMemo(() => (summary ? sizeRanges(records, summary.employees.max) : []), [summary, records]);

  // The newest assistant message types out once, as if someone were writing it (`TypedText`).
  // Ids already typed out are kept, so a message never types twice; Restart chat clears them.
  // Until it has finished, what comes after it (a note) and the suggested answers wait.
  const [typedIds, setTypedIds] = useState<ReadonlySet<string>>(() => new Set());
  const lastAssistant = shownItems.findLast((item) => item.role === "assistant");
  const typingId = lastAssistant && !typedIds.has(lastAssistant.id) ? lastAssistant.id : null;
  const typingIndex = typingId === null ? -1 : shownItems.findIndex((item) => item.id === typingId);
  const visibleItems = typingIndex === -1 ? shownItems : shownItems.slice(0, typingIndex + 1);
  const markTyped = (id: string) => setTypedIds((ids) => (ids.has(id) ? ids : new Set(ids).add(id)));
  const keepNewestInView = () => {
    const list = listRef.current;
    if (list) list.scrollTop = list.scrollHeight;
  };

  // The search is ready when the AI has a proposal and its newest message, fully typed out, asks
  // nothing more, wherever a question would be (`asksQuestion()`: the AI sometimes adds a fact
  // after its question). Its ready message points to Confirm and rank instead, and "Your search"
  // appears above the message box.
  const searchReady =
    proposal !== null && !waiting && typingId === null && lastAssistant !== undefined && !asksQuestion(lastAssistant.content);

  // "Your search" (Chat first layout): the bar above the message box and the review card at the
  // end of the conversation. The bar appears the first time the search is ready (state adjusted
  // while rendering) and stays for the rest of the chat, so a later change updates it in place
  // instead of making it come and go; Restart chat hides it again. Until then the chat is only the
  // conversation and the progress bar. The bar's Review button opens and closes the card, which
  // closes when a message is sent: it never opens by itself, so the search shows once, not twice.
  const searchBrief = proposal ?? (revise ? null : getCurrentBrief());
  const matching = useMatchCount(records, searchBrief);
  const canConfirm = proposal !== null && hasAnyCriterion(proposal);
  const search: SearchState | null = searchBrief && {
    brief: searchBrief,
    ready: searchReady && canConfirm,
    canConfirm,
    matching,
    total: records.length,
  };
  const progress = summary && topicProgress(state.items, proposal ?? getCurrentBrief(), summary, searchReady && canConfirm);
  const suggestions =
    summary && progress && !waiting && !full && !atLimit && typingId === null ? chatSuggestions(progress, summary, sizes) : null;
  const [reviewOpen, setReviewOpen] = useState(false);
  const [barShown, setBarShown] = useState(false);
  if (search?.ready && !barShown) setBarShown(true);
  const reviewId = useId();
  const reviewRef = useRef<HTMLElement>(null);
  const reviewHeadingRef = useRef<HTMLHeadingElement>(null);
  // Once a message has typed out, what follows it (suggested answers, a note) comes into view.
  useEffect(() => {
    const list = listRef.current;
    if (typingId === null && list) list.scrollTop = list.scrollHeight;
  }, [typingId]);
  // When the card opens (Review), scroll so the AI's newest message and the card's top are in
  // view. Runs after the effect above, so it wins when both happen at once.
  useEffect(() => {
    const list = listRef.current;
    const card = reviewRef.current;
    if (!reviewOpen || !list || !card) return;
    const lastMessage = list.querySelector<HTMLElement>("ol > li:last-child");
    const top = Math.min(card.offsetTop, lastMessage?.offsetTop ?? card.offsetTop) - 16;
    const smooth = !window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    list.scrollTo({ top: Math.max(0, top), behavior: smooth ? "smooth" : "auto" });
  }, [reviewOpen]);
  const confirmSearch = () => {
    if (proposal) onConfirmProposal(proposal, firstUserMessage(state));
  };
  // The Criteria step's chat card fills the window from where it starts to the bottom, so
  // "Your search" and the message box are always on screen without scrolling the page.
  const cardRef = useRef<HTMLDivElement>(null);
  useFitToViewport(cardRef, !revise);

  function submit() {
    if (atLimit || !canSend(state, state.draft)) return;
    setReviewOpen(false);
    void send();
    inputRef.current?.focus();
  }

  function onKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    // Enter sends, Shift+Enter adds a line. Never while an input method is composing a character.
    if (event.key !== "Enter" || event.shiftKey || event.nativeEvent.isComposing) return;
    event.preventDefault();
    submit();
  }

  function startOver() {
    resetChat();
    setTypedIds(new Set());
    setBarShown(false);
    setReviewOpen(false);
    inputRef.current?.focus();
  }

  const conversation = visibleItems.length > 0 && (
    <ol aria-label={CHAT_TEXT.conversation} className="flex flex-col gap-6">
      {visibleItems.map((item) => (
        <ChatBubble
          key={item.id}
          item={item}
          noteRef={isAddedNote(item) && item.id === lastItemId ? addedNoteRef : undefined}
          typing={item.id === typingId}
          onTypingProgress={keepNewestInView}
          onTyped={() => markTyped(item.id)}
        />
      ))}
    </ol>
  );

  const liveRegion = (
    <div aria-live="polite" className="sr-only">
      {/* After the reply only, so the changes aren't read while waiting. */}
      {announced.text}
    </div>
  );

  const problems = (
    <>
      {state.error && state.failureKind && (
        <FailureMessage
          message={state.error}
          actions={failureActions(state.failureKind)}
          waiting={waiting || atLimit}
          onTryAgain={submit}
          onUseForm={() => onUseForm(fallbackBrief(state, getCurrentBrief(), mode))}
          onStartOver={startOver}
        />
      )}
      {full && (
        <p role="status" className="text-base text-ink">
          {CHAT_TEXT.limitReached}
        </p>
      )}
    </>
  );

  const restart = (
    <button type="button" onClick={startOver} className={buttonClasses("subtle", "xs", "shrink-0 cursor-pointer")}>
      {CHAT_TEXT.startOver}
    </button>
  );
  // The Criteria step's header: an icon button, with its words beside it where the card is wide
  // enough (still read by screen readers where they are hidden).
  const restartIcon = (
    <button
      type="button"
      onClick={startOver}
      title={CHAT_TEXT.startOver}
      className="group inline-flex h-9 shrink-0 cursor-pointer items-center gap-1.5 rounded-full border border-sand bg-white px-3 text-[13px] font-medium text-slate transition-colors hover:border-field hover:bg-ivory hover:text-ink @max-lg:px-2.5"
    >
      <Icon
        name="refresh"
        size={15}
        className="transition-transform duration-300 group-hover:-rotate-90 motion-reduce:transition-none motion-reduce:group-hover:rotate-0"
      />
      <span className="@max-lg:sr-only">{CHAT_TEXT.startOver}</span>
    </button>
  );

  const composer = (
    <div className="flex flex-col gap-2">
      <label htmlFor={inputId} className={revise ? "text-base font-semibold text-ink" : "sr-only"}>
        {CHAT_TEXT.messageLabel}
      </label>
      {/* Always rendered, so the count and the limit message are announced when they appear. */}
      <p role="status" className={budgetNotice ? "text-sm font-semibold text-ink" : "sr-only"}>
        {budgetNotice}
      </p>
      <div
        className={cn(
          "flex flex-col rounded-[1rem] border border-sand shadow-[0_1px_2px_rgb(15_23_42/0.04),0_4px_16px_-6px_rgb(15_23_42/0.08)] transition-[border-color,box-shadow] duration-150 focus-within:border-navy/60 focus-within:ring-4 focus-within:ring-navy/10",
          atLimit ? "bg-ivory" : "bg-white hover:border-field",
        )}
      >
        <textarea
          id={inputId}
          ref={inputRef}
          disabled={atLimit}
          value={state.draft}
          onChange={(event) => edit(event.target.value)}
          onKeyDown={onKeyDown}
          maxLength={MAX_USER_MESSAGE_CHARS}
          rows={1}
          placeholder={suggestions ? CHAT_TEXT.placeholderWithOptions : CHAT_TEXT.placeholder}
          aria-describedby={counter ? `${helpId} ${counterId}` : helpId}
          className="max-h-48 min-h-12 w-full resize-none bg-transparent px-4 pt-3.5 pb-1 text-[15px] leading-6 text-ink field-sizing-content placeholder:text-subtle focus:outline-none disabled:cursor-not-allowed"
        />
        <div className="flex items-center justify-between gap-3 px-2.5 pb-2.5 pl-4">
          <p id={helpId} className="min-w-0 truncate text-xs text-subtle @max-lg:sr-only">
            {CHAT_TEXT.messageHelp}
          </p>
          <div className="ml-auto flex items-center gap-2.5">
            {counter && (
              <p id={counterId} className="text-xs text-muted tabular-nums">
                {counter}
              </p>
            )}
            {/* Disabled while empty or waiting for a reply (canSend), so a message can't go twice. */}
            <button
              type="button"
              onClick={submit}
              disabled={atLimit || !canSend(state, state.draft)}
              aria-label={waiting ? CHAT_TEXT.thinking : CHAT_TEXT.send}
              className="flex size-9 shrink-0 cursor-pointer items-center justify-center rounded-full bg-navy text-white shadow-sm transition-[background-color,transform,box-shadow] duration-150 hover:bg-navy-deep hover:shadow-md active:scale-95 disabled:cursor-not-allowed disabled:bg-parchment disabled:text-subtle disabled:shadow-none disabled:active:scale-100 max-md:size-11"
            >
              {waiting ? (
                <span className="size-4 rounded-full border-2 border-current border-t-transparent motion-safe:animate-spin" />
              ) : (
                <Icon name="arrowUp" size={18} strokeWidth={2.25} />
              )}
            </button>
          </div>
        </div>
      </div>
      <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-1.5 px-1 text-xs leading-5 text-muted">
        {composerNote}
        <p className="inline-flex items-center gap-1.5">
          <Icon name="lock" size={12} className="shrink-0" />
          {CHAT_TEXT.privacy}
        </p>
      </div>
    </div>
  );

  // The compact chat on the Results step, inside that step's card.
  if (revise) {
    return (
      <div className="flex w-full flex-col gap-4">
        {(shownItems.length > 0 || waiting) && (
          <div ref={listRef} className="relative flex max-h-96 flex-col gap-4 overflow-y-auto rounded-[1rem] border border-sand bg-white p-4">
            {conversation}
            {waiting && <TypingIndicator />}
          </div>
        )}
        {liveRegion}
        {proposal &&
          (showNoChange ? (
            // A Save in the criteria summary, or removing the last changed chip, can make an open
            // proposal the same as the brief.
            <p ref={noChangeRef} tabIndex={-1} className="text-base text-ink focus:outline-none">
              {REVISE_TEXT.noChange}
            </p>
          ) : (
            <ProposalCard
              proposal={proposal}
              onRemove={removeChip}
              onConfirm={() => {
                onConfirmProposal(proposal, firstUserMessage(state));
                dismissProposal();
              }}
              onEditInForm={() => onEditProposal(proposal)}
              revise={{
                changes,
                marks,
                onCancel: () => {
                  dismissProposal();
                  inputRef.current?.focus();
                },
              }}
            />
          ))}
        {problems}
        {composer}
        <div className="flex">{restart}</div>
      </div>
    );
  }

  // The Criteria step's chat, "Chat first": one card, the conversation in a centred column, and
  // "Your search" (the search dock) just above the message box once the search is ready, so the
  // criteria and Confirm and rank are always in view from then on.
  const column = "mx-auto w-full max-w-5xl";
  return (
    <div
      ref={cardRef}
      className="@container flex min-h-110 w-full min-w-0 flex-col overflow-hidden rounded-[1rem] border border-sand bg-white shadow-[0_1px_2px_rgb(15_23_42/0.04),0_8px_24px_-12px_rgb(15_23_42/0.12)]"
    >
      <div className="flex items-center justify-between gap-x-4 border-b border-sand bg-white px-4 py-3.5 md:px-6">
        <div className="flex min-w-0 items-center gap-3">
          <AssistantAvatar size={40} online thinking={waiting} />
          <div className="min-w-0">
            <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
              <h3
                id={headingId}
                ref={headingRef}
                tabIndex={-1}
                className="truncate text-base font-semibold tracking-tight text-ink focus:outline-none"
              >
                {CHOOSER_TEXT.chatHeading}
              </h3>
              <span className="inline-flex items-center gap-1 rounded-full bg-parchment px-2 py-0.5 text-xs font-medium whitespace-nowrap text-slate">
                <Icon name="sheet" size={12} className="shrink-0 text-subtle" />
                {CHOOSER_TEXT.loaded(records.length)}
              </span>
            </div>
            <p className="mt-0.5 flex min-w-0 items-center gap-1.5 text-[13px] leading-snug text-muted">
              <span className="inline-flex shrink-0 items-center gap-1 font-medium text-green">
                <span aria-hidden="true" className="relative flex size-1.5">
                  <span className="absolute inline-flex size-full rounded-full bg-green-500 opacity-60 motion-safe:animate-ping" />
                  <span className="relative inline-flex size-1.5 rounded-full bg-green-600" />
                </span>
                {waiting ? CHAT_TEXT.thinking : HEADER_TEXT.online}
              </span>
              <span aria-hidden="true" className="text-field @max-md:hidden">
                {"\u00b7"}
              </span>
              <span className="truncate @max-md:hidden">{CHOOSER_TEXT.chatKnows}</span>
            </p>
          </div>
        </div>
        {restartIcon}
      </div>

      {progress && (
        <div className="border-b border-sand bg-white px-4 md:px-6">
          <div className={column}>
            <TopicProgressBar progress={progress} />
          </div>
        </div>
      )}

      <div
        ref={listRef}
        className="relative min-h-0 flex-1 overflow-y-auto overscroll-contain bg-white px-3 py-5 [scrollbar-gutter:stable] sm:px-4 md:px-6 md:py-6"
      >
        <div className={cn(column, "flex flex-col gap-6")}>
          {conversation}
          {search && reviewOpen && typingId === null && (
            <SearchReview
              ref={reviewRef}
              id={reviewId}
              search={search}
              proposal={proposal}
              headingRef={reviewHeadingRef}
              onRemove={removeChip}
              onConfirm={confirmSearch}
              onKeepChatting={() => {
                setReviewOpen(false);
                inputRef.current?.focus();
              }}
              onEditInForm={() => {
                if (proposal) onEditProposal(proposal);
                else onUseForm(null);
              }}
            />
          )}
          {suggestions && (
            <SuggestedAnswers
              // A new question starts with the short list.
              key={lastItemId}
              suggestions={suggestions}
              draft={state.draft}
              onPick={(draft) => {
                if (draft.length > MAX_USER_MESSAGE_CHARS) return;
                edit(draft);
                // With a keyboard, Enter then sends. On a touch screen, focus would open the on-screen keyboard over the options.
                if (window.matchMedia("(pointer: fine)").matches) inputRef.current?.focus({ preventScroll: true });
              }}
            />
          )}
          {waiting && <TypingIndicator />}
          {problems}
        </div>
      </div>
      {liveRegion}

      <div className="border-t border-sand bg-white px-3 pt-3 pb-3 sm:px-4 md:px-6 md:pb-4">
        <div className={cn(column, "flex flex-col gap-3")}>
          {search && barShown && (
            <SearchBar
              search={search}
              reviewOpen={reviewOpen}
              onToggleReview={() => setReviewOpen((open) => !open)}
              onConfirm={confirmSearch}
              reviewId={reviewId}
            />
          )}
          {composer}
        </div>
      </div>
    </div>
  );
}

/** The session's AI requests so far, and the call that counts one more (TR-51). Held by the wizard. */
export type AiBudget = { used: number; onSent: () => void };

/** A failure's message and its buttons (TR-50). In an alert, so it is read out when it appears. */
function FailureMessage({
  message,
  actions,
  waiting,
  onTryAgain,
  onUseForm,
  onStartOver,
}: {
  message: string;
  actions: ReturnType<typeof failureActions>;
  waiting: boolean;
  onTryAgain: () => void;
  onUseForm: () => void;
  onStartOver: () => void;
}) {
  const button = buttonClasses("outline", "xs", "cursor-pointer rounded-full! bg-white");
  return (
    <div
      role="alert"
      className="flex flex-col items-start gap-3 self-start rounded-[1rem] rounded-tl-md border border-red-200 bg-red-50 px-4 py-3.5 text-[15px] motion-safe:animate-rise sm:ml-11 sm:max-w-[78%]"
    >
      <p className="flex items-start gap-2.5 leading-relaxed font-medium text-red-700">
        <Icon name="alert" size={16} className="mt-1 shrink-0 text-red-600" />
        <span>{message}</span>
      </p>
      {actions.logIn && (
        <div className="flex flex-col items-start gap-1">
          {/* A new tab, so this page and everything on it stay as they are. */}
          <a href={LOGIN_PATH} target="_blank" rel="noopener noreferrer" className={buttonClasses("navy", "sm")}>
            {FALLBACK_TEXT.logInAgain}
          </a>
          <p className="text-sm text-ink">{FALLBACK_TEXT.logInHelp}</p>
        </div>
      )}
      <div className="flex flex-wrap gap-3">
        {actions.tryAgain && (
          <button type="button" onClick={onTryAgain} disabled={waiting} className={button}>
            {FALLBACK_TEXT.tryAgain}
          </button>
        )}
        {actions.startOverChat && (
          <button type="button" onClick={onStartOver} className={button}>
            {FALLBACK_TEXT.startOverChat}
          </button>
        )}
        {actions.useForm && (
          <button type="button" onClick={onUseForm} className={button}>
            {FALLBACK_TEXT.useForm}
          </button>
        )}
      </div>
    </div>
  );
}

/**
 * Where the interview is: the topic on the left ("Location"), the count on the right ("Step 2 of
 * 4", "Optional"), and a segmented bar of the four steps under them: done ones blue, the current
 * one light blue, all green with a tick once the search is ready ("Ready to confirm"). The step
 * names are a list for screen readers.
 */
function TopicProgressBar({ progress }: { progress: TopicProgress }) {
  const active = progress.ready || progress.active === null ? null : TOPIC_TEXT.names[progress.active];
  return (
    <div className="flex flex-col gap-2 py-3">
      <p className="flex items-center justify-between gap-4 text-[13px] leading-5">
        {active ? (
          <>
            <span className="font-semibold text-ink">{active}</span>
            <span className="font-medium text-muted tabular-nums">{progress.label}</span>
          </>
        ) : (
          <span className={cn("inline-flex items-center gap-1.5 font-semibold", progress.ready ? "text-green" : "text-ink")}>
            {progress.ready && <Icon name="check" size={14} strokeWidth={2.5} />}
            {progress.label}
          </span>
        )}
      </p>
      <ol aria-label={TOPIC_TEXT.progress} className="flex gap-1.5">
        {progress.topics.map(({ id, name, status }) => (
          <li
            key={id}
            aria-current={status === "active" ? "step" : undefined}
            className={cn(
              "h-1.5 flex-1 rounded-full transition-colors duration-500 motion-reduce:transition-none",
              progress.ready ? "bg-green-600" : status === "active" ? "bg-navy/35" : status === "done" ? "bg-navy" : "bg-sand",
            )}
          >
            <span className="sr-only">
              {name}
              {status === "done" && ` ${TOPIC_TEXT.done}`}
            </span>
          </li>
        ))}
      </ol>
    </div>
  );
}

/**
 * The options under the AI's question. Choosing one puts it in the message box (choosing it again
 * takes it out), so the user can add others or words of their own before sending.
 */
function SuggestedAnswers({
  suggestions,
  draft,
  onPick,
}: {
  suggestions: Suggestions;
  draft: string;
  /** The message box after a choice. */
  onPick: (draft: string) => void;
}) {
  const [showAll, setShowAll] = useState(false);
  const all = [...suggestions.options, ...suggestions.more];
  const chip =
    "inline-flex min-h-9 max-w-full cursor-pointer items-center gap-1.5 rounded-full border px-3.5 py-1.5 text-left text-[13px] leading-5 font-medium wrap-anywhere transition-[background-color,border-color,color,box-shadow,transform] duration-150 active:scale-[0.98] max-md:min-h-11 max-md:text-sm";
  return (
    <div className="flex flex-col gap-2 motion-safe:animate-rise sm:pl-11">
      {/* The group is named for screen readers by its aria-label. */}
      <p aria-hidden="true" className="flex items-center gap-1.5 text-xs font-medium text-subtle">
        <Icon name="sparkles" size={12} />
        {TOPIC_TEXT.suggestions}
      </p>
      <div role="group" aria-label={TOPIC_TEXT.suggestions} className="flex flex-wrap gap-2">
        {(showAll ? all : suggestions.options).map((option) => {
          const picked = isPicked(draft, option.text);
          return (
            <button
              key={option.text}
              type="button"
              aria-pressed={picked}
              onClick={() => onPick(pickOption(draft, option, all))}
              className={cn(
                chip,
                picked
                  ? "border-navy bg-mist text-navy shadow-xs ring-1 ring-navy/20"
                  : option.soft
                    ? "border-dashed border-field bg-white text-muted hover:border-navy/40 hover:text-navy"
                    : "border-sand bg-white text-ink shadow-xs hover:-translate-y-px hover:border-navy/40 hover:bg-mist hover:text-navy hover:shadow-sm",
              )}
            >
              {picked && <Icon name="check" size={14} strokeWidth={2.5} className="shrink-0" />}
              {option.label}
            </button>
          );
        })}
        {suggestions.showAll && (
          <button
            type="button"
            aria-expanded={showAll}
            onClick={() => setShowAll((value) => !value)}
            className={cn(chip, "border-dashed border-field bg-white text-muted hover:border-navy/40 hover:text-navy")}
          >
            {showAll ? TOPIC_TEXT.showFewer : suggestions.showAll}
          </button>
        )}
      </div>
    </div>
  );
}

/** The assistant's avatar beside its messages. Screen readers get "AI:" from the message. */
function AiTile({ thinking = false }: { thinking?: boolean }) {
  return <AssistantAvatar size={32} thinking={thinking} className="max-sm:hidden" />;
}

/** How long each thinking step shows before the next, in milliseconds. */
const THINKING_STEP_MS = 1600;

/**
 * While the AI answers: the avatar with a pulsing ring, three hopping dots, and a line that moves
 * from "Thinking" to "Looking at the options in your file" to "Writing a reply" and stays there.
 * Decorative: the Send button's label says "Thinking...".
 */
function TypingIndicator() {
  const [step, setStep] = useState(0);
  useEffect(() => {
    const timer = setInterval(
      () => setStep((current) => Math.min(current + 1, CHAT_TEXT.thinkingSteps.length - 1)),
      THINKING_STEP_MS,
    );
    return () => clearInterval(timer);
  }, []);
  return (
    <div aria-hidden="true" className="flex items-center gap-3 motion-safe:animate-rise">
      <AiTile thinking />
      <span className="flex items-center gap-1.5 rounded-[1rem] rounded-tl-md bg-parchment px-4 py-3.5">
        {["", "[animation-delay:160ms]", "[animation-delay:320ms]"].map((delay) => (
          <span key={delay} className={cn("size-2 rounded-full bg-subtle motion-safe:animate-hop", delay)} />
        ))}
      </span>
      <span key={step} className="text-sm text-muted motion-safe:animate-rise">
        {CHAT_TEXT.thinkingSteps[step]}...
      </span>
    </div>
  );
}

/**
 * One item: the user's on the right, the AI's on the left, notes in a peach box under the AI's
 * message. `noteRef` marks the newest added note (TR-47), which takes focus. With `typing`, the
 * AI's message types out (`TypedText`), calling `onTypingProgress` as it grows and `onTyped` at the end.
 */
function ChatBubble({
  item,
  noteRef,
  typing = false,
  onTypingProgress,
  onTyped,
}: {
  item: ChatItem;
  noteRef?: Ref<HTMLLIElement>;
  typing?: boolean;
  onTypingProgress?: () => void;
  onTyped?: () => void;
}) {
  if (item.role === "note") {
    return (
      <li
        ref={noteRef}
        tabIndex={noteRef ? -1 : undefined}
        className="max-w-[92%] self-start rounded-xl border border-peach-border bg-peach-soft px-3.5 py-2.5 text-sm leading-relaxed wrap-anywhere text-peach-text focus:outline-none motion-safe:animate-rise sm:ml-11 sm:max-w-[80%]"
      >
        {item.content}
      </li>
    );
  }
  const mine = item.role === "user";
  return (
    <li
      className={cn(
        "flex max-w-[94%] items-start gap-3 motion-safe:animate-rise sm:max-w-[82%] lg:max-w-[78%]",
        mine ? "self-end" : "self-start",
      )}
    >
      {!mine && <AiTile />}
      <div
        className={cn(
          "min-w-0 rounded-[1rem] px-4 py-3 text-[15px] leading-7 wrap-anywhere whitespace-pre-wrap",
          mine ? "rounded-tr-md bg-navy text-white shadow-sm shadow-navy/20" : "rounded-tl-md bg-parchment text-ink",
        )}
      >
        <span className="sr-only">{mine ? CHAT_TEXT.you : CHAT_TEXT.ai} </span>
        {mine ? item.content : <TypedText text={item.content} animate={typing} onProgress={onTypingProgress} onDone={onTyped} />}
      </div>
    </li>
  );
}
