/**
 * Capability: the Find contacts screen's rules (TR-66), the same pattern as `ai/intro-session.ts`.
 * The hook (`ui/discovery/use-discovery.ts`) and the components in `ui/discovery/` only render and
 * wire these up; every decision is made here.
 * Input: the screen's state, the actions the hook dispatches, the shortlist as it is shown (record
 * IDs and ranks), and the route's outcomes (`postDiscover()`).
 * Output: the next state (ticked businesses, the confirm box, each business's run, keyed by record
 * ID), the request for one business, which business starts next, and every word the screen shows.
 * Rules:
 * - **Ticking.** At most `MAX_BUSINESSES_PER_RUN` at once; ticking one more is refused with a
 *   notice, also announced in the live region. A row with no company can't be ticked. Only rows in the shortlist as shown can be
 *   ticked: each action that reads the ticks gets the shown rows and drops the others first. A row
 *   with a finished result runs again only when it is ticked again and confirmed. Try again (a
 *   failed row) and Search again (a result with a gap, or an unsearched one) open the confirm box
 *   for that row, which marks a business searched before. The Results table selects rows for more
 *   than searching, so it holds its own selection and asks for a run with `request-run`: exactly
 *   the rows given, under the same cap.
 * - **Running.** Confirm queues the ticked rows in rank order; `nextToStart()` starts them,
 *   `DISCOVERY_LIMITS.run.businessesAtOnce` at a time, and never past the run's cost cap. Nothing
 *   can be ticked while a run is going. Each request has its own `requestId`: a line for another
 *   request, or for a business no longer searching, is ignored. A logout, the switch turned off or
 *   the rate limit stops the rest of the queue with the same reason. Stop ends the run. When a
 *   business that already had a result is searched again and that fails or is stopped, the earlier
 *   result comes back, with the reason: it was paid for.
 * - **Leaving the page.** While a run is going, or a result isn't in the last Excel file
 *   downloaded (TR-67), leaving the page asks first. The download (`downloaded`) records exactly
 *   the results the file was made from, so one that came in while it was being made still warns.
 * Privacy: the request is `buildDiscoverRequest(row)`, exactly `{ business }` with the six fields
 * of `pickDiscoveryFields()`, built when the row is ticked; nothing else is ever sent, and nothing
 * for a row the user didn't tick and confirm. The state lives in React only: never stored, logged
 * or put in the URL.
 * This module is pure (no React, no I/O).
 */
import { APP_LABELS } from "../ai/app-labels";
import { routeVerification, type SearchCoverage, searchCoverage, type Verification } from "./contact-quality";
import { type DiscoverySource, FIELDS_TEXT, pickDiscoveryFields } from "./fields";
import { DISCOVERY_LIMITS } from "./limits";
import type { DiscoveryProgress, PostDiscoverResult } from "./post-discover";
import type { DiscoverRequest } from "./request-schema";
import { failedStages, isFailedSearch } from "./failed-searches";
import {
  EVIDENCE_LABEL_WORDS,
  PATHWAY_STATUS_WORDS,
  RESEARCH_STAGE_WORDS,
  ROUTE_SCOPE_WORDS,
  ROUTE_TYPE_WORDS,
  ROUTE_VALUE_KINDS,
  TARGET_STATUS_WORDS,
} from "./schema";
import type {
  ContactRoute,
  DiscoveryInput,
  EvidenceLabel,
  LimitKind,
  PathwayStatus,
  ResearchStage,
  ResultEnvelope,
  RouteScope,
  RouteType,
  TargetStatus,
} from "./types";

const { run, cost } = DISCOVERY_LIMITS;

/** Most businesses ticked for one run. */
const MAX_TICKED = run.businessesPerRun;
/** Businesses researched at the same time. */
export const BUSINESSES_AT_ONCE = run.businessesAtOnce;
/** Rounding room when adding up costs in dollars, so ten businesses at $0.30 stay within $3.00. */
const COST_ROUNDING_USD = 1e-9;

const usd = (amount: number) => `$${amount.toFixed(2)}`;
const businesses = (count: number) => `${count} ${count === 1 ? "business" : "businesses"}`;
/** "email trail" to "Email trail". */
const sentence = (words: string) => words.charAt(0).toUpperCase() + words.slice(1);

/** Why a search couldn't cover every step: a limit of the person's search, a step whose searches all failed, or a company website none of whose pages could be read. */
export type SearchGap = LimitKind | "searchFailed" | "siteUnread";

