import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { worldResult } from "../__fixtures__/discover-harness";
import { fullRsRecord } from "../__fixtures__/rs-row";
import type { NormalizedRecord, Text } from "../normalize/types";
import {
  BUSINESSES_AT_ONCE,
  buildDiscoverRequest,
  confirmItems,
  type DiscoveryAction,
  discoveryReducer,
  type DiscoveryState,
  DISCOVERY_TEXT,
  discoverOutcome,
  failedBusinesses,
  findContactsBar,
  initialDiscoveryState,
  introContactOf,
  isRunning,
  nextToStart,
  runProgress,
  SEARCH_STATE_WORDS,
  searchState,
  RESULT_WORDS,
  resultCardView,
  resultKind,
  resultStatusText,
  routeSource,
  rowDiscovery,
  searchedBusinesses,
  shouldWarnOnLeave,
  type ShownRow,
  statusView,
  stillSearching,
  type TickableRow,
  usesTestDomains,
  withoutWebsite,
} from "./discovery-session";
import { DISCOVERY_LIMITS } from "./limits";
import type { ResultEnvelope } from "./types";

const known = (value: string): Text => ({ known: true, original: value, value });
const blank: Text = { known: false, reason: "blank", original: null };

/** An invented Reference Solutions row with its own record ID, company and rank. */
function row(n: number, changes: Partial<NormalizedRecord> = {}): TickableRow {
  const base = fullRsRecord().normalized;
  const id = `SYN-${String(n).padStart(4, "0")}`;
  return { rank: n, record: { normalized: { ...base, recordId: id, company: known(`Synthetic Fixture Co ${n}`), ...changes } } };
}

const ROWS = Array.from({ length: 12 }, (_, index) => row(index + 1));
const SHOWN: ShownRow[] = ROWS.map((r) => ({ recordId: r.record.normalized.recordId, rank: r.rank }));

const reduce = (state: DiscoveryState, ...actions: DiscoveryAction[]) => actions.reduce(discoveryReducer, state);
const tick = (...rows: TickableRow[]): DiscoveryAction[] => rows.map((r) => ({ type: "toggle", row: r, shown: SHOWN }));

/** Ticks `rows`, confirms, and gives the state. */
const confirmed = (...rows: TickableRow[]) =>
  reduce(initialDiscoveryState, ...tick(...rows), { type: "open-confirm", shown: SHOWN }, { type: "confirm", shown: SHOWN });

/** The result envelope the real route gives for a fake-web world. */
const resultFor = worldResult;

describe("ticking", () => {
  it("toggling ticks and unticks a row", () => {
    const once = reduce(initialDiscoveryState, ...tick(ROWS[0]));
    expect(Object.keys(once.ticked)).toEqual(["SYN-0001"]);
    expect(rowDiscovery(once, ROWS[0]).ticked).toBe(true);
    const twice = reduce(once, ...tick(ROWS[0]));
    expect(twice.ticked).toEqual({});
  });

  it(`the cap holds: at most ${DISCOVERY_LIMITS.run.businessesPerRun}, and one more is refused with a notice`, () => {
    const ten = reduce(initialDiscoveryState, ...tick(...ROWS.slice(0, 10)));
    expect(Object.keys(ten.ticked)).toHaveLength(10);
    const eleven = reduce(ten, ...tick(ROWS[10]));
    expect(Object.keys(eleven.ticked)).toHaveLength(10);
    expect(eleven.ticked).not.toHaveProperty("SYN-0011");
    expect(eleven.notice).toBe(DISCOVERY_TEXT.overCap);
    expect(findContactsBar(eleven, SHOWN).reason).toBe(DISCOVERY_TEXT.overCap);
    // Also said in the live region, so it is heard wherever the row is, and again on a second try.
    expect(eleven.announcement).toEqual({ text: DISCOVERY_TEXT.overCap, count: ten.announcement.count + 1 });
    expect(reduce(eleven, ...tick(ROWS[11])).announcement.count).toBe(eleven.announcement.count + 1);
    // Unticking one clears the notice and makes room.
    const room = reduce(eleven, ...tick(ROWS[0], ROWS[10]));
    expect(room.notice).toBeNull();
    expect(room.ticked).toHaveProperty("SYN-0011");
  });

  it("a row with no company can't be ticked", () => {
    const noCompany = row(20, { company: blank });
    const state = reduce(initialDiscoveryState, { type: "toggle", row: noCompany, shown: [...SHOWN, { recordId: "SYN-0020", rank: 20 }] });
    expect(state.ticked).toEqual({});
    expect(rowDiscovery(state, noCompany).canTick).toBe(false);
    expect(rowDiscovery(state, ROWS[0]).canTick).toBe(true);
  });

  it("a row that isn't shown can't be ticked, and a tick on a row no longer shown is dropped", () => {
    const hidden = reduce(initialDiscoveryState, { type: "toggle", row: ROWS[0], shown: SHOWN.slice(1) });
    expect(hidden.ticked).toEqual({});
    const ticked = reduce(initialDiscoveryState, ...tick(ROWS[0], ROWS[1]));
    // SYN-0001 was omitted: it is no longer counted, listed or sent.
    const shown = SHOWN.slice(1);
    expect(findContactsBar(ticked, shown).count).toBe(1);
    const confirming = reduce(ticked, { type: "open-confirm", shown });
    expect(Object.keys(confirming.ticked)).toEqual(["SYN-0002"]);
    expect(confirmItems(confirming, shown).map((item) => item.recordId)).toEqual(["SYN-0002"]);
  });

  it("clear-selection unticks everything", () => {
    const state = reduce(initialDiscoveryState, ...tick(ROWS[0], ROWS[1]), { type: "clear-selection" });
    expect(state.ticked).toEqual({});
  });
});

