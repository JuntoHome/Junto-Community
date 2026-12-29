import { readFileSync } from "node:fs";
import ExcelJS from "exceljs";
import JSZip from "jszip";
import { beforeAll, describe, expect, it } from "vitest";
import { toArrayBuffer } from "../__fixtures__/build-workbook";
import { worldResult } from "../__fixtures__/discover-harness";
import { runPipeline } from "../__fixtures__/pipeline";
import { SAMPLE_PATH } from "../__fixtures__/records";
import { chatReducer, firstUserMessage, initialChatState, type IntroDraft, introReducer, initialIntroState, pickIntroFields, PROMPT_VERSION } from "../ai";
import { BUSINESS_OWNER_BRIEF } from "../criteria/examples";
import type { SearchBrief } from "../criteria/schema";
import type { FailedBusiness, ResultEnvelope, SearchedBusiness } from "../discovery";
import { confirmedFromAi, INITIAL_BRIEF_ORIGIN, savedInSummary, type BriefOrigin } from "../ui/brief-origin";
import type { ExportBriefOrigin } from "./criteria-rows";
import { shortlistFileName } from "./file-name";
import type { ExportScope } from "./scope";
import {
  assertNoFormulas,
  buildWorkbook,
  CONTACTS_HEADER_ROW,
  CONTACTS_SHEET_NAME,
  CRITERIA_SHEET_NAME,
  FORMULA_BLOCKED_MESSAGE,
  INTRO_DRAFTS_HEADER_ROW,
  INTRO_DRAFTS_SHEET_NAME,
  SHORTLIST_SHEET_NAME,
} from "./workbook";

/**
 * The export with AI-set criteria and intro drafts (TR-52), end to end from the committed
 * synthetic sample: the wizard's origin rules (`ui/brief-origin.ts`) and the intro reducer make
 * the inputs, `buildWorkbook()` makes the file, and ExcelJS and JSZip read it back.
 */

const NOW = new Date(Date.UTC(2026, 10, 27, 10));
const SOURCE = { fileName: "JCA_Synthetic_Contacts.xlsx", layout: "Synthetic", sheetName: "Contacts", sha256: "0".repeat(64) };

/** The role change walkthrough: SYN-0006 first at 100, SYN-0001 at rank 7 (README, "Expected results"). */
const ROLE_CHANGE_BRIEF: SearchBrief = {
  ...BUSINESS_OWNER_BRIEF,
  preferences: BUSINESS_OWNER_BRIEF.preferences.map((criterion) =>
    criterion.field === "title" ? { field: "title", operator: "equals", value: "Operations Manager" } : criterion,
  ),
};

type Pipeline = Awaited<ReturnType<typeof runPipeline>>;
type Drafts = Record<string, IntroDraft>;
type Cell = { value: ExcelJS.CellValue; numFmt: string | undefined };

const withVersion = (origin: BriefOrigin): ExportBriefOrigin => ({ ...origin, aiRulesVersion: PROMPT_VERSION });
const FORM = withVersion(INITIAL_BRIEF_ORIGIN);

/** The first user message of a chat where `messages` were typed, as the chat panel passes it on confirm. */
function chatFirstMessage(...messages: string[]): string | null {
  let state = initialChatState();
  for (const text of messages) {
    state = chatReducer(state, { type: "send", text });
    state = chatReducer(state, { type: "received", requestId: state.requestId, reply: "OK", note: null, proposal: null });
  }
  return firstUserMessage(state);
}

/** Drafts written through the intro reducer, as the panel does: the AI's text, then the user's edit if any. */
function writeDrafts(result: Pipeline, entries: { recordId: string; aiText: string; edit?: string }[]): Drafts {
  let state = initialIntroState;
  for (const { recordId, aiText, edit } of entries) {
    const row = result.records.find((r) => r.normalized.recordId === recordId);
    if (!row) throw new Error(`No record ${recordId}`);
    const picked = pickIntroFields({ record: row });
    if (!picked.ok) throw new Error(picked.error);
    state = introReducer(state, { type: "request", recordId, intro: picked.intro, intent: "business_owner", goal: "" });
    state = introReducer(state, { type: "received", requestId: state.requestId, draft: aiText });
    if (edit !== undefined) state = introReducer(state, { type: "edit", recordId, text: edit });
  }
  return { ...state.drafts };
}

type Searched = Record<string, SearchedBusiness>;