// Every word the Find contacts screen shows. Plain language, no em-dashes.
export const DISCOVERY_TEXT = Object.freeze({
  noCompany: FIELDS_TEXT.noCompany,

  findContacts: (count: number) => `${APP_LABELS.findContacts} (${count})`,
  /** The button while a run is going. */
  finding: "Finding contacts",
  noneTicked: "Tick the businesses you want contacts for, then click Find contacts.",
  overCap: `You can tick up to ${MAX_TICKED} businesses for one run. Untick one to choose another.`,
  /** The Results table's selection holds more than one run can take. */
  tooManySelected: (count: number) =>
    `One run can search up to ${MAX_TICKED} businesses. Deselect ${count - MAX_TICKED} to continue.`,
  running: "Finding contacts. You can stop at any time.",
  stop: "Stop",
  /** "About $0.42 for 3 businesses" */
  leaveWarning: "Contacts found here are lost if you leave or reload this page.",

  /** Beside "Searching" or a partial result: "9 of 11 sources read" */
  coverage: (checked: number, total: number) => `${checked} of ${total} sources read`,
  /** "2 of 5 done" */
  progress: (done: number, total: number) => `${done} of ${total} done`,

  confirm: {
    /** "Find contacts for 3 businesses?" */
    title: (count: number) => `Find contacts for ${businesses(count)}?`,
    /** Under the question. */
    body: "We search the web for a published contact at each one. You can stop at any time.",
    /** A tag beside a business that already has a result. */
    searchedBeforeTag: "Searched before",
    /** Verbatim, as agreed in TR-66. The six fields, nothing else. */
    whatIsSent:
      "For each one, only these details are sent to our server and used in web searches: company, city, state, website, contact name, contact title. Nothing else from your file.",
      /** "Each business costs up to $0.30 in web searches, so up to $0.90 for these 3. Up to 3 are searched at once." */
    costNote: (count: number) =>
      `Each business costs up to ${usd(cost.businessCapUsd)} in web searches, so up to ${usd(count * cost.businessCapUsd)} for ${count === 1 ? "this one" : `these ${count}`}. Up to ${BUSINESSES_AT_ONCE} are searched at once.`,
    demoNote: "The demo file's businesses are made up, so the web search won't find them.",
    /** "2 of these businesses have no website in your file, ..." */
    noWebsite: (count: number, total: number) =>
      `${count === total ? (total === 1 ? "This business has" : "These businesses have") : `${count} of these businesses have`} no website in your file, so their own website can't be read and a contact is less likely to be found.`,
    /** Under a business that already has a result. */
    searchedBefore: "Searched before: its result will be replaced, and it costs again.",
    listLabel: "Businesses",
    /** "1 Saguaro Metal Works" */
    item: (rank: number, company: string) => `${rank} ${company}`,
    cancel: "Cancel",
    find: APP_LABELS.findContacts,
  },

  status: {
    queued: "Queued",
    starting: "Searching: starting",
    /** "Searching: step 2 of 6 (Email trail)" */
    searching: (step: number, of: number, stage: ResearchStage) =>
      `Searching: step ${step} of ${of} (${sentence(RESEARCH_STAGE_WORDS[stage])})`,
    found: "Contact found",
    nextBest: "Next best option",
    /** Only unverified leads: no route to use first. */
    leadsOnly: "Leads only",
    /** The search has a real gap, named: never proof that nothing exists. One blocked source among many isn't a gap. */
    gap: {
      time: "Stopped at the time limit",
      cost: "Stopped at the cost limit",
      searches: "Stopped at the search limit",
      pages: "Stopped at the page limit",
      searchFailed: "Web search didn't answer",
      siteUnread: "Company website couldn't be read",
    } satisfies Record<SearchGap, string>,
    gapDetail: {
      time: "Not every step ran. Search again to try once more.",
      cost: "Not every step ran: this business reached its cost limit.",
      searches: "Not every step ran: this business reached its search limit.",
      pages: "Not every step ran: this business reached its page limit.",
      searchFailed: "At least one step got no answer, even when tried again. Search again later.",
      siteUnread: "Every other step ran, and no contact was found.",
    } satisfies Record<SearchGap, string>,
    /** The budget ran out before any web search. */
    notSearched: "Not searched",
    /** Only after the full search. */
    notFound: "Not found",
    failed: "Couldn't search",
    /** On a result kept because searching again failed or was stopped. */
    keptAfterRetry: (reason: string) => `Searching again didn't finish, so the earlier result is kept. ${reason}`,
  },
  /** On a failed row: tick it again and open the confirm box. */
  tryAgain: "Try again",
  /** On a result with a gap, or an unsearched one: the same. */
  searchAgain: "Search again",

  failure: {
    network: "Couldn't reach our server. Check your connection and try again.",
    badReply: "The search's reply couldn't be read. Try again.",
    serverError: "Something went wrong on our side. Try again in a moment.",
    sessionExpired: "Your login has expired. Log in again, then find contacts.",
    unavailable: "Finding contacts is not available right now.",
    rateLimited: "You've started a lot of contact searches. Wait a few minutes and try again.",
    noCredits: "Finding contacts is unavailable because the OpenAI account has no credits. Ask your administrator to add some, then try again.",
    badRequest: "The request couldn't be read. Refresh the page and try again.",
    stopped: "You stopped the run before this business finished. Searches it had already made may still be charged.",
    notStarted: "You stopped the run before this business was searched.",
    budget: `Not searched: the run's cost limit (${usd(cost.runCapUsd)}) was reached.`,
  },

  card: {
    /** "Your contact, Dana Ruiz: not found" */
    contactNotFound: (name: string) => `Your contact, ${name}: not found`,
    /** "Your contact, Dana Ruiz: possible email found, not verified" */
    contactLead: (name: string) => `Your contact, ${name}: possible email found, not verified`,
    /** "Your contact, Dana Ruiz: not found before the search stopped" */
    contactStopped: (name: string) => `Your contact, ${name}: not found before the search stopped`,
    /** "Your contact, Dana Ruiz: not found in the pages we could read" */
    contactUnread: (name: string) => `Your contact, ${name}: not found in the pages we could read`,
    /** "Your contact, Dana Ruiz: not searched" */
    contactNotSearched: (name: string) => `Your contact, ${name}: not searched`,
    noContactName: "Your list has no contact name we can search for at this business.",
    yourContact: "Your contact",
    nextBestRoute: "Next best option",
    otherRoutes: "Other ways in",
    leads: "Leads",
    lead: "Lead, not verified",
    source: "Source",
    newTab: "(opens in a new tab)",
    /** "Read 2026-12-01" when the page has no date. */
    readOn: (date: string) => `Read ${date}`,
    scope: (words: string) => `${sentence(words)} route`,
    why: "Why",
    cost: (amount: number) => `This business cost about ${usd(amount)} in web searches.`,
    copyEmail: "Copy email",
    copy: "Copy",
    copied: "Copied",
    copyManually: "Press Ctrl+C (or Cmd+C) to copy.",
    /** On a named person's route, when the AI is on (TR-67). */
    useForIntro: "Use for intro draft",
    /** "found on the company's website: saguaro.example/contact" */
    foundOnOwnSite: (page: string) => `found on the company's website: ${page}`,
    /** "found on another website: bizdirectory.example/saguaro" */
    foundOnOtherSite: (page: string) => `found on another website: ${page}`,
    foundBySearch: "found by the contact search",
  },

  /** "Desert Fab Co: contact found" */
  announce: (company: string, status: string) => `${company}: ${status.charAt(0).toLowerCase()}${status.slice(1)}`,
  stoppedAnnouncement: "Find contacts stopped.",
});

