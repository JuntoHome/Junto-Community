/**
 * Capability: the chat's opening message on the Criteria step, written by the app, not the AI.
 * Input: the file summary and the hour on the user's clock (0 to 23).
 * Output: one message in two short paragraphs: a greeting for the time of day, who the assistant
 * is, a quick look at the file (its size and most common cities and industries), then the first
 * question: the spec's "What would make this list useful to you?", with the two goals as an
 * example, so the goal options show under it (`chat-topics.ts`) and a patron can also just say
 * what they need ("I sell welding supplies and want customers in Phoenix").
 *
 * It is shown at once with no network call, and sent as the first assistant turn so the AI knows
 * it was said. The AI's instructions tell it not to greet again.
 *
 * Privacy: reads only the FileSummary, whose values are already cleaned and which the AI is sent
 * anyway. The hour is used here only, never sent.
 * This module is pure (no React, no I/O).
 */
import type { FileSummary, SummaryValue } from "./summary";

/** How many cities and industries the look at the file names. */
export const GREETING_VALUES = 3;

// Plain language, no em-dashes.
export const GREETING_TEXT = {
  hello: "Hello",
  morning: "Good morning",
  afternoon: "Good afternoon",
  evening: "Good evening",
  intro: "I'm the JCA search assistant, here to help you find the right businesses in your file.",
  /**
   * The first question: the spec's opening, then the goal as an example. The example's words
   * ("customers", "employer") bring up the goal options.
   */
  question:
    "What would make this list useful to you? For example, are you looking for customers or partners for your business, or for an employer to work for?",
} as const;

/**
 * The opening when there is no file summary to look at (tests, or a caller that has none):
 * the same message without the time of day or the look at the file.
 */
export const GREETING = `${GREETING_TEXT.hello}! ${GREETING_TEXT.intro}\n\n${GREETING_TEXT.question}`;

/** "Good morning" before noon, "Good afternoon" before 6 pm, "Good evening" until midnight, "Hello" in the small hours. */
export function timeOfDayGreeting(hour: number): string {
  if (!Number.isInteger(hour) || hour < 5 || hour > 23) return GREETING_TEXT.hello;
  if (hour < 12) return GREETING_TEXT.morning;
  return hour < 18 ? GREETING_TEXT.afternoon : GREETING_TEXT.evening;
}

/** "A", "A and B", "A, B and C". */
const andList = (items: readonly string[]) =>
  items.length < 2 ? items.join("") : `${items.slice(0, -1).join(", ")} and ${items[items.length - 1]}`;

const names = (values: readonly SummaryValue[]) => values.slice(0, GREETING_VALUES).map(({ value }) => value);

/** ", all in Phoenix", ", in Phoenix and Tempe", ", with the most in Phoenix, Tempe and Mesa", or nothing. */
function citiesPart(cities: readonly SummaryValue[]): string {
  if (cities.length === 0) return "";
  if (cities.length === 1) return `, all in ${cities[0].value}`;
  if (cities.length <= GREETING_VALUES) return `, in ${andList(names(cities))}`;
  return `, with the most in ${andList(names(cities))}`;
}

/** ", covering Fabrication and Logistics", ", across industries like A, B and C", or nothing. */
function industriesPart(industries: readonly SummaryValue[]): string {
  if (industries.length === 0) return "";
  if (industries.length <= GREETING_VALUES) return `, covering ${andList(names(industries))}`;
  return `, across industries like ${andList(names(industries))}`;
}

/**
 * The look at the file: "I've had a quick look: 499 businesses, with the most in Phoenix, Tempe
 * and Mesa, across industries like Fabrication, Logistics and Retail." Empty for an empty file.
 */
function fileLook(summary: FileSummary): string {
  const count = summary.uniqueRecords;
  if (count === 0) return "";
  const businesses = `${count.toLocaleString("en-US")} ${count === 1 ? "business" : "businesses"}`;
  return ` I've had a quick look: ${businesses}${citiesPart(summary.cities)}${industriesPart(summary.industries)}.`;
}

/** The Criteria step's opening message for `summary` at `hour` (0 to 23, the user's clock). Same input, same text. */
export function buildGreeting(summary: FileSummary, hour: number): string {
  return `${timeOfDayGreeting(hour)}! ${GREETING_TEXT.intro}${fileLook(summary)}\n\n${GREETING_TEXT.question}`;
}