async function exportFile(
  result: Pipeline,
  origin: ExportBriefOrigin,
  introDrafts: Drafts = {},
  searched: Searched = {},
  failed: Record<string, FailedBusiness> = {},
  scope?: ExportScope,
) {
  const bytes = await buildWorkbook(result.rankResult, result.mapping, {
    counts: result.counts,
    source: SOURCE,
    now: NOW,
    origin,
    introDrafts,
    searched,
    failed,
    scope,
  });
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(bytes);
  return { bytes, workbook };
}

/** Every cell of a sheet, by row, as value and number format. */
function cells(sheet: ExcelJS.Worksheet): Cell[][] {
  const rows: Cell[][] = [];
  sheet.eachRow({ includeEmpty: true }, (row, rowNumber) => {
    const values: Cell[] = [];
    row.eachCell({ includeEmpty: true }, (cell) => values.push({ value: cell.value, numFmt: cell.numFmt }));
    rows[rowNumber - 1] = values;
  });
  return rows;
}

/** The Criteria sheet's Item / Details pairs. */
function criteriaPairs(workbook: ExcelJS.Workbook): [string, string][] {
  const sheet = workbook.getWorksheet(CRITERIA_SHEET_NAME)!;
  const pairs: [string, string][] = [];
  sheet.eachRow((row) => pairs.push([String(row.getCell(1).value ?? ""), String(row.getCell(2).value ?? "")]));
  return pairs;
}

const detailsOf = (workbook: ExcelJS.Workbook, label: string) =>
  criteriaPairs(workbook).filter(([item]) => item === label).map(([, details]) => details);

const sheetNames = (workbook: ExcelJS.Workbook) => workbook.worksheets.map((s) => s.name);