// ---------------------------------------------------------------------------------------------
// State
// ---------------------------------------------------------------------------------------------

/** A row the user can tick: its normalized record (record ID, the six fields) and its rank. */
export type TickableRow = DiscoverySource & { rank: number };

/** One row of the shortlist as it is shown: its record ID and rank. */
export type ShownRow = { recordId: string; rank: number };

/** A business with a result. `retryError`: why searching it again gave nothing, when this earlier result was kept. */
export type DoneRun = { status: "done"; company: string; contactName: string | null; result: ResultEnvelope; retryError?: string };

/**
 * One business in a run. The request is the one built when the row was ticked. `previous` is the
 * result the business already had, to go back to when this run fails.
 */
export type BusinessRun =
  | { status: "queued"; request: DiscoverRequest; previous?: DoneRun }
  | { status: "searching"; request: DiscoverRequest; requestId: number; progress: DiscoveryProgress | null; previous?: DoneRun }
  | DoneRun
  | { status: "failed"; company: string; message: string };

export type DiscoveryState = {
  /** The ticked rows, by record ID, each with its request. Shown in rank order. */
  ticked: Readonly<Record<string, DiscoverRequest>>;
  /** The confirm box is open. */
  confirming: boolean;
  /** Each business's latest run, by record ID. Kept until Start over, also for rows no longer shown. */
  runs: Readonly<Record<string, BusinessRun>>;
  /** The record IDs of the latest run, in the order they start (rank order). */
  runOrder: readonly string[];
  /** Why the last tick was refused (over the cap), or null. */
  notice: string | null;
  /** What the live region says; `count` makes the same words be announced again. */
  announcement: { text: string; count: number };
  /** The results in the last Excel file downloaded (TR-67), by record ID. */
  saved: Readonly<Record<string, ResultEnvelope>>;
};

export type DiscoveryAction =
  | { type: "toggle"; row: TickableRow; shown: readonly ShownRow[] }
  /** Try again or Search again on one row: ticks it and opens the confirm box. */
  | { type: "retry"; row: TickableRow; shown: readonly ShownRow[] }
  /** Find contacts or Retry on the Results table's selection: ticks exactly `rows` and opens the confirm box. */
  | { type: "request-run"; rows: readonly TickableRow[]; shown: readonly ShownRow[] }
  | { type: "clear-selection" }
  | { type: "open-confirm"; shown: readonly ShownRow[] }
  | { type: "cancel-confirm" }
  | { type: "confirm"; shown: readonly ShownRow[] }
  | { type: "start"; recordId: string; requestId: number }
  | ({ type: "progress"; recordId: string; requestId: number } & DiscoveryProgress)
  | { type: "done"; recordId: string; requestId: number; result: ResultEnvelope }
  | { type: "failed"; recordId: string; requestId: number; message: string; stopRun: boolean }
  | { type: "stop" }
  /** The Excel file was downloaded (TR-67), made from these results (`searchedBusinesses()`). */
  | { type: "downloaded"; searched: Readonly<Record<string, SearchedBusiness>> }
  | { type: "reset" };

export const initialDiscoveryState: DiscoveryState = Object.freeze({
  ticked: Object.freeze({}),
  confirming: false,
  runs: Object.freeze({}),
  runOrder: Object.freeze([]),
  notice: null,
  announcement: Object.freeze({ text: "", count: 0 }),
  saved: Object.freeze({}),
});

// ---------------------------------------------------------------------------------------------
// The request
// ---------------------------------------------------------------------------------------------

/**
 * The body for `/api/translator/discover` for one row: exactly `{ business }`, the six fields of
 * `pickDiscoveryFields()`, and nothing else. Null for a row with no company (it can't be researched).
 */
export function buildDiscoverRequest(row: DiscoverySource): DiscoverRequest | null {
  const picked = pickDiscoveryFields(row);
  return picked.ok ? { business: picked.fields } : null;
}

// ---------------------------------------------------------------------------------------------
// The reducer
// ---------------------------------------------------------------------------------------------

const recordIdOf = (row: DiscoverySource) => row.record.normalized.recordId;

/** True while any business of the run is queued or searching. */
export function isRunning(state: DiscoveryState): boolean {
  return Object.values(state.runs).some((entry) => entry.status === "queued" || entry.status === "searching");
}

/** The ticks of rows that are still shown, in rank order. */
function tickedShown(state: DiscoveryState, shown: readonly ShownRow[]): ShownRow[] {
  return [...shown].sort((a, b) => a.rank - b.rank).filter((row) => row.recordId in state.ticked);
}

/** Drops the ticks of rows no longer shown (omitted, or out after a new brief). */
function pruneTicks(state: DiscoveryState, shown: readonly ShownRow[]): DiscoveryState {
  const kept = tickedShown(state, shown);
  if (kept.length === Object.keys(state.ticked).length) return state;
  return { ...state, ticked: Object.fromEntries(kept.map(({ recordId }) => [recordId, state.ticked[recordId]])) };
}

const announce = (state: DiscoveryState, text: string): DiscoveryState["announcement"] => ({ text, count: state.announcement.count + 1 });

/** One more tick refused: the notice by the button, and the same words in the live region, so it is heard wherever the row is. */
const overCap = (state: DiscoveryState): DiscoveryState => ({
  ...state,
  notice: DISCOVERY_TEXT.overCap,
  announcement: announce(state, DISCOVERY_TEXT.overCap),
});

