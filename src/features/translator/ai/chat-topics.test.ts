import { describe, expect, it } from "vitest";
import { SYNTHETIC_HEADERS, syntheticRow } from "../__fixtures__/records";
import { GOAL_NAMES } from "../criteria/describe";
import { searchBriefSchema } from "../criteria/schema";
import { mapRow, type SourceCell } from "../import/map-row";
import { SYNTHETIC_MAPPING } from "../import/mappings/synthetic";
import { normalizeRecord } from "../normalize/normalize";
import { GREETING, type ChatItem } from "./chat-session";
import { askedTopic, CHAT_TOPICS, isPicked, pickOption, sizeRanges, suggestionsFor, topicProgress } from "./chat-topics";
import type { FileSummary } from "./summary";

const value = (text: string, count: number) => ({ value: text, count });

const summary: FileSummary = {
  layout: "synthetic",
  uniqueRecords: 499,
  cities: [value("Phoenix", 100), value("Tempe", 99), value("Mesa", 98), value("Chandler", 97), value("Glendale", 96)],
  states: [value("AZ", 499)],
  industries: [value("Fabrication", 120), value("Logistics", 110)],
  titles: [value("Owner", 90)],
  employees: { min: 5, max: 400, withValue: 499, blank: 0 },
  truncated: { cities: false, states: false, industries: false, titles: false },
};

const chat = (...turns: [ChatItem["role"], string][]): ChatItem[] =>
  turns.map(([role, content], index) => ({ id: `item-${index}`, role, content }));

describe("askedTopic", () => {
  it.each([
    [GREETING, "goal"],
    ["Got it, you're looking for customers. Where should they be?", "location"],
    ["Phoenix only, or also Tempe and Mesa?", "location"],
    ["Which industries usually need a website from you? Here are the biggest in your file:", "industry"],
    ["What kind of businesses are you looking for?", "industry"],
    ["Fabrication only, or Logistics too?", "industry"],
    ["Is there a job title you would like to reach?", "title"],
    ["What company size do you prefer?", "employees"],
    ["How many businesses do you want on the list?", "listSize"],
    ["Here is your brief. Does this look right?", null],
    ["Anything to leave out, such as an industry?", null],
    ["Which matters more, the industry or the title?", null],
    ["Thanks. I set Phoenix as a must-have.", null],
  ])("%s", (message, topic) => {
    expect(askedTopic(message, summary)).toBe(topic);
  });
});

describe("topicProgress", () => {
  const statuses = (items: ChatItem[]) => topicProgress(items, null, summary).topics.map((topic) => topic.status);

  it("starts on the goal", () => {
    const progress = topicProgress(chat(["assistant", GREETING]), null, summary);
    expect(progress.active).toBe("goal");
    expect(progress.asked).toBe("goal");
    expect(progress.label).toBe("Step 1 of 6");
    expect(progress.topics.map((topic) => topic.id)).toEqual([...CHAT_TOPICS]);
  });

  it("marks a topic done once it was asked and answered, and the asked one active", () => {
    const items = chat(
      ["assistant", GREETING],
      ["user", "Customers"],
      ["assistant", "Where should they be?"],
      ["user", "No preference"],
      ["assistant", "Which industry?"],
    );
    expect(statuses(items)).toEqual(["done", "done", "active", "upcoming", "upcoming", "upcoming"]);
  });

  it("suggests nothing while waiting for a reply", () => {
    const progress = topicProgress(chat(["assistant", GREETING], ["user", "Customers"]), null, summary);
    expect(progress.asked).toBeNull();
    expect(progress.active).toBe("location");
  });

  it("ignores notes", () => {
    const items = chat(["assistant", "Which industry?"], ["note", "Where should they be?"]);
    expect(topicProgress(items, null, summary).asked).toBe("industry");
  });

  it("reads the brief: goal and list size are always set, and nothing is active when nothing is asked", () => {
    const brief = searchBriefSchema.parse({
      intent: "business_owner",
      mustHaves: [{ field: "state", operator: "equals", value: "AZ" }],
      preferences: [{ field: "title", operator: "equals", value: "Owner" }],
    });
    const progress = topicProgress(chat(["assistant", "Please confirm."]), brief, summary);
    expect(progress.topics.map((topic) => topic.status)).toEqual(["done", "done", "upcoming", "done", "upcoming", "done"]);
    expect(progress.active).toBeNull();
    expect(progress.label).toBe("4 of 6 covered");
  });
});

