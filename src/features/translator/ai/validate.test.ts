import { readFileSync } from "node:fs";
import { beforeAll, describe, expect, it } from "vitest";
import { importWorkbook } from "../__fixtures__/import-pipeline";
import { SAMPLE_PATH } from "../__fixtures__/records";
import { BUSINESS_OWNER_BRIEF } from "../criteria/examples";
import { searchBriefSchema, type SearchBrief } from "../criteria/schema";
import { toBrief } from "../criteria/from-form";
import { briefToFormState } from "../criteria/to-form";
import { fieldOptions } from "../normalize/field-options";
import type { GroupedRecord } from "../normalize/duplicates";
import { buildFileSummary, type FileSummary } from "./summary";
import { MAX_ASSUMPTION_CHARS, MAX_ASSUMPTIONS, parseInterviewReply, VALIDATE_TEXT } from "./validate";

// The synthetic sample's summary (TR-40): cities Glendale, Mesa, Phoenix, Tempe, Scottsdale; state AZ;
// industries Business Services, Fabrication, Logistics, Technology, Retail. Flagstaff and Mining aren't in it.
let summary: FileSummary;
let records: readonly GroupedRecord[];

beforeAll(async () => {
  const bytes = readFileSync(SAMPLE_PATH);
  const { workbook, grouping } = await importWorkbook(
    bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer,
  );
  summary = buildFileSummary(grouping.records, workbook.layout.id);
  records = grouping.records;
});

const MESSAGE = "Here is a brief. Does it look right?";

/** A reply as OpenAI sends it: JSON text, with `priorityOrder: null` for "not given". */
const reply = (proposal: unknown, message: string = MESSAGE) => JSON.stringify({ message, proposal });

/** The business owner brief in transport form, with some parts changed. */
const brief = (changes: Partial<Record<keyof SearchBrief, unknown>> = {}) => ({
  ...BUSINESS_OWNER_BRIEF,
  priorityOrder: null,
  ...changes,
});

const city = (value: unknown, operator = "equals") => ({ field: "city", operator, value });

/** The proposal and note of a reply that must parse (with the current brief the AI started from, if any). */
function parse(raw: unknown, currentBrief?: SearchBrief) {
  const result = parseInterviewReply(raw, summary, currentBrief);
  if (!result.ok) throw new Error(`expected ok, got ${result.reason}`);
  return result;
}