/** The company of a run's business, for labels. */
function companyOf(entry: BusinessRun): string {
  return entry.status === "queued" || entry.status === "searching" ? entry.request.business.company : entry.company;
}

/** The run's spending so far: the cost of every result of the latest run. */
function spentUsd(state: DiscoveryState): number {
  return state.runOrder.reduce((sum, id) => {
    const entry = state.runs[id];
    return entry?.status === "done" ? sum + entry.result.costUsd : sum;
  }, 0);
}

const searchingCount = (state: DiscoveryState) => Object.values(state.runs).filter((entry) => entry.status === "searching").length;

/**
 * True when one more business may start: what the run spent, plus the cap of each business still
 * searching and of the new one, stays within the run's cap ($3.00).
 */
function withinRunBudget(state: DiscoveryState): boolean {
  return spentUsd(state) + (searchingCount(state) + 1) * cost.businessCapUsd <= cost.runCapUsd + COST_ROUNDING_USD;
}

/** What a business that couldn't be searched becomes: the result it already had, with the reason, or failed. */
function failedRun(entry: Extract<BusinessRun, { status: "queued" | "searching" }>, message: string): BusinessRun {
  return entry.previous ? { ...entry.previous, retryError: message } : { status: "failed", company: companyOf(entry), message };
}

/** Marks every queued business of the run failed with `message`. */
function failQueued(state: DiscoveryState, message: string): DiscoveryState {
  const runs = { ...state.runs };
  for (const id of state.runOrder) {
    const entry = runs[id];
    if (entry?.status === "queued") runs[id] = failedRun(entry, message);
  }
  return { ...state, runs };
}

/**
 * After a business finishes: when nothing is searching and the next one can't start within the
 * run's budget, the rest of the queue is marked not searched, so the run ends.
 */
function settle(state: DiscoveryState): DiscoveryState {
  const queued = state.runOrder.some((id) => state.runs[id]?.status === "queued");
  if (!queued || searchingCount(state) > 0 || withinRunBudget(state)) return state;
  return failQueued(state, DISCOVERY_TEXT.failure.budget);
}

/** The searching entry `action` is for, or null when the line is late or for another request. */
function searchingEntry(state: DiscoveryState, action: { recordId: string; requestId: number }) {
  const entry = state.runs[action.recordId];
  return entry?.status === "searching" && entry.requestId === action.requestId ? entry : null;
}

export function discoveryReducer(state: DiscoveryState, action: DiscoveryAction): DiscoveryState {
  switch (action.type) {
    case "toggle": {
      if (isRunning(state) || state.confirming) return state;
      const current = pruneTicks(state, action.shown);
      const id = recordIdOf(action.row);
      if (!action.shown.some((row) => row.recordId === id)) return current;
      if (id in current.ticked) {
        const ticked = { ...current.ticked };
        delete ticked[id];
        return { ...current, ticked, notice: null };
      }
      const request = buildDiscoverRequest(action.row);
      if (request === null) return current;
      if (Object.keys(current.ticked).length >= MAX_TICKED) return overCap(current);
      return { ...current, ticked: { ...current.ticked, [id]: request }, notice: null };
    }

    case "retry": {
      if (isRunning(state) || state.confirming) return state;
      const current = pruneTicks(state, action.shown);
      const id = recordIdOf(action.row);
      if (!action.shown.some((row) => row.recordId === id)) return current;
      const request = buildDiscoverRequest(action.row);
      if (request === null) return current;
      if (!(id in current.ticked) && Object.keys(current.ticked).length >= MAX_TICKED) return overCap(current);
      return { ...current, ticked: { ...current.ticked, [id]: request }, confirming: true, notice: null };
    }

    case "request-run": {
      if (isRunning(state) || state.confirming) return state;
      const shownIds = new Set(action.shown.map((row) => row.recordId));
      const ticked: Record<string, DiscoverRequest> = {};
      for (const row of action.rows) {
        const request = shownIds.has(recordIdOf(row)) ? buildDiscoverRequest(row) : null;
        if (request !== null) ticked[recordIdOf(row)] = request;
      }
      const count = Object.keys(ticked).length;
      if (count === 0) return state;
      if (count > MAX_TICKED) return overCap(state);
      return { ...state, ticked, confirming: true, notice: null };
    }

    case "clear-selection":
      if (isRunning(state) || state.confirming) return state;
      return { ...state, ticked: {}, notice: null };

    case "open-confirm": {
      if (isRunning(state)) return state;
      const current = pruneTicks(state, action.shown);
      if (Object.keys(current.ticked).length === 0) return current;
      return { ...current, confirming: true, notice: null };
    }

    case "cancel-confirm":
      return state.confirming ? { ...state, confirming: false } : state;

    case "confirm": {
      if (!state.confirming || isRunning(state)) return state;
      const order = tickedShown(state, action.shown).map(({ recordId }) => recordId);
      if (order.length === 0) return { ...state, confirming: false, ticked: {} };
      const runs = { ...state.runs };
      for (const id of order) {
        const before = runs[id];
        runs[id] = { status: "queued", request: state.ticked[id], ...(before?.status === "done" && { previous: before }) };
      }
      return { ...state, confirming: false, ticked: {}, runs, runOrder: order, notice: null };
    }

    case "start": {
      const entry = state.runs[action.recordId];
      if (entry?.status !== "queued") return state;
      const searching: BusinessRun = {
        status: "searching",
        request: entry.request,
        requestId: action.requestId,
        progress: null,
        ...(entry.previous && { previous: entry.previous }),
      };
      return { ...state, runs: { ...state.runs, [action.recordId]: searching } };
    }

    case "progress": {
      const entry = searchingEntry(state, action);
      if (!entry) return state;
      const progress = { step: action.step, of: action.of, stage: action.stage };
      return { ...state, runs: { ...state.runs, [action.recordId]: { ...entry, progress } } };
    }

    case "done": {
      const entry = searchingEntry(state, action);
      if (!entry) return state;
      const { company, contactName } = entry.request.business;
      const done: BusinessRun = { status: "done", company, contactName, result: action.result };
      const next = { ...state, runs: { ...state.runs, [action.recordId]: done } };
      return settle({ ...next, announcement: announce(state, DISCOVERY_TEXT.announce(company, statusOfResult(action.result).text)) });
    }

    case "failed": {
      const entry = searchingEntry(state, action);
      if (!entry) return state;
      const company = entry.request.business.company;
      const failed = failedRun(entry, action.message);
      let next: DiscoveryState = { ...state, runs: { ...state.runs, [action.recordId]: failed } };
      if (action.stopRun) next = failQueued(next, action.message);
      return settle({ ...next, announcement: announce(state, DISCOVERY_TEXT.announce(company, DISCOVERY_TEXT.status.failed)) });
    }

    case "stop": {
      if (!isRunning(state)) return state;
      const runs = { ...state.runs };
      for (const [id, entry] of Object.entries(runs)) {
        if (entry.status === "queued") runs[id] = failedRun(entry, DISCOVERY_TEXT.failure.notStarted);
        if (entry.status === "searching") runs[id] = failedRun(entry, DISCOVERY_TEXT.failure.stopped);
      }
      return { ...state, runs, announcement: announce(state, DISCOVERY_TEXT.stoppedAnnouncement) };
    }

    case "downloaded": {
      // Added to the earlier downloads: a file can hold only some of the businesses.
      const saved: Record<string, ResultEnvelope> = { ...state.saved };
      for (const [id, { result }] of Object.entries(action.searched)) saved[id] = result;
      return { ...state, saved };
    }

    case "reset":
      return initialDiscoveryState;
  }
}