describe("export with AI criteria and intro drafts (TR-52)", () => {
  let result: Pipeline;
  let formShortlist: Cell[][];
  beforeAll(async () => {
    result = await runPipeline(toArrayBuffer(readFileSync(SAMPLE_PATH)), ROLE_CHANGE_BRIEF);
    // Guard: the walkthrough's ranks, which the drafts cases below rely on.
    const rankOf = (id: string) => result.rankResult.shortlist.find((r) => r.record.normalized.recordId === id)?.rank;
    expect([rankOf("SYN-0006"), rankOf("SYN-0001")]).toEqual([1, 7]);
    formShortlist = cells((await exportFile(result, FORM)).workbook.getWorksheet(SHORTLIST_SHEET_NAME)!);
  });

  /** Every case leaves the Shortlist sheet exactly as the plain form export has it. */
  const expectShortlistUnchanged = (workbook: ExcelJS.Workbook) =>
    expect(cells(workbook.getWorksheet(SHORTLIST_SHEET_NAME)!)).toEqual(formShortlist);

  it("form brief, no drafts: Criteria set by Form, and only Shortlist and Criteria", async () => {
    const { workbook } = await exportFile(result, FORM);
    expect(sheetNames(workbook)).toEqual([SHORTLIST_SHEET_NAME, CRITERIA_SHEET_NAME]);
    expect(detailsOf(workbook, "Criteria set by")).toEqual(["Form"]);
    expect(detailsOf(workbook, "What you asked for")).toEqual([]);
    expect(detailsOf(workbook, "AI rules version")).toEqual([]);
  });

  it("AI brief from 'owners in Phoenix': AI chat, the request and the AI rules version", async () => {
    const origin = withVersion(confirmedFromAi(INITIAL_BRIEF_ORIGIN, chatFirstMessage("owners in Phoenix", "Owner, please")));
    const { workbook } = await exportFile(result, origin);
    expect(detailsOf(workbook, "Criteria set by")).toEqual(["AI chat"]);
    expect(detailsOf(workbook, "What you asked for")).toEqual(["owners in Phoenix"]);
    expect(detailsOf(workbook, "AI rules version")).toEqual(["2.3"]);
    // Right after the brief's lines, before the Scoring section (eachRow skips the blank row).
    const items = criteriaPairs(workbook).map(([item]) => item);
    expect(items.slice(items.indexOf("Criteria set by"), items.indexOf("Criteria set by") + 5)).toEqual([
      "Criteria set by",
      "What you asked for",
      "AI rules version",
      "Scoring",
      "Scoring version",
    ]);
    expectShortlistUnchanged(workbook);
  });

  it("AI brief, then a summary edit: AI chat, then edited", async () => {
    const ai = confirmedFromAi(INITIAL_BRIEF_ORIGIN, "owners in Phoenix");
    const edited = savedInSummary(ai, ROLE_CHANGE_BRIEF, { ...ROLE_CHANGE_BRIEF, listSize: 30 });
    const { workbook } = await exportFile(result, withVersion(edited));
    expect(detailsOf(workbook, "Criteria set by")).toEqual(["AI chat, then edited"]);
    expect(detailsOf(workbook, "What you asked for")).toEqual(["owners in Phoenix"]);
  });

  it("AI brief, then a Results revision confirmed: still AI chat, still the first message", async () => {
    const first = confirmedFromAi(INITIAL_BRIEF_ORIGIN, chatFirstMessage("owners in Phoenix"));
    const revised = confirmedFromAi(first, chatFirstMessage("make it Operations Manager"));
    const { workbook } = await exportFile(result, withVersion(revised));
    expect(detailsOf(workbook, "Criteria set by")).toEqual(["AI chat"]);
    expect(detailsOf(workbook, "What you asked for")).toEqual(["owners in Phoenix"]);
  });

  it("a 400 character first message with line breaks: one line, 300 characters and the ellipsis", async () => {
    const message = Array.from({ length: 8 }, (_, i) => `${String(i).repeat(49)}\n`).join("");
    expect(message.length).toBe(400);
    const { workbook } = await exportFile(result, withVersion(confirmedFromAi(INITIAL_BRIEF_ORIGIN, message)));
    const [askedFor] = detailsOf(workbook, "What you asked for");
    expect(askedFor).not.toMatch(/[\r\n]/);
    expect(Array.from(askedFor)).toHaveLength(301);
    expect(askedFor.endsWith(String.fromCodePoint(0x2026))).toBe(true);
  });

  it("a first message '=SUM(1,1)': a text cell with the Text format, value unchanged", async () => {
    const { bytes, workbook } = await exportFile(result, withVersion(confirmedFromAi(INITIAL_BRIEF_ORIGIN, "=SUM(1,1)")));
    const sheet = workbook.getWorksheet(CRITERIA_SHEET_NAME)!;
    let found: ExcelJS.Cell | null = null;
    sheet.eachRow((row) => {
      if (row.getCell(1).value === "What you asked for") found = row.getCell(2);
    });
    const cell = found as ExcelJS.Cell | null;
    expect(cell?.value).toBe("=SUM(1,1)");
    expect(cell?.type).toBe(ExcelJS.ValueType.String);
    expect(cell?.numFmt).toBe("@");
    await expectNoFormulaXml(bytes, 2);
  });

  it("two drafts: an Intro drafts sheet after Criteria, in rank order, with the edited text", async () => {
    const drafts = writeDrafts(result, [
      { recordId: "SYN-0001", aiText: "Hello from the AI.", edit: "Hello, my edited intro.\nSecond line." },
      { recordId: "SYN-0006", aiText: "Hi there, [Your name] here." },
    ]);
    const origin = withVersion(confirmedFromAi(INITIAL_BRIEF_ORIGIN, "owners in Phoenix"));
    const { bytes, workbook } = await exportFile(result, origin, drafts);
    expect(sheetNames(workbook)).toEqual([SHORTLIST_SHEET_NAME, CRITERIA_SHEET_NAME, INTRO_DRAFTS_SHEET_NAME]);

    const sheet = workbook.getWorksheet(INTRO_DRAFTS_SHEET_NAME)!;
    expect(sheet.getRow(INTRO_DRAFTS_HEADER_ROW).values).toEqual([undefined, "Rank", "Record ID", "Company", "Draft"]);
    expect(sheet.getRow(INTRO_DRAFTS_HEADER_ROW).getCell(1).font?.bold).toBe(true);

    const company = (id: string) => drafts[id].intro.company;
    expect(sheet.getRow(2).values).toEqual([undefined, 1, "SYN-0006", company("SYN-0006"), "Hi there, [Your name] here."]);
    expect(sheet.getRow(3).values).toEqual([
      undefined,
      7,
      "SYN-0001",
      company("SYN-0001"),
      "Hello, my edited intro.\nSecond line.",
    ]);
    expect(sheet.rowCount).toBe(3);

    // Layout: frozen at the header, widths, only Draft wraps, every text cell is Text.
    expect(sheet.views[0]).toMatchObject({ state: "frozen", ySplit: INTRO_DRAFTS_HEADER_ROW });
    expect([1, 2, 3, 4].map((c) => sheet.getColumn(c).width)).toEqual([8, 14, 30, 90]);
    expect(sheet.getCell(2, 4).alignment?.wrapText).toBe(true);
    expect(sheet.getCell(2, 3).alignment?.wrapText).toBeFalsy();
    expect(sheet.getCell(2, 1).numFmt).not.toBe("@");
    for (const column of [2, 3, 4]) expect(sheet.getCell(2, column).numFmt).toBe("@");

    // The filter covers the header and both drafts.
    const zip = await JSZip.loadAsync(bytes);
    const xml = await zip.file("xl/worksheets/sheet3.xml")!.async("string");
    expect(xml).toContain('<autoFilter ref="A1:D3"/>');
    expectShortlistUnchanged(workbook);
  });

  it("a draft for a record outside the shortlist: Not in shortlist, after the ranked ones", async () => {
    const shortlisted = new Set(result.rankResult.shortlist.map((r) => r.record.normalized.recordId));
    // Guard: SYN-0300 isn't in the 40 rows.
    expect(shortlisted.has("SYN-0300")).toBe(false);
    const drafts = writeDrafts(result, [
      { recordId: "SYN-0300", aiText: "An intro for a record that left the list." },
      { recordId: "SYN-0001", aiText: "Rank 7 intro." },
    ]);
    const { workbook } = await exportFile(result, FORM, drafts);
    const sheet = workbook.getWorksheet(INTRO_DRAFTS_SHEET_NAME)!;
    expect([2, 3].map((r) => [sheet.getCell(r, 1).value, sheet.getCell(r, 2).value])).toEqual([
      [7, "SYN-0001"],
      ["Not in shortlist", "SYN-0300"],
    ]);
    expect(sheet.getCell(3, 1).numFmt).toBe("@");
  });

  it("drafts that start with =HYPERLINK(...) or @cmd stay text, and no sheet's XML has a formula", async () => {
    const drafts = writeDrafts(result, [
      { recordId: "SYN-0006", aiText: '=HYPERLINK("http://example.invalid","click")' },
      { recordId: "SYN-0001", aiText: "Fine.", edit: "@cmd /c calc" },
    ]);
    const { bytes, workbook } = await exportFile(result, FORM, drafts);
    const sheet = workbook.getWorksheet(INTRO_DRAFTS_SHEET_NAME)!;
    for (const [row, text] of [
      [2, '=HYPERLINK("http://example.invalid","click")'],
      [3, "@cmd /c calc"],
    ] as const) {
      const cell = sheet.getCell(row, 4);
      expect(cell.value).toBe(text);
      expect(cell.type).toBe(ExcelJS.ValueType.String);
      expect(cell.numFmt).toBe("@");
    }
    await expectNoFormulaXml(bytes, 3);
  });

  it("an empty draft is skipped, and with no other draft there is no sheet", async () => {
    const drafts = writeDrafts(result, [{ recordId: "SYN-0006", aiText: "Hello.", edit: "   \n  " }]);
    const { workbook } = await exportFile(result, FORM, drafts);
    expect(sheetNames(workbook)).toEqual([SHORTLIST_SHEET_NAME, CRITERIA_SHEET_NAME]);

    const withOther = writeDrafts(result, [
      { recordId: "SYN-0006", aiText: "Hello.", edit: "" },
      { recordId: "SYN-0001", aiText: "Kept." },
    ]);
    const sheet = (await exportFile(result, FORM, withOther)).workbook.getWorksheet(INTRO_DRAFTS_SHEET_NAME)!;
    expect(sheet.rowCount).toBe(2);
    expect(sheet.getCell(2, 2).value).toBe("SYN-0001");
  });

  it("gives identical sheet contents for the same inputs twice", async () => {
    const origin = withVersion(confirmedFromAi(INITIAL_BRIEF_ORIGIN, "owners in Phoenix"));
    const make = () =>
      exportFile(
        result,
        origin,
        writeDrafts(result, [
          { recordId: "SYN-0001", aiText: "One.", edit: "One, edited." },
          { recordId: "SYN-0006", aiText: "Six." },
          { recordId: "SYN-0300", aiText: "Out." },
        ]),
      );
    const [a, b] = [await make(), await make()];
    expect(sheetNames(a.workbook)).toEqual(sheetNames(b.workbook));
    for (const sheet of a.workbook.worksheets) expect(cells(sheet)).toEqual(cells(b.workbook.getWorksheet(sheet.name)!));
  });
});