describe("parseInterviewReply: shape", () => {
  it("accepts a reply with no proposal yet", () => {
    expect(parseInterviewReply(reply(null, "Where are your customers?"), summary)).toEqual({
      ok: true,
      reply: { message: "Where are your customers?", proposal: null },
      note: null,
    });
  });

  it("accepts the business owner brief unchanged (as JSON text or an object)", () => {
    expect(parse(reply(brief()))).toEqual({ ok: true, reply: { message: MESSAGE, proposal: BUSINESS_OWNER_BRIEF }, note: null });
    expect(parse({ message: MESSAGE, proposal: brief() }).reply.proposal).toEqual(BUSINESS_OWNER_BRIEF);
  });

  it("never takes an importance order from the AI (prompt 2.1): one it sends anyway is ignored", () => {
    expect(parse(reply(brief({ priorityOrder: ["title", "industry", "employees"] }))).reply.proposal).toEqual(BUSINESS_OWNER_BRIEF);
    // Even one that would break a brief rule: it is dropped before the check, so the proposal stays.
    expect(parse(reply(brief({ priorityOrder: ["geography"] }))).reply.proposal).toEqual(BUSINESS_OWNER_BRIEF);
  });

  it("carries over the current brief's importance order, completed in the form's order (TR-45)", () => {
    const ordered: SearchBrief = { ...BUSINESS_OWNER_BRIEF, priorityOrder: ["title", "industry", "employees"] };
    expect(parse(reply(brief()), ordered).reply.proposal?.priorityOrder).toEqual(["title", "industry", "employees"]);
    // A preference the order left out is added at the end. The ranking already weights it last (weightsFor).
    const partly: SearchBrief = { ...BUSINESS_OWNER_BRIEF, priorityOrder: ["title", "industry"] };
    expect(parse(reply(brief()), partly).reply.proposal?.priorityOrder).toEqual(["title", "industry", "employees"]);
  });

  it("keeps the carried-over order only for the preferences still there", () => {
    const ordered: SearchBrief = { ...BUSINESS_OWNER_BRIEF, priorityOrder: ["title", "industry", "employees"] };
    const withoutTitle = brief({ preferences: BUSINESS_OWNER_BRIEF.preferences.filter(({ field }) => field !== "title") });
    expect(parse(reply(withoutTitle), ordered).reply.proposal?.priorityOrder).toEqual(["industry", "employees"]);
    const noPreferences = brief({ preferences: [] });
    expect(parse(reply(noPreferences), ordered).reply.proposal).not.toHaveProperty("priorityOrder");
  });

  it.each([
    ["text that isn't JSON", "not json"],
    ["a reply without a message", JSON.stringify({ proposal: null })],
    ["a reply with an extra key", JSON.stringify({ message: MESSAGE, proposal: null, rows: [] })],
    ["a reply without a proposal key", JSON.stringify({ message: MESSAGE })],
    ["an empty message", reply(null, "")],
    ["a message of only spaces", reply(null, "   ")],
    ["a message over 800 characters", reply(null, "a".repeat(801))],
    ["a JSON array", "[]"],
    ["null", "null"],
    ["nothing", undefined],
  ])("refuses %s as shape", (_, raw) => {
    expect(parseInterviewReply(raw, summary)).toEqual({ ok: false, reason: "shape" });
  });
});

describe("parseInterviewReply: text", () => {
  it("replaces an em-dash in the message with a comma and a space", () => {
    expect(parse(reply(null, "Phoenix — owners only?")).reply.message).toBe("Phoenix, owners only?");
  });

  it(`keeps ${MAX_ASSUMPTIONS} assumptions of at most ${MAX_ASSUMPTION_CHARS} characters`, () => {
    const assumptions = ["x".repeat(400), ...Array.from({ length: 7 }, (_, i) => `Assumption ${i + 2}.`)];
    const proposal = parse(reply(brief({ assumptions }))).reply.proposal;
    expect(proposal?.assumptions).toHaveLength(MAX_ASSUMPTIONS);
    expect(proposal?.assumptions[0]).toBe("x".repeat(MAX_ASSUMPTION_CHARS));
    expect(proposal?.assumptions.slice(1)).toEqual(["Assumption 2.", "Assumption 3.", "Assumption 4.", "Assumption 5."]);
  });

  it("cleans each assumption and leaves out empty ones", () => {
    const assumptions = ["Welding supplies – read as Fabrication.", "   ", "No  exclusions."];
    expect(parse(reply(brief({ assumptions }))).reply.proposal?.assumptions).toEqual(["Welding supplies, read as Fabrication.", "No exclusions."]);
  });

  it("leaves out assumptions that say what is a must-have or a preference: the chips' groups say that already", () => {
    const assumptions = [
      "Phoenix taken as a city preference, with other cities included",
      "Owners taken as a must-have title.",
      "Fabrication preferred.",
      "Tempe is required.",
      "Welding supplies read as Fabrication.",
    ];
    expect(parse(reply(brief({ assumptions }))).reply.proposal?.assumptions).toEqual(["Welding supplies read as Fabrication."]);
  });
});