/**
 * The queued business to start next, in rank order, or null: none is queued,
 * `BUSINESSES_AT_ONCE` are already searching, or one more could pass the run's cost cap.
 */
export function nextToStart(state: DiscoveryState): string | null {
  if (searchingCount(state) >= BUSINESSES_AT_ONCE || !withinRunBudget(state)) return null;
  return state.runOrder.find((id) => state.runs[id]?.status === "queued") ?? null;
}

// ---------------------------------------------------------------------------------------------
// The route's outcome
// ---------------------------------------------------------------------------------------------

/** What `discoverOutcome()` gives: a `done` or `failed` action, without the record and request it answers. */
export type DiscoverOutcome = { type: "done"; result: ResultEnvelope } | { type: "failed"; message: string; stopRun: boolean };

/**
 * Turns `postDiscover()`'s result (anything but `aborted`, which the hook drops) into `done` or
 * `failed`. The route's own message is shown when it sent one. A logout (401), discovery switched
 * off (503), the rate limit (429) and an account with no credits hit every business, so they stop the rest of the queue.
 */
export function discoverOutcome(outcome: Exclude<PostDiscoverResult, { kind: "aborted" }>): DiscoverOutcome {
  const text = DISCOVERY_TEXT.failure;
  switch (outcome.kind) {
    case "ok":
      return { type: "done", result: outcome.result };
    case "session-expired":
      return { type: "failed", message: outcome.error ?? text.sessionExpired, stopRun: true };
    case "unavailable":
      return { type: "failed", message: outcome.error ?? text.unavailable, stopRun: true };
    case "rate-limited":
      return { type: "failed", message: outcome.error ?? text.rateLimited, stopRun: true };
    case "no-credits":
      return { type: "failed", message: outcome.error ?? text.noCredits, stopRun: true };
    case "bad-request":
      return { type: "failed", message: outcome.error ?? text.badRequest, stopRun: false };
    case "server-error":
      return { type: "failed", message: outcome.error ?? text.serverError, stopRun: false };
    case "bad-reply":
      return { type: "failed", message: text.badReply, stopRun: false };
    case "network":
      return { type: "failed", message: text.network, stopRun: false };
  }
}

// ---------------------------------------------------------------------------------------------
// What the screen shows
// ---------------------------------------------------------------------------------------------

/** The kinds of result. */
export type ResultKind = "found" | "next-best" | "leads-only" | "incomplete" | "not-searched" | "not-found";

const GAP_OF_STOP: Readonly<Partial<Record<ResultEnvelope["reasonForStop"], SearchGap>>> = Object.freeze({
  time_limit: "time",
  cost_limit: "cost",
  search_limit: "searches",
  page_limit: "pages",
});

/** The gap in the person's search, or null when it was complete. The research decided it (`targetStatus`); this only names it. */
export function searchGap(result: ResultEnvelope): SearchGap | null {
  // When no search at all was answered, the limit was only where the retries ran out: the web search is the reason.
  const searches = result.trace.filter((entry) => entry.query !== null);
  if (result.targetStatus === "unresolved_at_limit" && searches.length > 1 && searches.every(isFailedSearch)) return "searchFailed";
  if (result.targetStatus === "unresolved_at_limit") return GAP_OF_STOP[result.reasonForStop] ?? "searchFailed";
  if (result.targetStatus !== "access_limited") return null;
  // Research reads the homepage first, so a site none of whose pages could be read has a first entry that failed.
  // (The trace also holds the Next Best Option's searches, which may have answered where the person's didn't.)
  const homepageUnread = result.trace[0]?.url !== null && result.trace[0]?.accessLimit !== null;
  return failedStages(result.trace).length > 0 || !homepageUnread ? "searchFailed" : "siteUnread";
}