describe("the Find contacts button", () => {
  it("is disabled with a reason at 0, and counts the ticks", () => {
    expect(findContactsBar(initialDiscoveryState, SHOWN)).toMatchObject({
      label: "Find contacts (0)",
      disabled: true,
      reason: DISCOVERY_TEXT.noneTicked,
    });
    const three = reduce(initialDiscoveryState, ...tick(ROWS[2], ROWS[0], ROWS[1]));
    expect(findContactsBar(three, SHOWN)).toMatchObject({ label: "Find contacts (3)", disabled: false, reason: null, count: 3 });
  });

  it("open-confirm needs a tick; cancel closes it and keeps the ticks", () => {
    expect(reduce(initialDiscoveryState, { type: "open-confirm", shown: SHOWN }).confirming).toBe(false);
    const open = reduce(initialDiscoveryState, ...tick(ROWS[0]), { type: "open-confirm", shown: SHOWN });
    expect(open.confirming).toBe(true);
    // While the box is open, nothing can be ticked.
    expect(reduce(open, ...tick(ROWS[1])).ticked).toEqual(open.ticked);
    const cancelled = reduce(open, { type: "cancel-confirm" });
    expect(cancelled.confirming).toBe(false);
    expect(Object.keys(cancelled.ticked)).toEqual(["SYN-0001"]);
  });

  it("the confirm box lists the ticked businesses in rank order with exactly what is sent", () => {
    const state = reduce(initialDiscoveryState, ...tick(ROWS[3], ROWS[0], ROWS[1]), { type: "open-confirm", shown: SHOWN });
    const items = confirmItems(state, SHOWN);
    expect(items.map((item) => [item.rank, item.company])).toEqual([
      [1, "Synthetic Fixture Co 1"],
      [2, "Synthetic Fixture Co 2"],
      [4, "Synthetic Fixture Co 4"],
    ]);
    expect(items[0].business).toEqual(buildDiscoverRequest(ROWS[0])?.business);
  });
});