describe("export with Find contacts results (TR-67)", () => {
  let result: Pipeline;
  let found: ResultEnvelope;
  let nothing: ResultEnvelope;
  beforeAll(async () => {
    result = await runPipeline(toArrayBuffer(readFileSync(SAMPLE_PATH)), ROLE_CHANGE_BRIEF);
    [found, nothing] = await Promise.all(["t01-official-email", "t12-limits-and-failures"].map(worldResult));
  });

  /** The Shortlist sheet's row for one record, as header to value. */
  function shortlistRow(workbook: ExcelJS.Workbook, recordId: string) {
    const sheet = workbook.getWorksheet(SHORTLIST_SHEET_NAME)!;
    const headers = (sheet.getRow(1).values as unknown[]).slice(1);
    let values: unknown[] | null = null;
    sheet.eachRow((row) => {
      if (row.getCell(2).value === recordId) values = (row.values as unknown[]).slice(1);
    });
    if (!values) throw new Error(`No row ${recordId}`);
    const row = values as unknown[];
    return Object.fromEntries(headers.map((header, i) => [header, row[i] ?? null]));
  }

  it("adds Contacts after Criteria and before Intro drafts, with its frozen bold header", async () => {
    const drafts = writeDrafts(result, [{ recordId: "SYN-0006", aiText: "Hello." }]);
    const { workbook } = await exportFile(result, FORM, drafts, { "SYN-0006": { company: "Synthetic Company 0006", result: found } });
    expect(sheetNames(workbook)).toEqual([SHORTLIST_SHEET_NAME, CRITERIA_SHEET_NAME, CONTACTS_SHEET_NAME, INTRO_DRAFTS_SHEET_NAME]);

    const sheet = workbook.getWorksheet(CONTACTS_SHEET_NAME)!;
    expect(CONTACTS_SHEET_NAME).toBe("Contacts");
    expect(CONTACTS_HEADER_ROW).toBe(1);
    expect((sheet.getRow(CONTACTS_HEADER_ROW).values as unknown[]).slice(1)).toEqual([
      "Rank",
      "Record ID",
      "Company",
      "Kind",
      "Route type",
      "Value",
      "Person",
      "Role",
      "Scope",
      "Evidence label",
      "Verification",
      "Source URL",
      "Source title",
      "Source date",
      "Target status",
      "Pathway status",
      "Why",
      "Searches used",
      "Pages read",
    ]);
    expect(sheet.getRow(CONTACTS_HEADER_ROW).getCell(1).font?.bold).toBe(true);
    expect(sheet.views[0]).toMatchObject({ state: "frozen", ySplit: CONTACTS_HEADER_ROW });

    // Two routes for SYN-0006 (rank 1). Rank and the counts are numbers; every string is Text.
    expect(sheet.rowCount).toBe(3);
    expect([2, 3].map((r) => [sheet.getCell(r, 1).value, sheet.getCell(r, 4).value, sheet.getCell(r, 6).value])).toEqual([
      [1, "Route", "dana@saguaro-metal.example"],
      [1, "Route", "info@saguaro-metal.example"],
    ]);
    for (const column of [1, 18, 19]) expect(typeof sheet.getCell(2, column).value).toBe("number");
    for (const column of [2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17]) expect(sheet.getCell(2, column).numFmt).toBe("@");
    // The inbox has no person: a truly empty cell.
    expect(sheet.getCell(3, 7).value).toBeNull();
    expect(sheet.getCell(2, 17).alignment?.wrapText).toBe(true);
  });

  const EMPTY = {
    "Search status": null,
    "Find contacts result": null,
    "Contact status": null,
    "Found contact": null,
    "Found route type": null,
    "Found email": null,
    Verification: null,
    "Source URL": null,
    Leads: null,
    "Next Best Option": null,
    "Other Ways In": null,
  };

  it("no business searched: no Contacts sheet, and the eleven Shortlist columns are there but empty", async () => {
    const { workbook } = await exportFile(result, FORM);
    expect(sheetNames(workbook)).toEqual([SHORTLIST_SHEET_NAME, CRITERIA_SHEET_NAME]);
    const headers = (workbook.getWorksheet(SHORTLIST_SHEET_NAME)!.getRow(1).values as unknown[]).slice(-11);
    expect(headers).toEqual(Object.keys(EMPTY));
    expect(shortlistRow(workbook, "SYN-0006")).toMatchObject(EMPTY);
  });

  it("an inbox to use first is named by its route type, so it never reads as the person's own email", async () => {
    const inbox = await worldResult("t02-general-inbox");
    const { workbook } = await exportFile(result, FORM, {}, { "SYN-0006": { company: "Synthetic Company 0006", result: inbox } });
    expect(shortlistRow(workbook, "SYN-0006")).toMatchObject({
      "Find contacts result": "Next best option",
      "Contact status": "Not established after the full search",
      "Found contact": null,
      "Found route type": "General inbox",
      "Found email": "info@cholla-freight.example",
    });
  });

  it("puts leads, the next best option and the other ways in in their own columns", async () => {
    const [conflict, chain, manager, phone, lead] = await Promise.all(
      ["t13-conflicting-role", "t06-chain-branch", "t05-alternate-manager", "t11-access-limited", "t07-historical-listings"].map(worldResult),
    );
    const ids = result.rankResult.shortlist.slice(0, 7).map((row) => row.record.normalized.recordId);
    const { workbook } = await exportFile(
      result,
      FORM,
      {},
      Object.fromEntries([conflict, chain, manager, phone, lead, found, nothing].map((r, i) => [ids[i], { company: "Company", result: r }])),
    );
    const groups = ids.map((id) => {
      const row = shortlistRow(workbook, id);
      return [row.Leads, row["Next Best Option"], row["Other Ways In"]];
    });
    expect(groups).toEqual([
      [
        "Named contact: Ellen Park, Branch Manager, ellen.park@redrock-realty.example (Conflicting/unresolved)",
        "Branch inbox: sedona@redrock-realty.example",
        null,
      ],
      [null, "Branch inbox: mesa@desertsun-hardware.example", "Corporate inbox: partnerships@desertsun-hardware.example"],
      [null, "Another named contact: Ray Kim, Practice Manager, ray.kim@palo-verde-dental.example", null],
      [null, "Phone: (602) 555-0142", null],
      ["Named contact: Nora Diaz, Owner, nora@coppercanyon-catering.example (Published, not fully corroborated)", null, null],
      // The person's own email was accepted: it is in Found email, and is no next best option.
      [null, null, "General inbox: info@saguaro-metal.example"],
      [null, null, null],
    ]);
  });

  it("several leads and other ways in: one per line, in the result's order, wrapped, as text", async () => {
    const [target, inbox] = found.routes;
    const route = (routeId: string, changes: Partial<typeof inbox>) => ({ ...inbox, routeId, ...changes });
    const many: ResultEnvelope = {
      ...found,
      targetStatus: "not_established",
      primaryRouteId: "p",
      otherRouteIds: ["o1", "o2", "o3"],
      leadIds: ["l1", "l2"],
      routes: [
        { ...target, routeId: "p", routeType: "alternative_named", recipientName: "=1+1", recipientRole: null },
        route("o1", { routeType: "department", value: "sales@example.invalid" }),
        route("o2", { routeType: "form", value: "https://saguaro-metal.example/contact" }),
        route("o3", { routeType: "phone", value: "(602) 555-0142" }),
        route("l1", { evidenceLabel: "historical", value: "old@example.invalid" }),
        route("l2", { evidenceLabel: "published_not_fully_corroborated", value: "other@example.invalid" }),
      ],
    };
    const { bytes, workbook } = await exportFile(result, FORM, {}, { "SYN-0006": { company: "Company", result: many } });
    expect(shortlistRow(workbook, "SYN-0006")).toMatchObject({
      Leads: "General inbox: old@example.invalid (Historical)\nGeneral inbox: other@example.invalid (Published, not fully corroborated)",
      "Next Best Option": "Another named contact: =1+1, dana@saguaro-metal.example",
      "Other Ways In": "Department inbox: sales@example.invalid\nContact form: https://saguaro-metal.example/contact\nPhone: (602) 555-0142",
    });
    // SYN-0006 is rank 1, so row 2. The last three columns.
    const sheet = workbook.getWorksheet(SHORTLIST_SHEET_NAME)!;
    for (const back of [0, 1, 2]) {
      const cell = sheet.getCell(2, sheet.columnCount - back);
      expect([cell.type, cell.numFmt, cell.alignment?.wrapText]).toEqual([ExcelJS.ValueType.String, "@", true]);
    }
    await expectNoFormulaXml(bytes, 3);
  });

  it("a business that couldn't be searched says so in the Shortlist, and has a row with why on Contacts", async () => {
    const { workbook } = await exportFile(result, FORM, {}, {}, { "SYN-0006": { company: "Synthetic Company 0006", reason: "You stopped the run." } });
    expect(sheetNames(workbook)).toEqual([SHORTLIST_SHEET_NAME, CRITERIA_SHEET_NAME, CONTACTS_SHEET_NAME]);
    expect(shortlistRow(workbook, "SYN-0006")).toMatchObject({ ...EMPTY, "Search status": "Failed", "Find contacts result": "Couldn't search" });
    const sheet = workbook.getWorksheet(CONTACTS_SHEET_NAME)!;
    expect(sheet.rowCount).toBe(2);
    expect([1, 2, 3, 4, 17, 18].map((column) => sheet.getCell(2, column).value)).toEqual([
      1,
      "SYN-0006",
      "Synthetic Company 0006",
      "Couldn't search",
      "You stopped the run.",
      null,
    ]);
  });

  it("fills the Shortlist's contact columns for searched rows only", async () => {
    const { workbook } = await exportFile(result, FORM, {}, {
      "SYN-0006": { company: "Synthetic Company 0006", result: found },
      "SYN-0001": { company: "Synthetic Company 0001", result: nothing },
    });
    expect(shortlistRow(workbook, "SYN-0006")).toMatchObject({
      "Find contacts result": "Contact found",
      "Contact status": "Accepted",
      "Search status": "Completed",
      "Found contact": "Dana Ruiz (Owner)",
      "Found email": "dana@saguaro-metal.example",
      Verification: "Verified",
      "Source URL": "https://saguaro-metal.example/contact",
    });
    expect(shortlistRow(workbook, "SYN-0001")).toMatchObject({
      "Find contacts result": "Web search didn't answer",
      "Contact status": "Not every step got an answer",
      "Search status": "Partially completed",
      "Found contact": null,
      "Found email": null,
    });
    const unsearched = result.rankResult.shortlist[1].record.normalized.recordId;
    expect(shortlistRow(workbook, unsearched)).toMatchObject(EMPTY);
  });

  it("a source title and a person starting with = stay text, and no sheet's XML has a formula", async () => {
    const planted: ResultEnvelope = {
      ...found,
      explanation: "@cmd /c calc",
      evidence: found.evidence.map((item) => ({ ...item, sourceTitle: '=HYPERLINK("http://example.invalid","click")' })),
      routes: found.routes.map((route) => (route.routeId === "route-1" ? { ...route, recipientRole: "+SUM(1,1)" } : route)),
    };
    const { bytes, workbook } = await exportFile(result, FORM, {}, { "SYN-0006": { company: "=1+1", result: planted } });
    const sheet = workbook.getWorksheet(CONTACTS_SHEET_NAME)!;
    for (const [column, text] of [
      [3, "=1+1"],
      [8, "+SUM(1,1)"],
      [13, '=HYPERLINK("http://example.invalid","click")'],
      [17, "@cmd /c calc"],
    ] as const) {
      const cell = sheet.getCell(2, column);
      expect(cell.value).toBe(text);
      expect(cell.type).toBe(ExcelJS.ValueType.String);
      expect(cell.numFmt).toBe("@");
    }
    expect(() => assertNoFormulas(workbook)).not.toThrow();
    await expectNoFormulaXml(bytes, 3);
  });
});

