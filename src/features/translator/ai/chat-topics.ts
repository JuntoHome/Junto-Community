/**
 * Capability: the chat's topic progress and the suggested answers under the AI's question.
 * Input: the chat items, the brief so far and the file summary, all already in the browser.
 * Output: the four steps every chat covers (goal, location, industry, contact role) with a status
 * each, and the options to offer for the topic being asked: one of those four, or company size or
 * list size, which are optional (or, when the AI asks "only those, or those first?" about an
 * industry or a role, the two answers to that).
 * Both only help the user type an answer. They never change the brief, the request or the ranking,
 * and no AI call is made: the topic is read from the words of the AI's last question, and every
 * option is a value (with its count) from the file summary, or a goal or list size the app allows.
 * Privacy: nothing here is sent, stored or logged. An option only fills the message box; the user sends it.
 * This module is pure (no React, no I/O).
 */
import { GOAL_NAMES } from "../criteria/describe";
import { type BriefField, LIST_SIZE_DEFAULT, LIST_SIZE_MAX, type SearchBrief } from "../criteria/schema";
import type { NormalizedRecord } from "../normalize/types";
import { matchCriterion, prepareCriterion } from "../ranking/match";
import type { ChatItem } from "./chat-session";
import type { FileSummary, SummaryValue } from "./summary";

/** What the interview can ask about. */
export const CHAT_TOPICS = ["goal", "location", "industry", "title", "employees", "listSize"] as const;
export type ChatTopic = (typeof CHAT_TOPICS)[number];

/**
 * The steps every chat covers, in order: the progress bar. Company size and list size are asked
 * only when the patron brings them up (prompt 2.1), so they are not steps: a finished chat would
 * otherwise show "4 of 6 covered" and look unfinished.
 */
export const CORE_TOPICS = ["goal", "location", "industry", "title"] as const satisfies readonly ChatTopic[];
type CoreTopic = (typeof CORE_TOPICS)[number];
const isCore = (topic: ChatTopic): topic is CoreTopic => (CORE_TOPICS as readonly ChatTopic[]).includes(topic);

// Plain language, no em-dashes.
export const TOPIC_TEXT = {
  names: {
    goal: "Goal",
    location: "Location",
    industry: "Industry",
    title: "Contact role",
    employees: "Company size",
    listSize: "List size",
  } satisfies Record<ChatTopic, string>,
  progress: "Progress",
  done: "(done)",
  step: (number: number) => `Step ${number} of ${CORE_TOPICS.length}`,
  covered: (count: number) => `${count} of ${CORE_TOPICS.length} covered`,
  optional: "Optional",
  ready: "Ready to confirm",
  suggestions: "Suggested answers",
  noPreference: "No preference",
  anywhereIn: (state: string) => `Anywhere in ${state}`,
  size: (min: number, max: number) => `${min.toLocaleString("en-US")} to ${max.toLocaleString("en-US")} employees`,
  listSize: (size: number) => `${size} businesses`,
  listSizeDefault: (size: number) => `${size} businesses (default)`,
  showAll: { location: "Show all cities", industry: "Show all industries", title: "Show all titles" },
  showFewer: "Show fewer",
  /** The answers to "only those, or those first?": a must-have, or a preference. */
  scope: { only: "Only those", first: "Show those first, keep the rest" },
} as const;

/** Most values shown before "Show all". */
export const SUGGESTED_VALUES = 4;

// ---------------------------------------------------------------------------------------------
// Which topic a question is about
// ---------------------------------------------------------------------------------------------

/** Questions about no single topic: confirming, leaving values out, or weighing two topics. */
const NO_TOPIC =
  /\b(confirm|leave out|exclude|anything else|matters? (more|most)|more important|(looks?|sounds?) (right|good|ok)|is (this|that) (right|correct|ok))\b/i;

/** The words that point to each topic, the most specific first. */
const TOPIC_WORDS: readonly (readonly [ChatTopic, RegExp])[] = [
  ["listSize", /\b(list size|how (many|long)\b.*\b(business|businesses|results|rows|records|contacts|companies|names|list))\b/i],
  ["employees", /\b(company size|how (big|large|small)|employees|staff|size)\b/i],
  ["title", /\b(titles?|roles?|who (do|would|should)|decision makers?)\b/i],
  ["industry", /\b(industry|industries|sectors?|(type|types|kind|kinds) of (business|businesses|company|companies))\b/i],
  ["location", /\b(where|somewhere|anywhere|city|cities|locations?|states?|areas?|regions?)\b/i],
  ["goal", /\b(useful|goals?|customers?|partners?|prospects?|employers?|jobs?|looking for)\b/i],
];

/** The questions in `message`: each run of text that ends with a question mark. */
const questions = (message: string) => message.match(/[^.!?\n]*\?/g) ?? [];

