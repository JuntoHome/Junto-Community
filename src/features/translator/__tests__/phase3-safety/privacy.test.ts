import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { afterEach, beforeEach, expect, it, type MockInstance, vi } from "vitest";
import {
  createDiscoverHarness,
  DISCOVER_PATH,
  type DiscoverHarness,
  emailsIn,
  NOTHING_FOUND_SEARCH,
  rowFor,
  runDiscovery,
} from "../../__fixtures__/discover-harness";
import { FAKE_WEB_NOW, loadWebWorld } from "../../__fixtures__/fake-web";
import { fullRsRecord } from "../../__fixtures__/rs-row";
import { ALLOWED_WORKBOOKS } from "../../import/allowlist";
import {
  buildDiscoverRequest,
  DISCOVERY_TEXT,
  discoveryReducer,
  initialDiscoveryState,
  type ShownRow,
  type TickableRow,
} from "../../discovery/discovery-session";
import { BUSINESS_LABEL, buildResearchInstructions } from "../../discovery/instructions";
import type { DiscoverRequest } from "../../discovery/request-schema";
import type { DiscoveryInput, PageFetcher, WebSearchCall, WebSearchRequest } from "../../discovery/types";
import { listFiles, REPO_ROOT, repoPath } from "../source-files";

/**
 * Phase 3 safety evidence: privacy (TR-68). What leaves the browser for contact discovery, and
 * what reaches the AI and the web:
 * - only the businesses the user ticked and confirmed, one request each;
 * - each request is `{ business }` with exactly six fields (company, city, state, website, contact
 *   name, contact title), never the record ID or any other column, checked with the fullest
 *   invented Reference Solutions row;
 * - the route refuses a request with any other key;
 * - the AI gets only its instructions, with the business last as data, and the query; a page read
 *   gets only its address;
 * - fixtures and tests hold only synthetic data on reserved test domains, and the only workbooks
 *   in the repo are the synthetic ones and the header list.
 * The requests go through the discovery harness (the real route handler), with a recording web
 * search behind it, so a test reads both ends.
 *
 * Do not skip or loosen these without the project lead's OK (docs/WAY-OF-WORKING.md, "Testing").
 */

const SIX_KEYS = ["city", "company", "contactName", "contactTitle", "state", "website"];
const T01 = loadWebWorld("t01-official-email");

let consoleSpies: MockInstance[];

beforeEach(() => {
  consoleSpies = (["log", "info", "warn", "error", "debug", "trace"] as const).map((method) =>
    vi.spyOn(console, method).mockImplementation(() => {}),
  );
});

afterEach(() => {
  vi.restoreAllMocks();
});

const consoleCalls = () => consoleSpies.flatMap((spy) => spy.mock.calls.map((call) => String(call[0])));

/** A page that reads fine and shows nothing, so research runs every step for any business. */
const quietPage: PageFetcher = async (url) => ({ ok: true, finalUrl: url, status: 200, html: "<p>Welcome.</p>", fetchedAt: FAKE_WEB_NOW });

/** A harness whose web search records every request the AI would get and finds nothing; every page is quiet. */
function recordingHarness(): { harness: DiscoverHarness; aiRequests: WebSearchRequest[]; pagesAsked: unknown[][] } {
  const aiRequests: WebSearchRequest[] = [];
  const pagesAsked: unknown[][] = [];
  const webSearch: WebSearchCall = (request) => {
    aiRequests.push(request);
    return NOTHING_FOUND_SEARCH(request);
  };
  const fetchPage: PageFetcher = (...args) => {
    pagesAsked.push(args);
    return quietPage(...args);
  };
  return { harness: createDiscoverHarness(T01, { webSearch, fetchPage }), aiRequests, pagesAsked };
}

/** The fullest invented Reference Solutions row: phone, address, ZIP, NAICS, size, executives and an IUSA Number. */
const FULL_ROW: TickableRow = { rank: 1, ...{ record: fullRsRecord() } };

/** Every value of the full row that must never leave the browser: everything but the six fields. */
function forbiddenValues(row: TickableRow): string[] {
  const record = row.record.normalized;
  const values = [record.recordId];
  for (const field of ["email", "phone", "address", "zip", "naicsDescription", "employeeRange", "industry"] as const) {
    const value = record[field];
    if (value.known) values.push(value.value);
  }
  for (const executive of record.otherExecutives) {
    if (executive.name !== null && !(record.name.known && executive.name === record.name.value)) values.push(executive.name);
    if (executive.title !== null && !(record.title.known && executive.title === record.title.value)) values.push(executive.title);
  }
  return values;
}