describe("running", () => {
  it("confirm queues the ticked rows in rank order and clears the ticks", () => {
    const state = confirmed(ROWS[2], ROWS[0], ROWS[1]);
    expect(state.confirming).toBe(false);
    expect(state.ticked).toEqual({});
    expect(state.runOrder).toEqual(["SYN-0001", "SYN-0002", "SYN-0003"]);
    expect(state.runOrder.map((id) => state.runs[id].status)).toEqual(["queued", "queued", "queued"]);
    expect(statusView(state.runs["SYN-0001"]).text).toBe("Queued");
    expect(isRunning(state)).toBe(true);
  });

  it(`nextToStart keeps ${BUSINESSES_AT_ONCE} running at once, in rank order`, () => {
    let state = confirmed(...ROWS.slice(0, 5));
    const started: string[] = [];
    for (let requestId = 1; ; requestId++) {
      const id = nextToStart(state);
      if (id === null) break;
      started.push(id);
      state = reduce(state, { type: "start", recordId: id, requestId });
    }
    expect(started).toEqual(["SYN-0001", "SYN-0002", "SYN-0003"]);
    expect(Object.values(state.runs).filter((entry) => entry.status === "searching")).toHaveLength(BUSINESSES_AT_ONCE);
    // One finishes: the next one may start.
    state = reduce(state, { type: "failed", recordId: "SYN-0002", requestId: 2, message: "x", stopRun: false });
    expect(nextToStart(state)).toBe("SYN-0004");
  });

  it("progress, done and failed update the right row", async () => {
    const result = await resultFor("t01-official-email");
    let state = confirmed(ROWS[0], ROWS[1]);
    state = reduce(state, { type: "start", recordId: "SYN-0001", requestId: 1 }, { type: "start", recordId: "SYN-0002", requestId: 2 });
    expect(statusView(state.runs["SYN-0001"]).text).toBe("Searching: starting");

    state = reduce(state, { type: "progress", recordId: "SYN-0002", requestId: 2, step: 2, of: 6, stage: "email_trail" });
    expect(statusView(state.runs["SYN-0002"]).text).toBe("Searching: step 2 of 6 (Email trail)");
    expect(statusView(state.runs["SYN-0001"]).text).toBe("Searching: starting");

    state = reduce(state, { type: "done", recordId: "SYN-0001", requestId: 1, result });
    expect(state.runs["SYN-0001"]).toMatchObject({ status: "done", company: "Synthetic Fixture Co 1", result });
    expect(statusView(state.runs["SYN-0001"])).toEqual({ kind: "found", text: "Contact found", detail: null });
    expect(state.announcement.text).toBe("Synthetic Fixture Co 1: contact found");

    state = reduce(state, { type: "failed", recordId: "SYN-0002", requestId: 2, message: "Couldn't reach our server.", stopRun: false });
    expect(statusView(state.runs["SYN-0002"])).toEqual({ kind: "failed", text: "Couldn't search", detail: "Couldn't reach our server." });
    expect(state.announcement.text).toBe("Synthetic Fixture Co 2: couldn't search");
    expect(isRunning(state)).toBe(false);
  });

  it("stale requestIds are ignored: a late line for another request, or after Stop", async () => {
    const result = await resultFor("t01-official-email");
    let state = confirmed(ROWS[0]);
    state = reduce(state, { type: "start", recordId: "SYN-0001", requestId: 7 });
    const before = state;
    expect(reduce(state, { type: "progress", recordId: "SYN-0001", requestId: 6, step: 3, of: 6, stage: "business_profiles" })).toBe(
      before,
    );
    expect(reduce(state, { type: "done", recordId: "SYN-0001", requestId: 6, result })).toBe(before);
    expect(reduce(state, { type: "failed", recordId: "SYN-0001", requestId: 6, message: "x", stopRun: true })).toBe(before);
    // A line for a business that isn't searching (queued, or never in the run).
    expect(reduce(state, { type: "done", recordId: "SYN-0009", requestId: 7, result })).toBe(before);

    const stopped = reduce(state, { type: "stop" });
    expect(reduce(stopped, { type: "done", recordId: "SYN-0001", requestId: 7, result })).toBe(stopped);
  });

  it("a logout, the switch off or the rate limit stops the rest of the queue with the same reason", () => {
    let state = confirmed(...ROWS.slice(0, 5));
    state = reduce(state, { type: "start", recordId: "SYN-0001", requestId: 1 }, { type: "start", recordId: "SYN-0002", requestId: 2 });
    const outcome = discoverOutcome({ kind: "unavailable", error: "Finding contacts is not available right now." });
    expect(outcome).toEqual({ type: "failed", message: "Finding contacts is not available right now.", stopRun: true });
    state = reduce(state, { ...outcome, recordId: "SYN-0001", requestId: 1 } as DiscoveryAction);
    expect(["SYN-0003", "SYN-0004", "SYN-0005"].map((id) => statusView(state.runs[id]).detail)).toEqual(
      Array(3).fill(outcome.type === "failed" && outcome.message),
    );
    // The one already searching finishes normally.
    expect(state.runs["SYN-0002"].status).toBe("searching");
    expect(nextToStart(state)).toBeNull();
  });

  it("nothing can be ticked or confirmed while a run is going", () => {
    const state = confirmed(ROWS[0]);
    expect(reduce(state, ...tick(ROWS[1]))).toBe(state);
    expect(reduce(state, { type: "open-confirm", shown: SHOWN })).toBe(state);
    expect(findContactsBar(state, SHOWN)).toMatchObject({ disabled: true, running: true, reason: DISCOVERY_TEXT.running });
  });

  it("a finished row runs again only when it is ticked again", async () => {
    const result = await resultFor("t01-official-email");
    let state = confirmed(ROWS[0]);
    state = reduce(
      state,
      { type: "start", recordId: "SYN-0001", requestId: 1 },
      { type: "done", recordId: "SYN-0001", requestId: 1, result },
    );
    expect(nextToStart(state)).toBeNull();
    // Ticking another row and confirming leaves the first one's result alone.
    state = reduce(state, ...tick(ROWS[1]), { type: "open-confirm", shown: SHOWN }, { type: "confirm", shown: SHOWN });
    expect(state.runs["SYN-0001"].status).toBe("done");
    expect(nextToStart(state)).toBe("SYN-0002");
    state = reduce(
      state,
      { type: "start", recordId: "SYN-0002", requestId: 2 },
      { type: "failed", recordId: "SYN-0002", requestId: 2, message: "x", stopRun: false },
    );
    // Ticked again: queued again, replacing the old result.
    state = reduce(state, ...tick(ROWS[0]), { type: "open-confirm", shown: SHOWN }, { type: "confirm", shown: SHOWN });
    expect(state.runs["SYN-0001"].status).toBe("queued");
    expect(state.runOrder).toEqual(["SYN-0001"]);
  });

  it("never starts a business that could pass the run's cost cap", async () => {
    const result = await resultFor("t01-official-email");
    const dear = { ...result, costUsd: DISCOVERY_LIMITS.cost.runCapUsd - DISCOVERY_LIMITS.cost.businessCapUsd / 2 };
    let state = confirmed(ROWS[0], ROWS[1], ROWS[2]);
    state = reduce(state, { type: "start", recordId: "SYN-0001", requestId: 1 });
    state = reduce(state, { type: "done", recordId: "SYN-0001", requestId: 1, result: dear });
    // $2.85 spent: one more business at its $0.30 cap would pass $3.00.
    expect(nextToStart(state)).toBeNull();
    expect(statusView(state.runs["SYN-0002"])).toMatchObject({ kind: "failed", detail: DISCOVERY_TEXT.failure.budget });
    expect(isRunning(state)).toBe(false);
  });

  it(`a full run of ${DISCOVERY_LIMITS.run.businessesPerRun} at the business cap fits the run's cap`, () => {
    let state = confirmed(...ROWS.slice(0, 10));
    for (let n = 1; n <= 10; n++) {
      const id = nextToStart(state);
      expect(id).toBe(`SYN-${String(n).padStart(4, "0")}`);
      state = reduce(state, { type: "start", recordId: id as string, requestId: n });
      state = reduce(state, {
        type: "done",
        recordId: id as string,
        requestId: n,
        result: { costUsd: DISCOVERY_LIMITS.cost.businessCapUsd } as ResultEnvelope,
      });
    }
    expect(isRunning(state)).toBe(false);
  });
});