/**
 * Whether the AI's message asks anything, wherever the question is. The search is ready only when
 * it asks nothing: the AI sometimes adds a fact after its question ("Which cities should I keep:
 * Phoenix, Mesa or Tempe? Phoenix has about 100."), and an end-of-message check then took a
 * question for the ready message (QA run, 2026-12-02).
 */
export const asksQuestion = (message: string): boolean => questions(message).length > 0;

/** How many of `values` the question names, each as written or with a plural "s" ("owners" names "Owner"). */
const mentionCount = (question: string, values: readonly SummaryValue[]) => {
  const text = ` ${question.toLowerCase().replace(/[^\p{L}\p{N}&/-]+/gu, " ")} `;
  return values.filter(({ value }) => {
    const name = value.toLowerCase();
    return text.includes(` ${name} `) || text.includes(` ${name}s `);
  }).length;
};

/**
 * A question that offers both goals ("customers or partners, or an employer?") is about the goal,
 * even when it also says "kind of businesses" or "looking for work".
 */
const BOTH_GOALS = [
  /\b(customers?|partners?|prospects?|clients?)\b.*\b(employers?|jobs?|work|career)\b/i,
  /\b(employers?|jobs?|work|career)\b.*\b(customers?|partners?|prospects?|clients?)\b/i,
];

/**
 * The topic of one question: by its words, else by the values of the file it names. A question
 * that names values from more than one list is about the list it names the most: "Owners only,
 * or also Operations Managers and General Managers in those Phoenix businesses?" names three
 * titles and one city, so it is about the title. A tie goes to the city, then the industry.
 */
function questionTopic(question: string, summary: FileSummary): ChatTopic | null {
  if (NO_TOPIC.test(question)) return null;
  if (BOTH_GOALS.some((pattern) => pattern.test(question))) return "goal";
  const byWord = TOPIC_WORDS.find(([, words]) => words.test(question));
  if (byWord) return byWord[0];
  return namedTopic(question, summary);
}

/** The list whose values `text` names the most (a tie goes to the city, then the industry), or null when it names none. */
function namedTopic(text: string, summary: FileSummary): ChatTopic | null {
  const named: [ChatTopic, number][] = [
    ["location", mentionCount(text, summary.cities)],
    ["industry", mentionCount(text, summary.industries)],
    ["title", mentionCount(text, summary.titles)],
  ];
  const [topic, count] = named.reduce((best, next) => (next[1] > best[1] ? next : best));
  return count > 0 ? topic : null;
}

/** A question that points back at values named before it: "Which of these should I keep?". */
const REFERS_BACK = /\b(these|those|them|which ones?|any of)\b/i;

/**
 * The topic the AI's message asks about: its last question's or, when the last one names no topic
 * (a follow-up such as "Or is there another one you have in mind?"), the one before it in the same
 * message, or, when the last question points back ("Which of these?"), the list the whole message
 * names the most. Null when there is no question, or when the last one with no topic is about
 * confirming, leaving out or weighing (`NO_TOPIC`).
 */
export function askedTopic(message: string, summary: FileSummary): ChatTopic | null {
  const asked = questions(message);
  for (const question of [...asked].reverse()) {
    if (NO_TOPIC.test(question)) return null;
    const topic = questionTopic(question, summary);
    if (topic) return topic;
  }
  // "Flagstaff isn't in this file: you can pick Glendale, Mesa or Phoenix. Which of these should I
  // keep?" The question names nothing, but points back at the values the message listed before it.
  const last = asked.at(-1);
  return last !== undefined && REFERS_BACK.test(last) ? namedTopic(message, summary) : null;
}

const ONLY = String.raw`\b(only|just|strictly|solely)\b`;
const FIRST = String.raw`\b(first|top|higher|lower|ahead|priority|the rest|others)\b`;

/**
 * "Only ... or ... first?" in either order: the AI asking whether a value should be a must-have
 * (only those) or a preference (those first, the rest after).
 */
const ONLY_OR_FIRST = [new RegExp(`${ONLY}[^?]*\\bor\\b[^?]*${FIRST}`, "i"), new RegExp(`${FIRST}[^?]*\\bor\\b[^?]*${ONLY}`, "i")];

/** Whether the AI's message ends by asking "only those, or those first?" (its last question). */
export function asksOnlyOrFirst(message: string): boolean {
  const last = questions(message).at(-1);
  return last !== undefined && ONLY_OR_FIRST.some((pattern) => pattern.test(last));
}

// ---------------------------------------------------------------------------------------------
// Progress
// ---------------------------------------------------------------------------------------------

const FIELD_TOPIC: Record<BriefField, ChatTopic> = {
  city: "location",
  state: "location",
  industry: "industry",
  title: "title",
  employees: "employees",
};