it("privacy: only ticked businesses are sent: 2 of 10 rows ticked, exactly 2 requests", async () => {
  const worlds = readdirSync(new URL("../../__fixtures__/web/", import.meta.url))
    .filter((file) => file.endsWith(".json"))
    .sort()
    .slice(0, 10)
    .map((file) => loadWebWorld(file.replace(/\.json$/, "")));
  const rows = worlds.map((world, index) => rowFor(world.business, `SYN-${String(index + 1).padStart(4, "0")}`, index + 1));
  const shown: ShownRow[] = rows.map((row) => ({ recordId: row.record.normalized.recordId, rank: row.rank }));
  const ticked = [rows[6], rows[2]];
  const { harness, aiRequests } = recordingHarness();

  // Ticked but not confirmed: nothing is sent.
  let state = initialDiscoveryState;
  for (const row of ticked) state = discoveryReducer(state, { type: "toggle", row, shown });
  state = discoveryReducer(discoveryReducer(state, { type: "open-confirm", shown }), { type: "cancel-confirm" });
  await runDiscovery(harness, state);
  expect(harness.bodies).toEqual([]);

  // Confirmed: one request per ticked row, in rank order, and nothing for the others.
  state = discoveryReducer(discoveryReducer(state, { type: "open-confirm", shown }), { type: "confirm", shown });
  state = await runDiscovery(harness, state);
  await harness.settled();
  expect(harness.bodies).toHaveLength(2);
  expect(harness.bodies.map((body) => JSON.parse(body) as DiscoverRequest)).toEqual([rows[2], rows[6]].map((row) => buildDiscoverRequest(row)));
  const sent = [...harness.bodies, ...aiRequests.map((request) => JSON.stringify(request))].join("\n");
  for (const row of rows) expect(sent).not.toContain(row.record.normalized.recordId);
  for (const [index, world] of worlds.entries()) {
    if (index === 2 || index === 6) expect(sent).toContain(world.business.company);
    else expect(sent).not.toContain(world.business.company);
  }
  expect(Object.keys(state.runs).sort()).toEqual(["SYN-0003", "SYN-0007"]);
});

it("privacy: exactly six fields per business: the full Reference Solutions row sends { business } with the six keys only", async () => {
  const request = buildDiscoverRequest(FULL_ROW);
  const record = FULL_ROW.record.normalized;
  expect(request).toEqual({
    business: {
      company: "Synthetic Fixture Co 001",
      city: "Phoenix",
      state: "AZ",
      website: "https://www.synthetic-fixture.example",
      contactName: "Demo Person 001",
      contactTitle: "Owner",
    },
  });

  const { harness } = recordingHarness();
  const { status } = await harness.discover((request as DiscoverRequest).business);
  expect(status).toBe(200);
  const body = JSON.parse(harness.bodies[0]) as Record<string, unknown>;
  expect(Object.keys(body)).toEqual(["business"]);
  expect(Object.keys(body.business as object).sort()).toEqual(SIX_KEYS);
  // No record ID, phone, email, address, ZIP, NAICS, size, industry or other executive: written out here, not the app's own list.
  const forbidden = forbiddenValues(FULL_ROW);
  expect(forbidden).toEqual(expect.arrayContaining([record.recordId, "(602) 555-0101", "100 Example Way", "85001", "Structural Metal Fabrication"]));
  for (const value of forbidden) expect(harness.bodies[0]).not.toContain(value);
});