describe("parseInterviewReply: values must be in the file", () => {
  it("fixes the case and spaces to the file's spelling", () => {
    const proposal = parse(
      reply(
        brief({
          mustHaves: [city("phoenix"), { field: "state", operator: "equals", value: "az" }],
          preferences: [
            { field: "industry", operator: "equals", value: "  FABRICATION " },
            { field: "title", operator: "equals", value: "owner" },
            { field: "employees", operator: "range", value: { min: 10, max: 99 } },
          ],
        }),
      ),
    ).reply.proposal;
    expect(proposal).toEqual(BUSINESS_OWNER_BRIEF);
  });

  it('turns city in ["Phoenix", "phoenix"] into city equals "Phoenix"', () => {
    const proposal = parse(reply(brief({ mustHaves: [city(["Phoenix", "phoenix"], "in")] }))).reply.proposal;
    expect(proposal?.mustHaves).toEqual([city("Phoenix")]);
  });

  it("removes duplicates from an in list and puts it in the pickers' order", () => {
    const proposal = parse(reply(brief({ mustHaves: [city(["tempe", "Phoenix", "Tempe"], "in")] }))).reply.proposal;
    expect(proposal?.mustHaves).toEqual([city(["Phoenix", "Tempe"], "in")]);
  });

  it("accepts Scottsdale, which is in the file", () => {
    const proposal = parse(reply(brief({ mustHaves: [city("Scottsdale")] }))).reply.proposal;
    expect(proposal?.mustHaves).toEqual([city("Scottsdale")]);
  });

  it("drops the proposal for a city that isn't in the file, and keeps the message", () => {
    expect(parse(reply(brief({ mustHaves: [city("Flagstaff")] })))).toEqual({
      ok: true,
      reply: { message: MESSAGE, proposal: null },
      note: `I couldn't use "Flagstaff" because it's not in this file.`,
    });
  });

  it("names every value that isn't in the file in one note", () => {
    const two = brief({
      mustHaves: [city("Flagstaff")],
      preferences: [{ field: "industry", operator: "equals", value: "Mining" }],
    });
    expect(parse(reply(two)).note).toBe(`I couldn't use "Flagstaff" and "Mining" because they're not in this file.`);

    const three = brief({ mustHaves: [city(["Phoenix", "Flagstaff", "Yuma", "flagstaff"], "in")], exclusions: [{ field: "title", operator: "equals", value: "Intern" }] });
    expect(parse(reply(three)).note).toBe(`I couldn't use "Flagstaff", "Yuma" and "Intern" because they're not in this file.`);
  });

  it("never changes a value that differs by more than case and spaces", () => {
    const result = parse(reply(brief({ mustHaves: [city("Phoenix AZ"), { field: "state", operator: "equals", value: "Arizona" }] })));
    expect(result.reply.proposal).toBeNull();
    expect(result.note).toBe(VALIDATE_TEXT.notInFile(["Phoenix AZ", "Arizona"]));
  });

  it("checks exclusions too", () => {
    const result = parse(reply(brief({ exclusions: [city("Flagstaff")] })));
    expect(result.reply.proposal).toBeNull();
    expect(result.note).toBe(`I couldn't use "Flagstaff" because it's not in this file.`);
  });

  it("removes em-dashes and cuts a long unknown value in the note", () => {
    const note = parse(reply(brief({ mustHaves: [city(`Flag—staff${"f".repeat(100)}`)] }))).note ?? "";
    expect(note).not.toMatch(/[—–]/);
    expect(note.length).toBeLessThan(200);
  });
});

describe("parseInterviewReply: only parts the form can edit", () => {
  it.each([
    ["a city preference", { preferences: [city("Phoenix")] }],
    ["a state preference", { preferences: [{ field: "state", operator: "equals", value: "AZ" }] }],
    ["an employees must-have", { mustHaves: [{ field: "employees", operator: "range", value: { min: 10, max: 99 } }] }],
    // Not "AZ": the base brief requires AZ, and leaving out a required value breaks a brief rule first.
    ["a state exclusion", { exclusions: [{ field: "state", operator: "equals", value: "NV" }] }],
  ])("drops the proposal with %s", (_, changes) => {
    expect(parse(reply(brief(changes)))).toEqual({
      ok: true,
      reply: { message: MESSAGE, proposal: null },
      note: VALIDATE_TEXT.notEditable,
    });
  });
});