describe("a run for the Results table's selection", () => {
  const request = (state: DiscoveryState, rows: readonly TickableRow[], shown = SHOWN) =>
    discoveryReducer(state, { type: "request-run", rows, shown });

  it("ticks exactly the rows given, whatever was ticked before, and opens the confirm box", () => {
    const state = request(reduce(initialDiscoveryState, ...tick(ROWS[5])), [ROWS[2], ROWS[0]]);
    expect(state.confirming).toBe(true);
    expect(confirmItems(state, SHOWN).map((item) => item.recordId)).toEqual(["SYN-0001", "SYN-0003"]);
  });

  it("leaves out rows with no company and rows that aren't shown, and does nothing when none is left", () => {
    const noCompany = row(3, { company: blank });
    expect(Object.keys(request(initialDiscoveryState, [ROWS[0], noCompany]).ticked)).toEqual(["SYN-0001"]);
    expect(request(initialDiscoveryState, [noCompany])).toBe(initialDiscoveryState);
    expect(request(initialDiscoveryState, [ROWS[0]], SHOWN.slice(1))).toBe(initialDiscoveryState);
  });

  it("keeps the cap: more than a run can take is refused, never cut short", () => {
    const state = request(initialDiscoveryState, ROWS.slice(0, 11));
    expect(state).toMatchObject({ confirming: false, ticked: {}, notice: DISCOVERY_TEXT.overCap });
    expect(Object.keys(request(initialDiscoveryState, ROWS.slice(0, 10)).ticked)).toHaveLength(10);
  });

  it("is ignored while a run is going or the confirm box is open", () => {
    const running = confirmed(ROWS[0]);
    expect(request(running, [ROWS[1]])).toBe(running);
    const open = request(initialDiscoveryState, [ROWS[0]]);
    expect(request(open, [ROWS[1]])).toBe(open);
  });
});

describe("search states and progress", () => {
  it("goes from not searched to pending, searching and completed; a gap is partial, a failure failed", async () => {
    expect(searchState(undefined)).toBe("not-started");
    let state = confirmed(ROWS[0], ROWS[1], ROWS[2]);
    expect(searchState(state.runs["SYN-0001"])).toBe("pending");
    expect(runProgress(state)).toEqual({ done: 0, total: 3 });
    for (const [index, id] of ["SYN-0001", "SYN-0002", "SYN-0003"].entries()) state = reduce(state, { type: "start", recordId: id, requestId: index + 1 });
    expect(searchState(state.runs["SYN-0001"])).toBe("searching");
    state = reduce(
      state,
      { type: "progress", recordId: "SYN-0002", requestId: 2, step: 2, of: 6, stage: "email_trail" },
      { type: "done", recordId: "SYN-0001", requestId: 1, result: await resultFor("t01-official-email") },
    );
    expect(runProgress(state)).toEqual({ done: 1, total: 3 });
    expect(rowDiscovery(state, ROWS[1])).toMatchObject({ state: "searching", progress: { step: 2, of: 6 }, coverage: null });
    state = reduce(
      state,
      { type: "done", recordId: "SYN-0002", requestId: 2, result: await resultFor("t12-limits-and-failures") },
      { type: "failed", recordId: "SYN-0003", requestId: 3, message: "No answer.", stopRun: false },
    );
    expect(["SYN-0001", "SYN-0002", "SYN-0003"].map((id) => searchState(state.runs[id]))).toEqual(["completed", "partial", "failed"]);
    expect(runProgress(state)).toEqual({ done: 3, total: 3 });
    expect(Object.values(SEARCH_STATE_WORDS).join(" ")).not.toContain("\u2014");
  });

  it("searching again keeps the earlier result, with the reason, when it fails, is stopped or never starts", async () => {
    const result = await resultFor("t02-general-inbox");
    const once = reduce(
      confirmed(ROWS[0]),
      { type: "start", recordId: "SYN-0001", requestId: 1 },
      { type: "done", recordId: "SYN-0001", requestId: 1, result },
    );
    const again = reduce(
      once,
      { type: "request-run", rows: [ROWS[0]], shown: SHOWN },
      { type: "confirm", shown: SHOWN },
      { type: "start", recordId: "SYN-0001", requestId: 2 },
    );
    const failed = reduce(again, { type: "failed", recordId: "SYN-0001", requestId: 2, message: "No answer.", stopRun: false });
    expect(failed.runs["SYN-0001"]).toMatchObject({ status: "done", result, retryError: "No answer." });
    expect(rowDiscovery(failed, ROWS[0]).status?.detail).toBe(DISCOVERY_TEXT.status.keptAfterRetry("No answer."));
    expect(failedBusinesses(failed)).toEqual({});
    expect(reduce(again, { type: "stop" }).runs["SYN-0001"]).toMatchObject({ result, retryError: DISCOVERY_TEXT.failure.stopped });
    // A later search that finishes replaces it, and the note goes.
    const third = reduce(
      failed,
      { type: "request-run", rows: [ROWS[0]], shown: SHOWN },
      { type: "confirm", shown: SHOWN },
      { type: "start", recordId: "SYN-0001", requestId: 3 },
      { type: "done", recordId: "SYN-0001", requestId: 3, result: await resultFor("t01-official-email") },
    );
    expect(third.runs["SYN-0001"]).not.toHaveProperty("retryError");
  });

  it("downloading part of the list only clears the warning for the results in it", async () => {
    const result = await resultFor("t02-general-inbox");
    const finish = (state: DiscoveryState, id: string, requestId: number) =>
      reduce(state, { type: "start", recordId: id, requestId }, { type: "done", recordId: id, requestId, result: { ...result } });
    let state = finish(finish(confirmed(ROWS[0], ROWS[1]), "SYN-0001", 1), "SYN-0002", 2);
    const { "SYN-0001": first, "SYN-0002": second } = searchedBusinesses(state);
    state = reduce(state, { type: "downloaded", searched: { "SYN-0001": first } });
    expect(shouldWarnOnLeave(state)).toBe(true);
    state = reduce(state, { type: "downloaded", searched: { "SYN-0002": second } });
    expect(shouldWarnOnLeave(state)).toBe(false);
  });
});