it("privacy: the route refuses extra keys: anything beside the six fields, or beside { business }, is a 400 and nothing is searched", async () => {
  const { harness, aiRequests, pagesAsked } = recordingHarness();
  const business: DiscoveryInput = T01.business;
  const post = (body: unknown) =>
    harness.fetch(DISCOVER_PATH, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  for (const body of [
    { business, recordId: "SYN-0001" },
    { business: { ...business, recordId: "SYN-0001" } },
    { business: { ...business, email: "dana@saguaro-metal.example" } },
    { business: { ...business, phone: "(602) 555-0101" } },
    { business: { ...business, address: "100 Example Way" } },
    { business: { ...business, industry: "Fabrication" } },
    { business: { ...business, contactName: "Dana Ruiz", notes: "call after 5" } },
    { businesses: [business] },
  ]) {
    const response = await post(body);
    expect(response.status, JSON.stringify(Object.keys(body))).toBe(400);
  }
  expect(aiRequests).toEqual([]);
  expect(pagesAsked).toEqual([]);
  // Each refusal logs its fixed code only.
  expect(new Set(consoleCalls())).toEqual(new Set(["translator_ai_discover_bad_request"]));
});

it("privacy: the AI sees only the business block and the query; a page read gets only its address", async () => {
  const request = buildDiscoverRequest(FULL_ROW) as DiscoverRequest;
  const { harness, aiRequests, pagesAsked } = recordingHarness();
  await harness.discover(request.business);
  expect(aiRequests.length).toBeGreaterThan(0);

  for (const ai of aiRequests) {
    // Nothing but the step, the query, the instructions and (on a retry) the fixed reminder.
    for (const key of Object.keys(ai)) expect(["stage", "query", "instructions", "allowedDomains", "formatReminder"]).toContain(key);
    expect(ai.instructions).toBe(buildResearchInstructions(ai.stage, request.business));
    // The business is the last block, as data: one line of JSON with exactly the six fields.
    const label = `## ${BUSINESS_LABEL}`;
    const block = ai.instructions.slice(ai.instructions.indexOf(label));
    expect(ai.instructions.indexOf(label)).toBe(ai.instructions.lastIndexOf("## "));
    const json = block.slice(block.indexOf("```json") + "```json".length, block.lastIndexOf("```")).trim();
    expect(JSON.parse(json)).toEqual(request.business);
    expect(block.trim().endsWith("```")).toBe(true);
  }
  // Nothing else of the row reaches the AI, in the instructions or the query.
  const toAi = aiRequests.map((ai) => JSON.stringify(ai)).join("\n");
  for (const value of forbiddenValues(FULL_ROW)) expect(toAi).not.toContain(value);
  // A page read is given one thing: the address.
  expect(pagesAsked.length).toBeGreaterThan(0);
  for (const args of pagesAsked) {
    expect(args).toHaveLength(1);
    expect(typeof args[0]).toBe("string");
  }
});

// ---------------------------------------------------------------------------------------------
// Synthetic data only (roadmap rule 1)
// ---------------------------------------------------------------------------------------------

/** A reserved test domain: `.example`, `.invalid` or `example.com` (RFC 2606). Written here, not the app's own check. */
const isReserved = (host: string) => /(^|\.)(example|invalid)$/i.test(host) || /(^|\.)example\.com$/i.test(host);

it("privacy: fixtures and tests use only reserved test domains: every address and web address in the worlds and the Phase 3 safety and scenario tests", () => {
  const files = [
    ...listFiles("src/features/translator/__fixtures__/web", [".json"]),
    ...listFiles("src/features/translator/__tests__/phase3-safety", [".ts"]),
    ...listFiles("src/features/translator/__fixtures__", [".ts"]).filter((path) => /\/(fake-web|fake-site|discover-harness)\.ts$/.test(path)),
    `${REPO_ROOT}src/features/translator/discovery/scenarios.test.ts`,
  ];
  expect(files.length).toBeGreaterThan(17);
  for (const path of files) {
    const text = readFileSync(path, "utf8");
    for (const email of emailsIn(text)) expect(isReserved(email.split("@")[1]), `${repoPath(path)}: ${email}`).toBe(true);
    for (const [, host] of text.matchAll(/https?:\/\/([a-z0-9.-]+)/gi)) {
      // Also allowed: the app's own test origin and the local and IP addresses the fetcher must refuse. Never a business.
      const local = host === "localhost" || /^[\d.]+$/.test(host) || /\.(?:local|internal)$/i.test(host);
      expect(isReserved(host) || local, `${repoPath(path)}: ${host}`).toBe(true);
    }
  }
});

/** The header list of the Reference Solutions export (column names only, no records), as reviewed. */
const HEADER_LIST = { path: "docs/translator/JCA_Reference_Solutions_Exact_Headers_Jeel.xlsx", sha256: "2ce1ed2b627fe5b4d3cc3e6436026e20baf5fa2cc32ae0b3ec5bff5acbb32ea0" };

it("privacy: no real contacts file in the repo: every workbook is an allowlisted synthetic file or the reviewed header list", () => {
  const workbooks = ["docs", "public", "src", "scripts"].flatMap((dir) => {
    try {
      return listFiles(dir, [".xlsx", ".xls", ".xlsm", ".csv"]);
    } catch {
      return [];
    }
  });
  expect(workbooks.length).toBeGreaterThan(0);
  const synthetic = new Set(ALLOWED_WORKBOOKS.map((workbook) => workbook.sha256));
  for (const path of workbooks) {
    const sha256 = createHash("sha256").update(readFileSync(path)).digest("hex");
    const rel = repoPath(path);
    if (rel === HEADER_LIST.path) expect(sha256, rel).toBe(HEADER_LIST.sha256);
    else expect(synthetic.has(sha256), `${rel} isn't an allowlisted synthetic file`).toBe(true);
  }
  // Every allowlisted file is synthetic (TR-69 adds only the real test file's hash, never the file).
  for (const workbook of ALLOWED_WORKBOOKS) expect(workbook.note).toMatch(/fictional|synthetic/i);
  expect(DISCOVERY_TEXT.confirm.whatIsSent).toContain("company, city, state, website, contact name, contact title");
});