describe("parseInterviewReply: the form's shape (TR-45)", () => {
  it("puts criteria in the form's field order", () => {
    const state = { field: "state", operator: "equals", value: "AZ" };
    const title = { field: "title", operator: "equals", value: "Owner" };
    const proposal = parse(
      reply(brief({ mustHaves: [state, city("Phoenix")], preferences: [title, ...BUSINESS_OWNER_BRIEF.preferences.slice(0, 1), BUSINESS_OWNER_BRIEF.preferences[2]] })),
    ).reply.proposal;
    expect(proposal).toEqual(BUSINESS_OWNER_BRIEF);
  });

  it("leaves out an empty priority order", () => {
    expect(parse(reply(brief({ priorityOrder: [] }))).reply.proposal).toEqual(BUSINESS_OWNER_BRIEF);
  });

  it("joins two criteria on one field into one list, which one picker can hold (QA 2026-12-02)", () => {
    // Two city must-haves can never both match one business: "any of these" is the only reading.
    const cities = parse(reply(brief({ mustHaves: [city("Phoenix"), city("Tempe"), { field: "state", operator: "equals", value: "AZ" }] })));
    expect(cities.note).toBeNull();
    expect(cities.reply.proposal?.mustHaves).toEqual([city(["Phoenix", "Tempe"], "in"), { field: "state", operator: "equals", value: "AZ" }]);
    // "Favor general managers" sent as a second title preference: it used to drop the whole proposal.
    const titles = parse(
      reply(brief({ preferences: [{ field: "title", operator: "equals", value: "Owner" }, { field: "title", operator: "in", value: ["General Manager", "owner"] }] })),
    );
    expect(titles.reply.proposal?.preferences).toEqual([{ field: "title", operator: "in", value: ["General Manager", "Owner"] }]);
  });

  it("still can't hold two company size ranges, and says so", () => {
    const twoRanges = [
      { field: "employees", operator: "range", value: { min: 1, max: 9 } },
      { field: "employees", operator: "range", value: { min: 100, max: 120 } },
    ];
    expect(parse(reply(brief({ preferences: twoRanges })))).toEqual({ ok: true, reply: { message: MESSAGE, proposal: null }, note: VALIDATE_TEXT.notEditable });
  });

  it("gives a proposal the form gives back exactly: toBrief(briefToFormState(proposal))", () => {
    const options = {
      city: fieldOptions(records, "city"),
      state: fieldOptions(records, "state"),
      industry: fieldOptions(records, "industry"),
      title: fieldOptions(records, "title"),
    };
    const proposals = [
      brief(),
      brief({ mustHaves: [{ field: "state", operator: "equals", value: "az" }, city(["tempe", "Phoenix"], "in")], priorityOrder: ["title"] }),
      brief({
        exclusions: [{ field: "title", operator: "in", value: ["General Manager", "operations manager"] }, city("Mesa")],
        assumptions: ["Welding supplies read as Fabrication."],
      }),
    ];
    for (const raw of proposals) {
      const proposal = parse(reply(raw)).reply.proposal;
      if (!proposal) throw new Error("expected a proposal");
      expect(toBrief(briefToFormState(proposal), options)).toEqual({ ok: true, brief: proposal });
    }
  });
});

