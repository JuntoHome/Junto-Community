import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { createDiscoverHarness } from "../__fixtures__/discover-harness";
import { loadWebWorld } from "../__fixtures__/fake-web";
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
  findContactsBar,
  initialDiscoveryState,
  isRunning,
  nextToStart,
  resultCardView,
  resultKind,
  rowDiscovery,
  runSummary,
  shouldWarnOnLeave,
  type ShownRow,
  statusView,
  type TickableRow,
  usesTestDomains,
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
async function resultFor(name: string): Promise<ResultEnvelope> {
  const world = loadWebWorld(name);
  const { lines } = await createDiscoverHarness(world).discover(world.business);
  const line = lines.find((l) => (l as { type: string }).type === "result") as { result: ResultEnvelope };
  return line.result;
}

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
    expect(runSummary(state)).toBe(`About $${result.costUsd.toFixed(2)} for 1 business`);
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
  it("the three kinds of result, and their cards", async () => {
    const found = await resultFor("t01-official-email");
    const nextBest = await resultFor("t02-general-inbox");
    const none = await resultFor("t12-limits-and-failures");
    expect([resultKind(found), resultKind(nextBest), resultKind(none)]).toEqual(["found", "next-best", "not-found"]);

    const foundCard = resultCardView(found, "Dana Ruiz");
    expect(foundCard).toMatchObject({ kind: "found", heading: "Contact found", person: null, explanation: found.explanation });
    expect(foundCard.primary).toMatchObject({ copyLabel: "Copy email", value: found.routes[0].value });
    expect(foundCard.primary?.source?.url).toBe(found.evidence.find((item) => item.evidenceId === found.routes[0].evidenceIds[0])?.url);

    const nextBestCard = resultCardView(nextBest, "Marcus Webb");
    expect(nextBestCard).toMatchObject({ kind: "next-best", heading: "Next best option", person: "Your contact, Marcus Webb: not found" });
    expect(nextBestCard.primary).not.toBeNull();
    expect(resultCardView(nextBest, null).person).toBe(DISCOVERY_TEXT.card.noContactName);

    const noneCard = resultCardView(none, "Ann Lee");
    expect(noneCard).toMatchObject({ kind: "not-found", heading: "Not found", primary: null, explanation: none.explanation });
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

  it("every failure kind gets a message, and only the shared ones stop the queue", () => {
    const kinds = ["session-expired", "unavailable", "rate-limited", "bad-request", "server-error", "bad-reply", "network"] as const;
    const outcomes = kinds.map((kind) => discoverOutcome({ kind, error: null }));
    expect(outcomes.map((outcome) => outcome.type === "failed" && outcome.stopRun)).toEqual([true, true, true, false, false, false, false]);
    for (const outcome of outcomes) expect(outcome.type === "failed" && outcome.message.length > 0).toBe(true);
    // The route's own message wins.
    expect(discoverOutcome({ kind: "rate-limited", error: "Wait." })).toMatchObject({ message: "Wait." });
  });

  it("no em-dashes in any of the screen's words", () => {
    expect(readFileSync(new URL("./discovery-session.ts", import.meta.url), "utf8")).not.toMatch(/\u2014/);
  });
});