export type TopicStatus = "done" | "active" | "upcoming";
export type TopicProgress = {
  /** The four steps (`CORE_TOPICS`), each with its status. */
  topics: { id: CoreTopic; name: string; status: TopicStatus }[];
  /**
   * The topic the AI is asking about now (an optional one too) or, before there is a brief, the
   * first step not done. Null once nothing is left to ask.
   */
  active: ChatTopic | null;
  /** The topic the AI's newest message asks about, while it waits for an answer: the one to suggest answers for. */
  asked: ChatTopic | null;
  /**
   * The AI's newest message asks "only those, or those first?" about an industry or a role and
   * waits for an answer: offer `scopeSuggestions()`. Never for a location: a city can only be a
   * must-have, so "those first, keep the rest" isn't something the app can do there.
   */
  askedOnlyOrFirst: boolean;
  /** The search is ready to confirm (the caller says so): the bar shows it as finished. */
  ready: boolean;
  /** "Step 2 of 4", "Optional" while the AI asks about an optional topic, "Ready to confirm", or "3 of 4 covered". */
  label: string;
};

/**
 * Where the chat is. A topic is done when the brief so far has it, or when the AI asked about it,
 * the user answered ("no preference" is an answer) and the AI moved on: it asked about something
 * else or, once there is a brief, nothing more. An answer the AI asks about again (an off-topic
 * reply, a prompt injection) doesn't count; an answer still waiting for its reply does. The active
 * one is what the AI's newest message asks about; before there is a brief, the first step not
 * done. `ready` is the caller's: the search is ready to confirm.
 */
export function topicProgress(
  items: readonly ChatItem[],
  brief: SearchBrief | null,
  summary: FileSummary,
  ready = false,
): TopicProgress {
  const done = new Set<ChatTopic>();
  if (brief) {
    done.add("goal").add("listSize");
    for (const { field } of [...brief.mustHaves, ...brief.preferences, ...brief.exclusions]) done.add(FIELD_TOPIC[field]);
  }
  let asked: ChatTopic | null = null;
  let answered: ChatTopic | null = null;
  let askedOnlyOrFirst = false;
  for (const item of items) {
    if (item.role === "assistant") {
      const next = askedTopic(item.content, summary);
      if (answered !== null && (next !== null ? next !== answered : brief !== null)) done.add(answered);
      answered = null;
      asked = next;
      askedOnlyOrFirst = asked !== "location" && asksOnlyOrFirst(item.content);
    }
    if (item.role === "user") {
      if (asked) answered = asked;
      asked = null;
      askedOnlyOrFirst = false;
    }
  }
  // Answered, and the reply isn't in yet.
  if (answered !== null) done.add(answered);
  const active = asked ?? (brief ? null : (CORE_TOPICS.find((topic) => !done.has(topic)) ?? null));
  const label = ready
    ? TOPIC_TEXT.ready
    : active === null
      ? TOPIC_TEXT.covered(CORE_TOPICS.filter((topic) => done.has(topic)).length)
      : isCore(active)
        ? TOPIC_TEXT.step(CORE_TOPICS.indexOf(active) + 1)
        : TOPIC_TEXT.optional;
  return {
    topics: CORE_TOPICS.map((id) => ({
      id,
      name: TOPIC_TEXT.names[id],
      status: id === active ? "active" : done.has(id) ? "done" : "upcoming",
    })),
    active,
    asked,
    askedOnlyOrFirst,
    ready,
    label,
  };
}

// ---------------------------------------------------------------------------------------------
// Suggested answers
// ---------------------------------------------------------------------------------------------

/**
 * One option: `text` goes in the message box, `label` is on the button ("Phoenix · 244").
 * An `only` option stands alone: choosing it replaces the topic's other options, and the other
 * way round. `soft` options ("No preference") are drawn lighter.
 */
export type SuggestedOption = { text: string; label: string; only: boolean; soft: boolean };

export type Suggestions = {
  options: SuggestedOption[];
  /** The values past the first few, behind "Show all". Empty when there are none. */
  more: SuggestedOption[];
  /** The "Show all" button's text, when `more` has any. */
  showAll: string | null;
};

const single = (text: string, label: string = text, soft = false): SuggestedOption => ({ text, label, only: true, soft });
const valueOption = ({ value, count }: SummaryValue): SuggestedOption => ({
  text: value,
  label: `${value} · ${count.toLocaleString("en-US")}`,
  only: false,
  soft: false,
});

/** A field's values, the most common first, then the option for any of them. */
function valueSuggestions(values: readonly SummaryValue[], showAll: string, any: string): Suggestions {
  const options = values.map(valueOption);
  const more = options.slice(SUGGESTED_VALUES);
  return {
    options: [...options.slice(0, SUGGESTED_VALUES), single(any, any, true)],
    more,
    showAll: more.length > 0 ? showAll : null,
  };
}