describe("parseInterviewReply: a preference that takes in every value", () => {
  const ALL_INDUSTRIES = { field: "industry", operator: "in", value: ["Business Services", "Fabrication", "Logistics", "Retail", "Technology"] };
  const ALL_TITLES = { field: "title", operator: "in", value: ["General Manager", "Operations Manager", "owner"] };

  it("leaves out an industry preference on every industry in the file, with a note", () => {
    const result = parse(reply(brief({ preferences: [ALL_INDUSTRIES, BUSINESS_OWNER_BRIEF.preferences[1]] })));
    expect(result.reply.proposal?.preferences).toEqual([BUSINESS_OWNER_BRIEF.preferences[1]]);
    expect(result.note).toBe(VALIDATE_TEXT.everyValue(["industry"]));
    expect(result.note).toBe(
      "I left out the industry preference because it took in every industry in this file, so it wouldn't help sort the list.",
    );
  });

  it("names every part it left out, and keeps the message", () => {
    const result = parse(reply(brief({ preferences: [ALL_INDUSTRIES, ALL_TITLES] })));
    expect(result.reply).toEqual({ message: MESSAGE, proposal: { ...BUSINESS_OWNER_BRIEF, preferences: [] } });
    expect(result.note).toBe(
      "I left out the industry and title preferences because they took in every industry and title in this file, so they wouldn't help sort the list.",
    );
  });

  it("leaves out a size range that takes in every size in the file (8 to 120 in the sample)", () => {
    const everySize = { field: "employees", operator: "range", value: { min: 1, max: 500 } };
    const result = parse(reply(brief({ preferences: [...BUSINESS_OWNER_BRIEF.preferences.slice(0, 2), everySize] })));
    expect(result.reply.proposal?.preferences).toEqual(BUSINESS_OWNER_BRIEF.preferences.slice(0, 2));
    expect(result.note).toBe(VALIDATE_TEXT.everyValue(["company size"]));
    // 10 to 99 leaves out the sample's 8 and 120, so it stays.
    expect(parse(reply(brief())).note).toBeNull();
  });

  it("keeps a preference on most values, and never touches a must-have on every value", () => {
    const most = { field: "title", operator: "in", value: ["General Manager", "Owner"] };
    expect(parse(reply(brief({ preferences: [most] }))).reply.proposal?.preferences).toEqual([most]);
    // AZ is the sample's only state: a must-have on it is the walkthrough brief itself.
    expect(parse(reply(brief())).reply.proposal?.mustHaves).toEqual(BUSINESS_OWNER_BRIEF.mustHaves);
  });

  it("keeps a preference when the file's list was cut at 100, or has a single value", () => {
    const cut: FileSummary = { ...summary, truncated: { ...summary.truncated, industries: true } };
    const fromCut = parseInterviewReply(reply(brief({ preferences: [ALL_INDUSTRIES] })), cut);
    expect(fromCut.ok && fromCut.reply.proposal?.preferences).toEqual([{ ...ALL_INDUSTRIES }]);
    const single: FileSummary = { ...summary, titles: [{ value: "Owner", count: 3 }] };
    const fromSingle = parseInterviewReply(reply(brief()), single);
    expect(fromSingle.ok && fromSingle.reply.proposal).toEqual(BUSINESS_OWNER_BRIEF);
  });
});

describe("parseInterviewReply: list size outside 1 to 100 (QA 2026-12-02)", () => {
  it("sets a list size over 100 to 100 and says so, instead of dropping the proposal", () => {
    const result = parse(reply(brief({ listSize: 250 })));
    expect(result.reply.proposal).toEqual({ ...BUSINESS_OWNER_BRIEF, listSize: 100 });
    expect(result.note).toBe("The list can show at most 100 businesses, so I set it to 100.");
  });

  it("sets a list size under 1 to 1 and says so", () => {
    const result = parse(reply(brief({ listSize: 0 })));
    expect(result.reply.proposal).toEqual({ ...BUSINESS_OWNER_BRIEF, listSize: 1 });
    expect(result.note).toBe(VALIDATE_TEXT.listSizeTooSmall);
  });

  it("puts the list size note before any other note", () => {
    const allIndustries = { field: "industry", operator: "in", value: ["Business Services", "Fabrication", "Logistics", "Retail", "Technology"] };
    const result = parse(reply(brief({ listSize: 500, preferences: [allIndustries] })));
    expect(result.note).toBe(`${VALIDATE_TEXT.listSizeTooBig} ${VALIDATE_TEXT.everyValue(["industry"])}`);
  });

  it("keeps the 'don't fit together' note when the proposal is dropped for another reason", () => {
    const backwards = { field: "employees", operator: "range", value: { min: 99, max: 10 } };
    expect(parse(reply(brief({ listSize: 500, preferences: [backwards] }))).note).toBe(VALIDATE_TEXT.doesNotFit);
  });
});