/**
 * Contact found: the person's email was accepted. Next best option: another route to use first.
 * Without either: Leads only (only unverified leads), Not searched (the budget ran out first),
 * incomplete (a real gap, shown by its own name: `searchGap()`), or Not found, which is said only
 * after the full search.
 */
export function resultKind(result: ResultEnvelope): ResultKind {
  if (result.targetStatus === "accepted") return "found";
  if (result.primaryRouteId !== null) return "next-best";
  if (result.leadIds.length > 0) return "leads-only";
  if (result.targetStatus === "not_searched") return "not-searched";
  return searchGap(result) === null ? "not-found" : "incomplete";
}

/** A row's status, as words and a kind (for its mark: never colour alone). */
export type StatusView = {
  kind: "queued" | "searching" | ResultKind | "failed";
  text: string;
  /** The reason, for "Couldn't search" and for a search with a gap. */
  detail: string | null;
};

const RESULT_STATUS_WORDS: Readonly<Record<Exclude<ResultKind, "incomplete">, string>> = Object.freeze({
  found: DISCOVERY_TEXT.status.found,
  "next-best": DISCOVERY_TEXT.status.nextBest,
  "leads-only": DISCOVERY_TEXT.status.leadsOnly,
  "not-searched": DISCOVERY_TEXT.status.notSearched,
  "not-found": DISCOVERY_TEXT.status.notFound,
});

function statusOfResult(result: ResultEnvelope): StatusView {
  const kind = resultKind(result);
  if (kind !== "incomplete") return { kind, text: RESULT_STATUS_WORDS[kind], detail: null };
  const gap = searchGap(result) as SearchGap;
  return { kind, text: DISCOVERY_TEXT.status.gap[gap], detail: DISCOVERY_TEXT.status.gapDetail[gap] };
}

/** The status words of a result, as the row shows them ("Next best option"): for the Excel file (TR-67). */
export const resultStatusText = (result: ResultEnvelope): string => statusOfResult(result).text;

/** A business run's status. */
export function statusView(entry: BusinessRun): StatusView {
  const words = DISCOVERY_TEXT.status;
  switch (entry.status) {
    case "queued":
      return { kind: "queued", text: words.queued, detail: null };
    case "searching":
      return {
        kind: "searching",
        text: entry.progress === null ? words.starting : words.searching(entry.progress.step, entry.progress.of, entry.progress.stage),
        detail: null,
      };
    case "done": {
      const status = statusOfResult(entry.result);
      return entry.retryError === undefined ? status : { ...status, detail: words.keptAfterRetry(entry.retryError) };
    }
    case "failed":
      return { kind: "failed", text: words.failed, detail: entry.message };
  }
}

/** How far a business's search got, whatever it found. The Results table filters and sorts by it. */
export const SEARCH_STATES = ["not-started", "pending", "searching", "completed", "partial", "failed"] as const;
export type SearchState = (typeof SEARCH_STATES)[number];
export const SEARCH_STATE_WORDS = Object.freeze({
  "not-started": "Not searched yet",
  pending: "Pending",
  searching: "Searching",
  completed: "Completed",
  partial: "Partially completed",
  failed: "Failed",
} satisfies Record<SearchState, string>);

/** Partially completed: the search has a named gap (`searchGap()`), or the budget ran out before it began. */
export function resultSearchState(result: ResultEnvelope): "completed" | "partial" {
  return result.targetStatus === "not_searched" || searchGap(result) !== null ? "partial" : "completed";
}

export function searchState(entry: BusinessRun | undefined): SearchState {
  switch (entry?.status) {
    case undefined:
      return "not-started";
    case "queued":
      return "pending";
    case "searching":
      return "searching";
    case "failed":
      return "failed";
    case "done":
      return resultSearchState(entry.result);
  }
}

/** How much of the latest run is finished: "2 of 5". */
export function runProgress(state: DiscoveryState): { done: number; total: number } {
  const left = state.runOrder.filter((id) => state.runs[id]?.status === "queued" || state.runs[id]?.status === "searching").length;
  return { done: state.runOrder.length - left, total: state.runOrder.length };
}

/** What one row shows for Find contacts. */
export type RowDiscovery = {
  /** The tick box is ticked. */
  ticked: boolean;
  /** The row has a company, so it can be ticked. */
  canTick: boolean;
  /** How far the row's search got. */
  state: SearchState;
  /** The step a search is on, or null when it isn't searching or hasn't said yet. */
  progress: DiscoveryProgress | null;
  /** How many of its sources could be read, once there is a result. */
  coverage: SearchCoverage | null;
  /** The row's latest run, or null when it never ran. */
  status: StatusView | null;
  /** The result card, once there is a result. */
  result: ResultCardView | null;
  /** "Try again" (a failed row) or "Search again" (a search with a gap, or an unsearched one), or null. */
  retry: string | null;
};

/** The retry button's words: a failed search, or one with a gap, even when it found something. Null otherwise. */
function retryLabel(state: SearchState): string | null {
  if (state === "failed") return DISCOVERY_TEXT.tryAgain;
  return state === "partial" ? DISCOVERY_TEXT.searchAgain : null;
}

export function rowDiscovery(state: DiscoveryState, row: DiscoverySource): RowDiscovery {
  const id = recordIdOf(row);
  const entry = state.runs[id];
  const status = entry ? statusView(entry) : null;
  const canTick = pickDiscoveryFields(row).ok;
  const search = searchState(entry);
  return {
    ticked: id in state.ticked,
    canTick,
    state: search,
    progress: entry?.status === "searching" ? entry.progress : null,
    coverage: entry?.status === "done" ? searchCoverage(entry.result) : null,
    status,
    result: entry?.status === "done" ? resultCardView(entry.result, entry.contactName) : null,
    retry: canTick ? retryLabel(search) : null,
  };
}