/** The employee ranges offered, with both ends: the last one runs to the file's largest size. */
const SIZE_STARTS = [1, 10, 100] as const;

/**
 * The employee ranges the app offers, with both ends: 1 to 9, 10 to 99, then 100 to `largest`
 * (the file summary's largest size), the last left out when `largest` is under 100. The buttons
 * offer them (`sizeRanges()`) and the AI's instructions name the same ones, so the two agree.
 */
export function sizeBounds(largest: number | null): { min: number; max: number }[] {
  if (largest === null) return [];
  return SIZE_STARTS.flatMap((min, i) => {
    const max = i + 1 < SIZE_STARTS.length ? SIZE_STARTS[i + 1] - 1 : largest;
    return max < min ? [] : [{ min, max }];
  });
}

/** An employee range and how many records match it. */
export type SizeRange = { min: number; max: number; count: number };

/**
 * The employee ranges to offer for `records` (`sizeBounds()`), each with how many match it by the
 * ranking's own `matchCriterion()`. Ranges nothing matches are left out.
 */
export function sizeRanges(records: readonly { normalized: NormalizedRecord }[], largest: number | null): SizeRange[] {
  return sizeBounds(largest).flatMap(({ min, max }): SizeRange[] => {
    const criterion = prepareCriterion({ field: "employees", operator: "range", value: { min, max } });
    const count = records.filter(({ normalized }) => matchCriterion(normalized, criterion) === "match").length;
    return count > 0 ? [{ min, max, count }] : [];
  });
}

const sizeOption = ({ min, max, count }: SizeRange): SuggestedOption =>
  single(TOPIC_TEXT.size(min, max), `${TOPIC_TEXT.size(min, max)} · ${count.toLocaleString("en-US")}`);

/** The options to offer for `topic`. All from the file summary, `sizes` (`sizeRanges()`) or the app's own choices. */
export function suggestionsFor(topic: ChatTopic, summary: FileSummary, sizes: readonly SizeRange[] = []): Suggestions {
  const { noPreference, showAll } = TOPIC_TEXT;
  switch (topic) {
    case "goal":
      return { options: Object.values(GOAL_NAMES).map((name) => single(name)), more: [], showAll: null };
    case "location":
      return valueSuggestions(
        summary.cities,
        showAll.location,
        summary.states.length === 1 ? TOPIC_TEXT.anywhereIn(summary.states[0].value) : noPreference,
      );
    case "industry":
      return valueSuggestions(summary.industries, showAll.industry, noPreference);
    case "title":
      return valueSuggestions(summary.titles, showAll.title, noPreference);
    case "employees":
      return { options: [...sizes.map(sizeOption), single(noPreference, noPreference, true)], more: [], showAll: null };
    case "listSize":
      return {
        options: [
          single(TOPIC_TEXT.listSize(LIST_SIZE_DEFAULT), TOPIC_TEXT.listSizeDefault(LIST_SIZE_DEFAULT)),
          single(TOPIC_TEXT.listSize(LIST_SIZE_MAX)),
        ],
        more: [],
        showAll: null,
      };
  }
}

/** The two answers to "only those, or those first?". Each stands alone: choosing one replaces the other. */
export function scopeSuggestions(): Suggestions {
  return { options: [single(TOPIC_TEXT.scope.only), single(TOPIC_TEXT.scope.first)], more: [], showAll: null };
}

/**
 * The options to show under the AI's newest message, or null for none: the two scope answers when
 * it asks "only those, or those first?", else the asked topic's options (`suggestionsFor()`).
 */
export function chatSuggestions(progress: TopicProgress, summary: FileSummary, sizes: readonly SizeRange[] = []): Suggestions | null {
  if (progress.askedOnlyOrFirst) return scopeSuggestions();
  return progress.asked ? suggestionsFor(progress.asked, summary, sizes) : null;
}

/** Whether the message box holds `text` as one of its comma-separated answers. */
export const isPicked = (draft: string, text: string) => `, ${draft.trim()}, `.includes(`, ${text}, `);

const without = (draft: string, text: string) =>
  `, ${draft.trim()}, `.replace(`, ${text}, `, () => ", ").replace(/^, |, $/g, "");

/**
 * The message box after choosing `option` (one of `options`): added after what is there, or taken
 * out when it was already in. Nothing is sent: the user can add options or words, then sends.
 */
export function pickOption(draft: string, option: SuggestedOption, options: readonly SuggestedOption[]): string {
  if (isPicked(draft, option.text)) return without(draft, option.text);
  let next = draft.trim();
  for (const other of options) {
    if ((option.only || other.only) && isPicked(next, other.text)) next = without(next, other.text);
  }
  return next === "" ? option.text : `${next}, ${option.text}`;
}