describe("parseInterviewReply: a must-have on every value (QA 2026-12-02)", () => {
  it("leaves out a city must-have on every city in the file, with a note: it's the same as no location", () => {
    const allCities = city(["Glendale", "Mesa", "Phoenix", "Scottsdale", "Tempe"], "in");
    const result = parse(reply(brief({ mustHaves: [allCities, { field: "state", operator: "equals", value: "AZ" }] })));
    expect(result.reply.proposal?.mustHaves).toEqual([{ field: "state", operator: "equals", value: "AZ" }]);
    expect(result.note).toBe("I left out the city must-have because it took in every city in this file, so it wouldn't narrow the list.");
  });

  it("keeps AZ, the sample's only state, and a must-have on most cities", () => {
    expect(parse(reply(brief())).reply.proposal).toEqual(BUSINESS_OWNER_BRIEF);
    const four = city(["Glendale", "Mesa", "Phoenix", "Tempe"], "in");
    expect(parse(reply(brief({ mustHaves: [four] }))).reply.proposal?.mustHaves).toEqual([four]);
  });
});

describe("parseInterviewReply: parts that don't fit together", () => {
  const dropped = { ok: true, reply: { message: MESSAGE, proposal: null }, note: VALIDATE_TEXT.doesNotFit };

  it.each([
    ["an employees range of 99 to 10", { preferences: [{ field: "employees", operator: "range", value: { min: 99, max: 10 } }] }],
    ["Phoenix required and left out", { exclusions: [city("Phoenix")] }],
    ["Phoenix required and phoenix left out", { exclusions: [city("phoenix")] }],
    ["an empty city", { mustHaves: [city("  ")] }],
  ])("drops the proposal for %s and keeps the message", (_, changes) => {
    expect(parse(reply(brief(changes)))).toEqual(dropped);
  });

  it("re-checks the brief after the spelling fix", () => {
    // Fixed to "Fabrication" twice: preferred and left out, which the form can't hold either.
    const proposal = brief({ exclusions: [{ field: "industry", operator: "equals", value: "fabrication" }] });
    expect(parse(reply(proposal))).toEqual(dropped);
  });
});

describe("parseInterviewReply: nothing invalid gets through", () => {
  const cases = [
    brief(),
    brief({ mustHaves: [city("phoenix")] }),
    brief({ mustHaves: [city("Flagstaff")] }),
    brief({ listSize: 500 }),
    brief({ preferences: [city("Phoenix")] }),
    brief({ exclusions: [city("Phoenix")] }),
    brief({ intent: "everything" }),
    { ...brief(), extra: true },
  ];

  it.each(cases.map((proposal, i) => [i, proposal]))("case %i: the proposal is null or a valid brief from the file", (_, proposal) => {
    const result = parseInterviewReply(reply(proposal), summary);
    if (!result.ok || result.reply.proposal === null) return;
    const out = result.reply.proposal;
    expect(searchBriefSchema.safeParse(out).success).toBe(true);
    const inFile = new Set([...summary.cities, ...summary.states, ...summary.industries, ...summary.titles].map((v) => v.value));
    for (const criterion of [...out.mustHaves, ...out.preferences, ...out.exclusions]) {
      if (criterion.operator === "range") continue;
      for (const value of [criterion.value].flat()) expect(inFile.has(value)).toBe(true);
    }
  });
});