describe("stop and reset", () => {
  it("stop ends the run: searching and queued rows are marked, and the run is over", () => {
    let state = confirmed(...ROWS.slice(0, 4));
    state = reduce(state, { type: "start", recordId: "SYN-0001", requestId: 1 });
    state = reduce(state, { type: "stop" });
    expect(isRunning(state)).toBe(false);
    expect(statusView(state.runs["SYN-0001"]).detail).toBe(DISCOVERY_TEXT.failure.stopped);
    expect(statusView(state.runs["SYN-0004"]).detail).toBe(DISCOVERY_TEXT.failure.notStarted);
    expect(nextToStart(state)).toBeNull();
    expect(state.announcement.text).toBe(DISCOVERY_TEXT.stoppedAnnouncement);
  });

  it("reset clears everything", () => {
    const state = reduce(confirmed(ROWS[0]), ...tick(ROWS[1]), { type: "reset" });
    expect(state).toBe(initialDiscoveryState);
  });
});

describe("buildDiscoverRequest", () => {
  it("privacy: sends exactly { business } with the six fields, and nothing for a row with no company", () => {
    const request = buildDiscoverRequest(ROWS[0]);
    expect(Object.keys(request ?? {})).toEqual(["business"]);
    expect(Object.keys(request?.business ?? {}).sort()).toEqual(["city", "company", "contactName", "contactTitle", "state", "website"]);
    expect(request?.business).toEqual({
      company: "Synthetic Fixture Co 1",
      city: "Phoenix",
      state: "AZ",
      website: "https://www.synthetic-fixture.example",
      contactName: "Demo Person 001",
      contactTitle: "Owner",
    });
    const json = JSON.stringify(request);
    for (const value of ["SYN-0001", "(602) 555-0101", "100 Example Way", "85001"]) expect(json).not.toContain(value);
    expect(buildDiscoverRequest(row(30, { company: blank }))).toBeNull();
  });
});