describe("export of part of the shortlist", () => {
  let result: Pipeline;
  let found: ResultEnvelope;
  beforeAll(async () => {
    result = await runPipeline(toArrayBuffer(readFileSync(SAMPLE_PATH)), ROLE_CHANGE_BRIEF);
    found = await worldResult("t01-official-email");
  });
  const column = (workbook: ExcelJS.Workbook, name: string, index: number) => {
    const values: unknown[] = [];
    workbook.getWorksheet(name)!.eachRow((row, n) => n > 1 && values.push(row.getCell(index).value));
    return values;
  };

  it("selected: only those businesses on every sheet, with their own ranks, in rank order", async () => {
    const drafts = writeDrafts(result, [
      { recordId: "SYN-0001", aiText: "Kept." },
      { recordId: "SYN-0006", aiText: "Left out." },
    ]);
    const other = result.rankResult.shortlist[3].record.normalized.recordId;
    const business = { company: "Company", result: found };
    const scope: ExportScope = { kind: "selected", recordIds: ["SYN-0001", other], filters: [] };
    const failed = { [other]: { company: "Company", reason: "Stopped." }, "SYN-0002": { company: "Company", reason: "Stopped." } };
    const { workbook } = await exportFile(result, FORM, drafts, { "SYN-0001": business, "SYN-0006": business }, failed, scope);

    // SYN-0001 is rank 7 of the whole list, and stays 7.
    expect(column(workbook, SHORTLIST_SHEET_NAME, 1)).toEqual([4, 7]);
    expect(column(workbook, SHORTLIST_SHEET_NAME, 2)).toEqual([other, "SYN-0001"]);
    expect(new Set(column(workbook, CONTACTS_SHEET_NAME, 2))).toEqual(new Set([other, "SYN-0001"]));
    expect(column(workbook, INTRO_DRAFTS_SHEET_NAME, 2)).toEqual(["SYN-0001"]);

    const total = result.rankResult.shortlist.length;
    expect(detailsOf(workbook, "Businesses")).toEqual([`2 of the ${total} in your shortlist: the ones you selected`]);
    expect(detailsOf(workbook, "Filters")).toEqual([]);
    const lines = detailsOf(workbook, "");
    expect(lines).toContain(`${total} in your shortlist`);
    expect(lines).not.toContain(`${total} in your shortlist and export`);
  });

  it("filtered: the Criteria sheet names the filters; the whole list has no such section", async () => {
    const scope: ExportScope = { kind: "filtered", recordIds: ["SYN-0006"], filters: ['Company contains "=1+1"', "Score is 90 or more"] };
    const { workbook, bytes } = await exportFile(result, FORM, {}, {}, {}, scope);
    expect(detailsOf(workbook, "Filters")).toEqual(['Company contains "=1+1"; Score is 90 or more']);
    await expectNoFormulaXml(bytes, 2);
    expect(detailsOf((await exportFile(result, FORM)).workbook, "Businesses")).toEqual([]);
  });

  it("the file's name says which part it is", () => {
    const date = new Date(2026, 10, 16);
    expect(shortlistFileName(date)).toBe("JCA_Shortlist_2026-11-16.xlsx");
    expect(shortlistFileName(date, "selected")).toBe("JCA_Shortlist_2026-11-16_selected.xlsx");
    expect(shortlistFileName(date, "filtered")).toBe("JCA_Shortlist_2026-11-16_filtered.xlsx");
  });
});