/** The Find contacts bar: the button, why it is disabled, and what the run is doing. */
export type FindContactsBar = {
  label: string;
  /** Disabled, with `reason` below it: nothing ticked, or a run going. */
  disabled: boolean;
  reason: string | null;
  running: boolean;
  /** Ticked rows that are shown: Clear ticks shows when there is one. */
  count: number;
  /** That results are lost on leaving the page, while there are any (`shouldWarnOnLeave()`). */
  leaveWarning: string | null;
};

export function findContactsBar(state: DiscoveryState, shown: readonly ShownRow[]): FindContactsBar {
  const count = tickedShown(state, shown).length;
  const running = isRunning(state);
  const reason = running ? DISCOVERY_TEXT.running : (state.notice ?? (count === 0 ? DISCOVERY_TEXT.noneTicked : null));
  return {
    label: DISCOVERY_TEXT.findContacts(count),
    disabled: running || count === 0,
    reason,
    running,
    count,
    leaveWarning: shouldWarnOnLeave(state) ? DISCOVERY_TEXT.leaveWarning : null,
  };
}

/** One business in the confirm box. `searchedBefore`: it has a result, which a new search replaces. */
export type ConfirmItem = { recordId: string; rank: number; company: string; business: DiscoveryInput; searchedBefore: boolean };

/** The confirm box's list: the ticked rows that are shown, in rank order, with exactly what is sent. */
export function confirmItems(state: DiscoveryState, shown: readonly ShownRow[]): ConfirmItem[] {
  return tickedShown(state, shown).map(({ recordId, rank }) => {
    const { business } = state.ticked[recordId];
    return { recordId, rank, company: business.company, business, searchedBefore: state.runs[recordId]?.status === "done" };
  });
}

/** How many of the businesses have no website to research from (the synthetic layout has none). */
export function withoutWebsite(items: readonly { business: DiscoveryInput }[]): number {
  return items.filter(({ business }) => business.website === null).length;
}

/** A host under a domain reserved for tests and examples (RFC 2606, RFC 6761). */
function isTestHost(host: string): boolean {
  return /(^|\.)example\.(com|net|org)$/.test(host) || /(^|\.)(example|invalid|test|localhost)$/.test(host);
}

/** True when a business's website is on a reserved test domain (`.example`): the demo files' made-up businesses. */
export function usesTestDomains(items: readonly { business: DiscoveryInput }[]): boolean {
  return items.some(({ business }) => business.website !== null && isTestHost(new URL(business.website).hostname));
}

/**
 * True while leaving the page would lose something paid for: a run going, or a result that isn't
 * in the last Excel file downloaded (TR-67).
 */
export function shouldWarnOnLeave(state: DiscoveryState): boolean {
  return isRunning(state) || Object.entries(state.runs).some(([id, entry]) => entry.status === "done" && state.saved[id] !== entry.result);
}

/** Businesses of the run still queued or searching: the Export step says their results aren't in the file yet. */
export function stillSearching(state: DiscoveryState): number {
  return Object.values(state.runs).filter((entry) => entry.status === "queued" || entry.status === "searching").length;
}

/** One searched business, as the Excel file gets it (TR-67): its company and its result. */
export type SearchedBusiness = { company: string; result: ResultEnvelope };

/** Every business with a result, by record ID: what the Excel file's contact columns and Contacts sheet are made from. */
export function searchedBusinesses(state: DiscoveryState): Readonly<Record<string, SearchedBusiness>> {
  const searched: Record<string, SearchedBusiness> = {};
  for (const [id, entry] of Object.entries(state.runs)) {
    if (entry.status === "done") searched[id] = { company: entry.company, result: entry.result };
  }
  return searched;
}

/** One business Find contacts couldn't search, as the Excel file gets it: its company and why. */
export type FailedBusiness = { company: string; reason: string };

/** Every business whose latest run failed or was stopped, by record ID: the Excel file lists them as "Couldn't search". */
export function failedBusinesses(state: DiscoveryState): Readonly<Record<string, FailedBusiness>> {
  const failed: Record<string, FailedBusiness> = {};
  for (const [id, entry] of Object.entries(state.runs)) {
    if (entry.status === "failed") failed[id] = { company: entry.company, reason: entry.message };
  }
  return failed;
}

// ---------------------------------------------------------------------------------------------
// The result card
// ---------------------------------------------------------------------------------------------

/** A result's machine values in the words the card and the Excel file show, in sentence case. */
export const RESULT_WORDS = Object.freeze({
  /** "Not established after the full search" */
  targetStatus: (status: TargetStatus) => sentence(TARGET_STATUS_WORDS[status]),
  /** "Qualified email lead only" */
  pathwayStatus: (status: PathwayStatus) => sentence(PATHWAY_STATUS_WORDS[status]),
  /** "Branch inbox" */
  routeType: (type: RouteType) => sentence(ROUTE_TYPE_WORDS[type]),
  /** "Local" */
  scope: (scope: RouteScope) => sentence(ROUTE_SCOPE_WORDS[scope]),
  /** "Officially published" */
  evidenceLabel: (label: EvidenceLabel) => sentence(EVIDENCE_LABEL_WORDS[label]),
});

/** Where a route was found: its first source page, its title, and its date (or when we read it). */
export type RouteSource = { url: string; title: string | null; date: string; firstParty: boolean };

/** The first page that shows `route`, or null when the result has no such page. */
export function routeSource(route: ContactRoute, result: ResultEnvelope): RouteSource | null {
  const evidence = result.evidence.find((item) => item.evidenceId === route.evidenceIds[0]);
  if (evidence === undefined) return null;
  return {
    url: evidence.url,
    title: evidence.sourceTitle,
    date: evidence.publishedDate === "unknown" ? DISCOVERY_TEXT.card.readOn(evidence.accessedAt.slice(0, 10)) : evidence.publishedDate,
    firstParty: evidence.party === "first",
  };
}