describe("what the screen shows", () => {
  it("the kinds of result, and their cards", async () => {
    const found = await resultFor("t01-official-email");
    const nextBest = await resultFor("t02-general-inbox");
    const leadsOnly = await resultFor("t07-historical-listings");
    const incomplete = await resultFor("t12-limits-and-failures");
    // The same result after a full search, and one the budget never reached.
    const none: ResultEnvelope = { ...incomplete, targetStatus: "not_established", limitsHit: [] };
    const notSearched: ResultEnvelope = { ...incomplete, targetStatus: "not_searched", limitsHit: [] };
    const atLimit: ResultEnvelope = { ...none, targetStatus: "unresolved_at_limit", limitsHit: ["time"] };
    expect([found, nextBest, leadsOnly, incomplete, atLimit, notSearched, none].map(resultKind)).toEqual([
      "found",
      "next-best",
      "leads-only",
      "incomplete",
      "incomplete",
      "not-searched",
      "not-found",
    ]);
    expect([leadsOnly, incomplete, notSearched, none].map(resultStatusText)).toEqual([
      "Leads only",
      "Web search didn't answer",
      "Not searched",
      "Not found",
    ]);
    // Only the Next Best Option stopped at a limit: the person's search itself was complete.
    expect(resultKind({ ...none, limitsHit: ["searches"] })).toBe("not-found");
    // Every gap is named, never "incomplete" alone.
    const answered = none.trace.map((entry) => (entry.query === null ? entry : { ...entry, outcome: "no_email" as const }));
    expect(
      (["time_limit", "cost_limit", "search_limit", "page_limit"] as const).map((reasonForStop) => resultStatusText({ ...atLimit, reasonForStop, trace: answered })),
    ).toEqual(["Stopped at the time limit", "Stopped at the cost limit", "Stopped at the search limit", "Stopped at the page limit"]);
    const [home, ...others] = answered;
    const siteUnread = [{ ...home, outcome: "access_limited" as const, accessLimit: "robots" as const }, ...others];
    expect(resultStatusText({ ...incomplete, trace: siteUnread })).toBe("Company website couldn't be read");
    // No search was ever answered: that is the reason, wherever the retries ran out.
    const unanswered = none.trace.map((entry) => (entry.query === null ? entry : { ...entry, outcome: "failed" as const }));
    expect(resultStatusText({ ...atLimit, reasonForStop: "search_limit", trace: unanswered })).toBe("Web search didn't answer");
    // A route stays the result, with the gap said on its card.
    expect(resultCardView({ ...nextBest, targetStatus: "unresolved_at_limit", reasonForStop: "time_limit" }, "Marcus Webb")).toMatchObject({
      kind: "next-best",
      gap: "Stopped at the time limit.",
      person: "Your contact, Marcus Webb: not found before the search stopped",
    });

    const foundCard = resultCardView(found, "Dana Ruiz");
    expect(foundCard).toMatchObject({ kind: "found", heading: "Contact found", person: null, explanation: found.explanation });
    expect(foundCard.primary).toMatchObject({ copyLabel: "Copy email", value: found.routes[0].value });
    expect(foundCard.primary?.source?.url).toBe(found.evidence.find((item) => item.evidenceId === found.routes[0].evidenceIds[0])?.url);

    const nextBestCard = resultCardView(nextBest, "Marcus Webb");
    expect(nextBestCard).toMatchObject({ kind: "next-best", heading: "Next best option", person: "Your contact, Marcus Webb: not found" });
    expect(nextBestCard.primary).not.toBeNull();
    expect(resultCardView(nextBest, null).person).toBe(DISCOVERY_TEXT.card.noContactName);

    const noneCard = resultCardView(none, "Ann Lee");
    expect(noneCard).toMatchObject({ kind: "not-found", heading: "Not found", primary: null, person: "Your contact, Ann Lee: not found" });
    expect(resultCardView(incomplete, "Ann Lee")).toMatchObject({
      kind: "incomplete",
      heading: "Web search didn't answer",
      person: "Your contact, Ann Lee: not found in the pages we could read",
      explanation: incomplete.explanation,
    });
    expect(resultCardView(notSearched, "Ann Lee")).toMatchObject({ heading: "Not searched", person: "Your contact, Ann Lee: not searched" });
    expect(resultCardView(leadsOnly, "Ann Lee")).toMatchObject({
      kind: "leads-only",
      heading: "Leads only",
      primary: null,
      person: "Your contact, Ann Lee: possible email found, not verified",
    });
  });

  it("Try again on a failed row and Search again on an incomplete or unsearched result; none on the others", async () => {
    const incomplete = await resultFor("t12-limits-and-failures");
    const nextBest = await resultFor("t02-general-inbox");
    let state = confirmed(ROWS[0], ROWS[1], ROWS[2]);
    state = reduce(
      state,
      { type: "start", recordId: "SYN-0001", requestId: 1 },
      { type: "start", recordId: "SYN-0002", requestId: 2 },
      { type: "start", recordId: "SYN-0003", requestId: 3 },
      { type: "failed", recordId: "SYN-0001", requestId: 1, message: "x", stopRun: false },
      { type: "done", recordId: "SYN-0002", requestId: 2, result: incomplete },
      { type: "done", recordId: "SYN-0003", requestId: 3, result: nextBest },
    );
    expect([0, 1, 2, 3].map((i) => rowDiscovery(state, ROWS[i]).retry)).toEqual([
      DISCOVERY_TEXT.tryAgain,
      DISCOVERY_TEXT.searchAgain,
      null,
      null,
    ]);
    // A row with no company can't be researched again.
    expect(rowDiscovery({ ...state, runs: { ...state.runs, "SYN-0030": state.runs["SYN-0001"] } }, row(30, { company: blank })).retry).toBeNull();
  });

  it("retry ticks the row and opens the confirm box, which marks a business searched before", async () => {
    const result = await resultFor("t12-limits-and-failures");
    let state = confirmed(ROWS[0], ROWS[1]);
    state = reduce(
      state,
      { type: "start", recordId: "SYN-0001", requestId: 1 },
      { type: "start", recordId: "SYN-0002", requestId: 2 },
      { type: "done", recordId: "SYN-0001", requestId: 1, result },
    );
    // Not while a run is going.
    expect(reduce(state, { type: "retry", row: ROWS[0], shown: SHOWN })).toBe(state);
    state = reduce(state, { type: "failed", recordId: "SYN-0002", requestId: 2, message: "x", stopRun: false });

    const retried = reduce(state, { type: "retry", row: ROWS[1], shown: SHOWN });
    expect(retried.confirming).toBe(true);
    expect(Object.keys(retried.ticked)).toEqual(["SYN-0002"]);
    expect(confirmItems(retried, SHOWN)).toEqual([expect.objectContaining({ recordId: "SYN-0002", searchedBefore: false })]);

    const again = reduce(state, { type: "retry", row: ROWS[0], shown: SHOWN });
    expect(confirmItems(again, SHOWN)).toEqual([expect.objectContaining({ recordId: "SYN-0001", searchedBefore: true })]);
    // Confirmed: queued again, replacing the old result.
    expect(reduce(again, { type: "confirm", shown: SHOWN }).runs["SYN-0001"].status).toBe("queued");

    // At the cap, a retry of an unticked row is refused like a tick.
    const full = reduce(state, ...tick(...ROWS.slice(2, 12)));
    const refused = reduce(full, { type: "retry", row: ROWS[1], shown: SHOWN });
    expect(refused).toMatchObject({ confirming: false, notice: DISCOVERY_TEXT.overCap });
    expect(refused.ticked).not.toHaveProperty("SYN-0002");
  });

  it("the confirm box's cost note gives the most the run can cost", () => {
    expect(DISCOVERY_TEXT.confirm.costNote(1)).toBe(
      "Each business costs up to $0.30 in web searches, so up to $0.30 for this one. Up to 3 are searched at once.",
    );
    expect(DISCOVERY_TEXT.confirm.costNote(10)).toBe(
      "Each business costs up to $0.30 in web searches, so up to $3.00 for these 10. Up to 3 are searched at once.",
    );
  });

  it("counts the businesses with no website, for the confirm box's note", () => {
    const business = buildDiscoverRequest(ROWS[0])?.business;
    if (!business) throw new Error("no business");
    const none = { business: { ...business, website: null } };
    expect(withoutWebsite([{ business }, none, none])).toBe(2);
    expect(DISCOVERY_TEXT.confirm.noWebsite(2, 3)).toBe(
      "2 of these businesses have no website in your file, so their own website can't be read and a contact is less likely to be found.",
    );
    expect(DISCOVERY_TEXT.confirm.noWebsite(1, 1)).toMatch(/^This business has no website/);
    expect(DISCOVERY_TEXT.confirm.noWebsite(3, 3)).toMatch(/^These businesses have no website/);
  });

  it("stillSearching counts queued and searching businesses; failedBusinesses gives each failure with its reason", async () => {
    let state = confirmed(ROWS[0], ROWS[1], ROWS[2], ROWS[3]);
    state = reduce(state, { type: "start", recordId: "SYN-0001", requestId: 1 });
    expect(stillSearching(state)).toBe(4);
    state = reduce(
      state,
      { type: "done", recordId: "SYN-0001", requestId: 1, result: await resultFor("t01-official-email") },
      { type: "start", recordId: "SYN-0002", requestId: 2 },
      { type: "failed", recordId: "SYN-0002", requestId: 2, message: "Couldn't reach our server.", stopRun: false },
    );
    expect(stillSearching(state)).toBe(2);
    state = reduce(state, { type: "stop" });
    expect(stillSearching(state)).toBe(0);
    expect(failedBusinesses(state)).toEqual({
      "SYN-0002": { company: "Synthetic Fixture Co 2", reason: "Couldn't reach our server." },
      "SYN-0003": { company: "Synthetic Fixture Co 3", reason: DISCOVERY_TEXT.failure.notStarted },
      "SYN-0004": { company: "Synthetic Fixture Co 4", reason: DISCOVERY_TEXT.failure.notStarted },
    });
    expect(Object.keys(searchedBusinesses(state))).toEqual(["SYN-0001"]);
  });

  it("leads are listed apart from the routes", async () => {
    const result = await resultFor("t07-historical-listings");
    expect(result.leadIds.length).toBeGreaterThan(0);
    const card = resultCardView(result, null);
    expect(card.leads.map((lead) => lead.routeId)).toEqual(result.leadIds);
    expect(card.others.map((route) => route.routeId)).toEqual(result.otherRouteIds);
    for (const lead of card.leads)
      expect([card.primary?.routeId, ...card.others.map((route) => route.routeId)]).not.toContain(lead.routeId);
  });

  it("the demo note shows for reserved test domains only", () => {
    const business = buildDiscoverRequest(ROWS[0])?.business;
    if (!business) throw new Error("no business");
    expect(usesTestDomains([{ business }])).toBe(true);
    expect(usesTestDomains([{ business: { ...business, website: "https://acme.example.com" } }])).toBe(true);
    expect(usesTestDomains([{ business: { ...business, website: null } }])).toBe(false);
    expect(usesTestDomains([{ business: { ...business, website: "https://acme-fabrication.com" } }])).toBe(false);
  });

  it("warns on leaving while a run is going or results exist, not before", async () => {
    expect(shouldWarnOnLeave(initialDiscoveryState)).toBe(false);
    expect(shouldWarnOnLeave(reduce(initialDiscoveryState, ...tick(ROWS[0])))).toBe(false);
    let state = confirmed(ROWS[0]);
    expect(shouldWarnOnLeave(state)).toBe(true);
    state = reduce(
      state,
      { type: "start", recordId: "SYN-0001", requestId: 1 },
      { type: "failed", recordId: "SYN-0001", requestId: 1, message: "x", stopRun: false },
    );
    expect(shouldWarnOnLeave(state)).toBe(false);
    const result = await resultFor("t02-general-inbox");
    state = reduce(state, ...tick(ROWS[0]), { type: "open-confirm", shown: SHOWN }, { type: "confirm", shown: SHOWN });
    state = reduce(
      state,
      { type: "start", recordId: "SYN-0001", requestId: 2 },
      { type: "done", recordId: "SYN-0001", requestId: 2, result },
    );
    expect(shouldWarnOnLeave(state)).toBe(true);
    expect(findContactsBar(state, SHOWN).leaveWarning).toBe(DISCOVERY_TEXT.leaveWarning);
  });

  it("downloading the Excel file clears the warning, and a later result brings it back (TR-67)", async () => {
    const result = await resultFor("t02-general-inbox");
    const finish = (state: DiscoveryState, id: string, requestId: number) =>
      reduce(state, { type: "start", recordId: id, requestId }, { type: "done", recordId: id, requestId, result: { ...result } });
    const download = (state: DiscoveryState) => reduce(state, { type: "downloaded", searched: searchedBusinesses(state) });

    let state = finish(confirmed(ROWS[0], ROWS[1]), "SYN-0001", 1);
    // A run still going: downloading doesn't clear the warning.
    state = download(state);
    expect(shouldWarnOnLeave(state)).toBe(true);
    // SYN-0002 finishes after that download: it isn't in the file.
    state = finish(state, "SYN-0002", 2);
    expect(shouldWarnOnLeave(state)).toBe(true);
    state = download(state);
    expect(shouldWarnOnLeave(state)).toBe(false);
    expect(findContactsBar(state, SHOWN).leaveWarning).toBeNull();
    // The results are kept; only the warning goes.
    expect(Object.keys(searchedBusinesses(state))).toEqual(["SYN-0001", "SYN-0002"]);
    expect(shouldWarnOnLeave(download(state))).toBe(false);
    // A business searched again gets a new result: not in the file, so it warns again.
    state = reduce(state, ...tick(ROWS[0]), { type: "open-confirm", shown: SHOWN }, { type: "confirm", shown: SHOWN });
    state = finish(state, "SYN-0001", 3);
    expect(shouldWarnOnLeave(state)).toBe(true);
  });

  it("a result that came in while the file was being made still warns", async () => {
    const result = await resultFor("t02-general-inbox");
    let state = reduce(
      confirmed(ROWS[0], ROWS[1]),
      { type: "start", recordId: "SYN-0001", requestId: 1 },
      { type: "start", recordId: "SYN-0002", requestId: 2 },
      { type: "done", recordId: "SYN-0001", requestId: 1, result },
    );
    // The file is made from this snapshot...
    const snapshot = searchedBusinesses(state);
    // ...and SYN-0002 finishes before the download is recorded.
    state = reduce(state, { type: "done", recordId: "SYN-0002", requestId: 2, result: { ...result } });
    state = reduce(state, { type: "downloaded", searched: snapshot });
    expect(shouldWarnOnLeave(state)).toBe(true);
  });

  it("a failed search alone doesn't warn, and isn't one of the searched businesses", () => {
    const state = reduce(
      confirmed(ROWS[0]),
      { type: "start", recordId: "SYN-0001", requestId: 1 },
      { type: "failed", recordId: "SYN-0001", requestId: 1, message: "x", stopRun: false },
    );
    expect(shouldWarnOnLeave(state)).toBe(false);
    expect(searchedBusinesses(state)).toEqual({});
  });

  it("searchedBusinesses gives each result with the company it was searched for", async () => {
    const result = await resultFor("t01-official-email");
    const state = reduce(
      confirmed(ROWS[0]),
      { type: "start", recordId: "SYN-0001", requestId: 1 },
      { type: "done", recordId: "SYN-0001", requestId: 1, result },
    );
    expect(searchedBusinesses(state)).toEqual({ "SYN-0001": { company: "Synthetic Fixture Co 1", result } });
  });

  it("every failure kind gets a message, and only the shared ones stop the queue", () => {
    const kinds = ["session-expired", "unavailable", "rate-limited", "no-credits", "bad-request", "server-error", "bad-reply", "network"] as const;
    const outcomes = kinds.map((kind) => discoverOutcome({ kind, error: null }));
    expect(outcomes.map((outcome) => outcome.type === "failed" && outcome.stopRun)).toEqual([true, true, true, true, false, false, false, false]);
    for (const outcome of outcomes) expect(outcome.type === "failed" && outcome.message.length > 0).toBe(true);
    // The route's own message wins.
    expect(discoverOutcome({ kind: "rate-limited", error: "Wait." })).toMatchObject({ message: "Wait." });
  });

  it("no em-dashes in any of the screen's words", () => {
    expect(readFileSync(new URL("./discovery-session.ts", import.meta.url), "utf8")).not.toMatch(/\u2014/);
  });
});