describe("assertNoFormulas and the Intro drafts sheet", () => {
  it("checks every sheet, so a formula planted on the third sheet blocks the export", () => {
    const workbook = new ExcelJS.Workbook();
    for (const name of [SHORTLIST_SHEET_NAME, CRITERIA_SHEET_NAME]) workbook.addWorksheet(name).getCell("A1").value = "text";
    const drafts = workbook.addWorksheet(INTRO_DRAFTS_SHEET_NAME);
    drafts.getCell("D4").value = "=SUM(1,1)";
    expect(() => assertNoFormulas(workbook)).not.toThrow();
    drafts.getCell("D5").value = { formula: "SUM(1,1)", date1904: false };
    expect(() => assertNoFormulas(workbook)).toThrow(FORMULA_BLOCKED_MESSAGE);
  });

  it("covers the Contacts sheet too: a formula planted there blocks the export (TR-67)", () => {
    const workbook = new ExcelJS.Workbook();
    for (const name of [SHORTLIST_SHEET_NAME, CRITERIA_SHEET_NAME]) workbook.addWorksheet(name).getCell("A1").value = "text";
    const contacts = workbook.addWorksheet(CONTACTS_SHEET_NAME);
    contacts.getCell("L4").value = "=HYPERLINK(1)";
    expect(() => assertNoFormulas(workbook)).not.toThrow();
    contacts.getCell("L5").value = { formula: "HYPERLINK(1)", date1904: false };
    expect(() => assertNoFormulas(workbook)).toThrow(FORMULA_BLOCKED_MESSAGE);
  });
});

/** No worksheet in the file has a formula element; `sheets` is how many worksheets it has. */
async function expectNoFormulaXml(bytes: ArrayBuffer, sheets: number) {
  const zip = await JSZip.loadAsync(bytes);
  const names = Object.keys(zip.files).filter((name) => /^xl\/worksheets\/sheet\d+\.xml$/.test(name));
  expect(names).toHaveLength(sheets);
  for (const name of names) expect(await zip.file(name)!.async("string")).not.toMatch(/<f[\s>]/);
}