describe("suggestionsFor", () => {
  it("offers the most common values with their counts, and the rest behind Show all", () => {
    const { options, more, showAll } = suggestionsFor("location", summary);
    expect(options.map((option) => option.label)).toEqual([
      "Phoenix · 100",
      "Tempe · 99",
      "Mesa · 98",
      "Chandler · 97",
      "Anywhere in AZ",
    ]);
    expect(more.map((option) => option.text)).toEqual(["Glendale"]);
    expect(showAll).toBe("Show all cities");
  });

  it("has no Show all when every value is shown", () => {
    expect(suggestionsFor("industry", summary)).toMatchObject({ more: [], showAll: null });
  });

  it("offers the app's goals", () => {
    expect(suggestionsFor("goal", summary).options.map((option) => option.text)).toEqual(Object.values(GOAL_NAMES));
  });

  it("only ever offers values from the summary", () => {
    const { options, more } = suggestionsFor("title", { ...summary, titles: [] });
    expect([...options, ...more].map((option) => option.text)).toEqual(["No preference"]);
  });
});

describe("sizeRanges", () => {
  const sized = (count: number | null) => ({
    normalized: normalizeRecord(
      mapRow(SYNTHETIC_MAPPING, [...SYNTHETIC_HEADERS], syntheticRow(1, { Employees: count }) as SourceCell[], 1),
    ),
  });
  const records = [sized(5), sized(10), sized(99), sized(250), sized(null)];

  it("counts each range as the ranking does, with both ends, and leaves unknown sizes out", () => {
    expect(sizeRanges(records, 250)).toEqual([
      { min: 1, max: 9, count: 1 },
      { min: 10, max: 99, count: 2 },
      { min: 100, max: 250, count: 1 },
    ]);
  });

  it("leaves out ranges past the largest size, and has none when no size is known", () => {
    expect(sizeRanges([sized(5), sized(40)], 40).map(({ min }) => min)).toEqual([1, 10]);
    expect(sizeRanges([sized(null)], null)).toEqual([]);
  });

  it("is offered for the company size question, before No preference", () => {
    const { options } = suggestionsFor("employees", summary, sizeRanges(records, 250));
    expect(options.map((option) => option.text)).toEqual([
      "1 to 9 employees",
      "10 to 99 employees",
      "100 to 250 employees",
      "No preference",
    ]);
    expect(options[1].label).toBe("10 to 99 employees · 2");
  });
});

describe("pickOption", () => {
  const { options } = suggestionsFor("location", summary);
  const [phoenix, tempe] = options;
  const anywhere = options[options.length - 1];

  it("adds an option, then another, after what was typed", () => {
    expect(pickOption("", phoenix, options)).toBe("Phoenix");
    expect(pickOption("Phoenix", tempe, options)).toBe("Phoenix, Tempe");
    expect(pickOption("Ideally near the airport", tempe, options)).toBe("Ideally near the airport, Tempe");
  });

  it("takes a picked option out again and keeps the rest", () => {
    expect(pickOption("Phoenix, Tempe", phoenix, options)).toBe("Tempe");
    expect(pickOption("Phoenix, Tempe", tempe, options)).toBe("Phoenix");
    expect(pickOption("Phoenix", phoenix, options)).toBe("");
  });

  it("replaces the others for an option that stands alone, and the other way round", () => {
    expect(pickOption("Phoenix, Tempe", anywhere, options)).toBe("Anywhere in AZ");
    expect(pickOption("Anywhere in AZ", tempe, options)).toBe("Tempe");
  });

  it("matches whole answers only", () => {
    expect(isPicked("Phoenix only", "Phoenix")).toBe(false);
    expect(isPicked("Mesa, Phoenix", "Phoenix")).toBe(true);
  });
});
