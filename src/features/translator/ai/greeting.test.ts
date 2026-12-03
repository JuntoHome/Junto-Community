import { readFileSync } from "node:fs";
import { beforeAll, describe, expect, it } from "vitest";
import { importWorkbook } from "../__fixtures__/import-pipeline";
import { SAMPLE_PATH } from "../__fixtures__/records";
import { askedTopic } from "./chat-topics";
import { buildGreeting, GREETING, GREETING_TEXT, timeOfDayGreeting } from "./greeting";
import { buildFileSummary, type FileSummary } from "./summary";

/** U+2014, built from its code so this file holds no em-dash itself. */
const EM_DASH = String.fromCharCode(0x2014);

const value = (text: string, count: number) => ({ value: text, count });

const SMALL: FileSummary = {
  layout: "synthetic",
  uniqueRecords: 1,
  cities: [value("Phoenix", 1)],
  states: [value("AZ", 1)],
  industries: [value("Fabrication", 1)],
  titles: [value("Owner", 1)],
  employees: { min: 10, max: 10, withValue: 1, blank: 0 },
  truncated: { cities: false, states: false, industries: false, titles: false },
};

describe("timeOfDayGreeting", () => {
  it.each([
    [0, "Hello"],
    [4, "Hello"],
    [5, "Good morning"],
    [11, "Good morning"],
    [12, "Good afternoon"],
    [17, "Good afternoon"],
    [18, "Good evening"],
    [23, "Good evening"],
    [24, "Hello"],
    [-1, "Hello"],
    [9.5, "Hello"],
    [Number.NaN, "Hello"],
  ])("hour %s: %s", (hour, expected) => {
    expect(timeOfDayGreeting(hour)).toBe(expected);
  });
});

describe("buildGreeting", () => {
  let summary: FileSummary;
  beforeAll(async () => {
    const bytes = readFileSync(SAMPLE_PATH);
    const { workbook, grouping } = await importWorkbook(
      bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer,
    );
    summary = buildFileSummary(grouping.records, workbook.layout.id);
  });

  it("greets for the time of day, says who it is, looks at the synthetic sample, then asks the goal", () => {
    expect(buildGreeting(summary, 14)).toBe(
      "Good afternoon! I'm the JCA search assistant, here to help you find the right businesses in your file. " +
        "I've had a quick look: 499 businesses, with the most in Glendale, Mesa and Phoenix, across industries like " +
        "Business Services, Fabrication and Logistics.\n\n" +
        "What would make this list useful to you? For example, are you looking for customers or partners for your business, or for an employer to work for?",
    );
  });

  it("names only the summary's most common values, in its order", () => {
    const text = buildGreeting(summary, 9);
    for (const { value: name } of [...summary.cities.slice(0, 3), ...summary.industries.slice(0, 3)]) expect(text).toContain(name);
    for (const { value: name } of [...summary.cities.slice(3), ...summary.industries.slice(3)]) expect(text).not.toContain(name);
  });

  it("opens with the spec's question, then the goals as an example", () => {
    expect(GREETING_TEXT.question.startsWith("What would make this list useful to you?")).toBe(true);
  });

  it("asks a question the goal options answer", () => {
    expect(askedTopic(buildGreeting(summary, 9), summary)).toBe("goal");
    expect(askedTopic(GREETING, summary)).toBe("goal");
  });

  it("words small files naturally", () => {
    expect(buildGreeting(SMALL, 20)).toContain("I've had a quick look: 1 business, all in Phoenix, covering Fabrication.");
    const two: FileSummary = {
      ...SMALL,
      uniqueRecords: 1200,
      cities: [value("Phoenix", 700), value("Tempe", 500)],
      industries: [value("Fabrication", 700), value("Logistics", 400), value("Retail", 100)],
    };
    expect(buildGreeting(two, 8)).toContain("I've had a quick look: 1,200 businesses, in Phoenix and Tempe, covering Fabrication, Logistics and Retail.");
    const noLists: FileSummary = { ...SMALL, uniqueRecords: 3, cities: [], industries: [] };
    expect(buildGreeting(noLists, 8)).toContain("I've had a quick look: 3 businesses.");
  });

  it("leaves the look out for an empty file", () => {
    const empty: FileSummary = { ...SMALL, uniqueRecords: 0, cities: [], states: [], industries: [], titles: [] };
    expect(buildGreeting(empty, 8)).toBe(`${GREETING_TEXT.morning}! ${GREETING_TEXT.intro}\n\n${GREETING_TEXT.question}`);
  });

  it("gives the same text for the same input, with no em-dash", () => {
    expect(buildGreeting(summary, 14)).toBe(buildGreeting(summary, 14));
    for (const text of [buildGreeting(summary, 14), buildGreeting(SMALL, 3), GREETING]) expect(text).not.toContain(EM_DASH);
  });
});