/** "saguaro.example/contact": a page's address without `https://`, the query or a lone `/`. */
function pageText(url: string): string {
  const { host, pathname } = new URL(url);
  return pathname === "/" ? host : `${host}${pathname}`;
}

/**
 * A named person the intro draft can be addressed to (TR-67): their name and role, and where
 * they were found, for the intro panel's "Addressed to" line. Never their email.
 */
export type IntroContact = { name: string; role: string | null; foundOn: string };

/**
 * The person on `route`, when an intro can be addressed to them: an accepted named-person route
 * (the person in the row, or another named person), never a lead, and never an inbox, form, page
 * or phone, which can't be addressed by name. Null otherwise.
 */
export function introContactOf(route: ContactRoute, result: ResultEnvelope): IntroContact | null {
  const named = route.routeType === "intended_named" || route.routeType === "alternative_named";
  if (!named || route.recipientName === null || result.leadIds.includes(route.routeId)) return null;
  const source = routeSource(route, result);
  const { card } = DISCOVERY_TEXT;
  const foundOn =
    source === null ? card.foundBySearch : (source.firstParty ? card.foundOnOwnSite : card.foundOnOtherSite)(pageText(source.url));
  return { name: route.recipientName, role: route.recipientRole, foundOn };
}

/**
 * One contact route, as the card shows it. Emails and phone numbers are plain text, never links;
 * the page a route was found on is one (`SourceLink`), since the schema only lets a public http(s)
 * address through.
 */
export type RouteView = {
  routeId: string;
  /** Verified, or not (a lead, or a label short of it). */
  verification: Verification;
  /** "Branch inbox" */
  type: string;
  /** The email, page address or phone number. */
  value: string;
  /** "Copy email" for an email, "Copy" for a page or a phone number. */
  copyLabel: string;
  /** The value is a web page (a contact form or page), so it can be opened. */
  isPage: boolean;
  /** "Dana Ruiz, Owner", or null. */
  recipient: string | null;
  /** "Local route" */
  scope: string;
  /** "Officially published" */
  label: string;
  /** The first page that shows it, and its date (or when we read it). */
  source: { url: string; date: string } | null;
  dateNote: string | null;
  nextAction: string;
  /** The named person an intro can be addressed to (TR-67), or null (an inbox, a form, a lead). */
  introContact: IntroContact | null;
};

export type ResultCardView = {
  kind: ResultKind;
  /** The row's status words (`statusView()`). */
  heading: string;
  /** The route to use first (the person's own for Contact found), or null. */
  primary: RouteView | null;
  /** Unless Contact found: the person in the row, shown as not found or not searched. */
  person: string | null;
  /** The other established routes. */
  others: RouteView[];
  /** Leads, kept apart and marked "Lead, not verified". */
  leads: RouteView[];
  /** The result's explanation, written by code (`RESULT_TEXT`). */
  explanation: string;
  /** What kept the search from covering every step, for a card that shows a route or a lead; else null. */
  gap: string | null;
  cost: string;
};

function routeView(route: ContactRoute, result: ResultEnvelope): RouteView {
  const source = routeSource(route, result);
  const recipient = [route.recipientName, route.recipientRole].filter((part) => part !== null).join(", ");
  return {
    routeId: route.routeId,
    verification: routeVerification(route, result),
    type: RESULT_WORDS.routeType(route.routeType),
    value: route.value,
    copyLabel: ROUTE_VALUE_KINDS[route.routeType] === "email" ? DISCOVERY_TEXT.card.copyEmail : DISCOVERY_TEXT.card.copy,
    isPage: ROUTE_VALUE_KINDS[route.routeType] === "https_url",
    recipient: recipient === "" ? null : recipient,
    scope: DISCOVERY_TEXT.card.scope(ROUTE_SCOPE_WORDS[route.scope]),
    label: RESULT_WORDS.evidenceLabel(route.evidenceLabel),
    source: source === null ? null : { url: source.url, date: source.date },
    dateNote: route.dateNote,
    nextAction: route.nextAction,
    introContact: introContactOf(route, result),
  };
}

/** The line about the person in the row, for a result that didn't accept their email. */
function personLine(result: ResultEnvelope, contactName: string | null): string {
  const { card } = DISCOVERY_TEXT;
  if (contactName === null) return card.noContactName;
  if (result.targetStatus === "not_searched") return card.contactNotSearched(contactName);
  if (result.routes.some((route) => route.routeType === "intended_named" && result.leadIds.includes(route.routeId))) return card.contactLead(contactName);
  const gap = searchGap(result);
  if (gap === "searchFailed" || gap === "siteUnread") return card.contactUnread(contactName);
  if (gap !== null) return card.contactStopped(contactName);
  return card.contactNotFound(contactName);
}

/**
 * The card for one result. The person in the row is shown as "not found" (or "not
 * searched") unless their email was accepted; another person or inbox is only ever the next
 * best option, never in their place.
 */
export function resultCardView(result: ResultEnvelope, contactName: string | null): ResultCardView {
  const kind = resultKind(result);
  const byId = new Map(result.routes.map((route) => [route.routeId, route]));
  const views = (ids: readonly string[]) => ids.flatMap((id) => (byId.has(id) ? [routeView(byId.get(id) as ContactRoute, result)] : []));
  const gap = searchGap(result);
  const primary = result.primaryRouteId === null ? null : (views([result.primaryRouteId])[0] ?? null);
  return {
    kind,
    heading: statusOfResult(result).text,
    primary,
    person: kind === "found" ? null : personLine(result, contactName),
    others: views(result.otherRouteIds),
    leads: views(result.leadIds),
    explanation: result.explanation,
    gap: gap === null || kind === "incomplete" ? null : `${DISCOVERY_TEXT.status.gap[gap]}.`,
    cost: DISCOVERY_TEXT.card.cost(result.costUsd),
  };
}