describe("the contact an intro can use (TR-67)", () => {
  const routeOf = (result: ResultEnvelope, id: string) => {
    const route = result.routes.find((r) => r.routeId === id);
    if (!route) throw new Error(`no ${id}`);
    return route;
  };

  it("the person in the row, found on the company's own page: name, role and where, never the email", async () => {
    const result = await resultFor("t01-official-email");
    const contact = introContactOf(routeOf(result, "route-1"), result);
    expect(contact).toEqual({
      name: "Dana Ruiz",
      role: "Owner",
      foundOn: "found on the company's website: saguaro-metal.example/contact",
    });
    expect(JSON.stringify(contact)).not.toContain("@");
    expect(resultCardView(result, "Dana Ruiz").primary?.introContact).toEqual(contact);
  });

  it("another named person can be chosen", async () => {
    const result = await resultFor("t05-alternate-manager");
    expect(introContactOf(routeOf(result, "route-1"), result)).toMatchObject({ name: "Ray Kim", role: "Practice Manager" });
  });

  it("an inbox can't be addressed by name", async () => {
    const found = await resultFor("t01-official-email");
    expect(introContactOf(routeOf(found, "route-2"), found)).toBeNull();
    const chain = await resultFor("t06-chain-branch");
    for (const route of chain.routes) expect(introContactOf(route, chain)).toBeNull();
    expect(resultCardView(chain, null).others.every((route) => route.introContact === null)).toBe(true);
  });

  it("a lead is never chosen, even a named person's", async () => {
    for (const world of ["t07-historical-listings", "t13-conflicting-role"]) {
      const result = await resultFor(world);
      for (const id of result.leadIds) expect(introContactOf(routeOf(result, id), result)).toBeNull();
      expect(resultCardView(result, null).leads.every((lead) => lead.introContact === null)).toBe(true);
    }
  });

  it("a named route with no name, or found on another website, says so", async () => {
    const result = await resultFor("t01-official-email");
    const route = routeOf(result, "route-1");
    expect(introContactOf({ ...route, recipientName: null }, result)).toBeNull();
    const elsewhere: ResultEnvelope = {
      ...result,
      evidence: result.evidence.map((item) => ({ ...item, party: "third", url: "https://bizlist.example/az/saguaro?ref=1" })),
    };
    expect(introContactOf(route, elsewhere)?.foundOn).toBe("found on another website: bizlist.example/az/saguaro");
    const home: ResultEnvelope = {
      ...result,
      evidence: result.evidence.map((item) => ({ ...item, url: "https://saguaro-metal.example/" })),
    };
    expect(introContactOf(route, home)?.foundOn).toBe("found on the company's website: saguaro-metal.example");
  });
});

describe("routeSource and RESULT_WORDS", () => {
  it("the first page of a route, with its title, and the read date when the page has none", async () => {
    const result = await resultFor("t01-official-email");
    const evidence = result.evidence[0];
    expect(routeSource(result.routes[0], result)).toEqual({
      url: "https://saguaro-metal.example/contact",
      title: "Contact",
      date: `Read ${evidence.accessedAt.slice(0, 10)}`,
      firstParty: true,
    });
    const dated: ResultEnvelope = { ...result, evidence: result.evidence.map((item) => ({ ...item, publishedDate: "2026-03-01" })) };
    expect(routeSource(result.routes[0], dated)?.date).toBe("2026-03-01");
    expect(routeSource({ ...result.routes[0], evidenceIds: ["missing"] }, result)).toBeNull();
  });

  it("gives the words in sentence case", () => {
    expect(RESULT_WORDS.targetStatus("not_established")).toBe("Not established after the full search");
    expect(RESULT_WORDS.pathwayStatus("qualified_lead_only")).toBe("Qualified email lead only");
    expect(RESULT_WORDS.routeType("branch")).toBe("Branch inbox");
    expect(RESULT_WORDS.scope("local")).toBe("Local");
    expect(RESULT_WORDS.evidenceLabel("officially_published")).toBe("Officially published");
  });
});
