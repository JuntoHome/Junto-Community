/**
 * Capability: the chat's topic progress and the suggested answers under the AI's question.
 * Input: the chat items, the brief so far and the file summary, all already in the browser.
 * Output: the six topics with a status each, and the options to offer for the topic being asked.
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

/** What the interview covers, in the order shown. */
export const CHAT_TOPICS = ["goal", "location", "industry", "title", "employees", "listSize"] as const;
export type ChatTopic = (typeof CHAT_TOPICS)[number];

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
  step: (number: number) => `Step ${number} of ${CHAT_TOPICS.length}`,
  covered: (count: number) => `${count} of ${CHAT_TOPICS.length} covered`,
  suggestions: "Suggested answers",
  noPreference: "No preference",
  anywhereIn: (state: string) => `Anywhere in ${state}`,
  size: (min: number, max: number) => `${min.toLocaleString("en-US")} to ${max.toLocaleString("en-US")} employees`,
  listSize: (size: number) => `${size} businesses`,
  listSizeDefault: (size: number) => `${size} businesses (default)`,
  showAll: { location: "Show all cities", industry: "Show all industries", title: "Show all titles" },
  showFewer: "Show fewer",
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
  ["location", /\b(where|city|cities|locations?|states?|areas?|regions?)\b/i],
  ["goal", /\b(useful|goals?|customers?|partners?|prospects?|employers?|jobs?|looking for)\b/i],
];

/** The questions in `message`: each run of text that ends with a question mark. */
const questions = (message: string) => message.match(/[^.!?\n]*\?/g) ?? [];

const mentions = (question: string, values: readonly SummaryValue[]) => {
  const text = ` ${question.toLowerCase().replace(/[^\p{L}\p{N}&/-]+/gu, " ")} `;
  return values.some(({ value }) => text.includes(` ${value.toLowerCase()} `));
};

/** The topic of one question: by its words, else by a value of the file it names. */
function questionTopic(question: string, summary: FileSummary): ChatTopic | null {
  if (NO_TOPIC.test(question)) return null;
  const byWord = TOPIC_WORDS.find(([, words]) => words.test(question));
  if (byWord) return byWord[0];
  if (mentions(question, summary.cities)) return "location";
  if (mentions(question, summary.industries)) return "industry";
  if (mentions(question, summary.titles)) return "title";
  return null;
}

/** The topic the AI's message asks about: its last question's, or null when there isn't one. */
export function askedTopic(message: string, summary: FileSummary): ChatTopic | null {
  const last = questions(message).at(-1);
  return last === undefined ? null : questionTopic(last, summary);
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
  topics: { id: ChatTopic; name: string; status: TopicStatus }[];
  /** The topic the AI is asking about now or, before there is a brief, the first one not done. Null once nothing is left to ask. */
  active: ChatTopic | null;
  /** The topic the AI's newest message asks about, while it waits for an answer: the one to suggest answers for. */
  asked: ChatTopic | null;
  /** "Step 3 of 6", or "5 of 6 covered" when no topic is active. */
  label: string;
};

/**
 * Where the chat is. A topic is done when the brief so far has it, or when the AI asked about it
 * and the user answered ("no preference" is an answer). The active one is what the AI's newest
 * message asks about; before there is a brief, the first topic not done.
 */
export function topicProgress(items: readonly ChatItem[], brief: SearchBrief | null, summary: FileSummary): TopicProgress {
  const done = new Set<ChatTopic>();
  if (brief) {
    done.add("goal").add("listSize");
    for (const { field } of [...brief.mustHaves, ...brief.preferences, ...brief.exclusions]) done.add(FIELD_TOPIC[field]);
  }
  let asked: ChatTopic | null = null;
  for (const item of items) {
    if (item.role === "assistant") asked = askedTopic(item.content, summary);
    if (item.role === "user" && asked) {
      done.add(asked);
      asked = null;
    }
  }
  const active = asked ?? (brief ? null : (CHAT_TOPICS.find((topic) => !done.has(topic)) ?? null));
  return {
    topics: CHAT_TOPICS.map((id) => ({
      id,
      name: TOPIC_TEXT.names[id],
      status: id === active ? "active" : done.has(id) ? "done" : "upcoming",
    })),
    active,
    asked,
    label: active ? TOPIC_TEXT.step(CHAT_TOPICS.indexOf(active) + 1) : TOPIC_TEXT.covered(done.size),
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

/** An employee range and how many records match it. */
export type SizeRange = { min: number; max: number; count: number };

/**
 * The employee ranges to offer for `records`, each with how many match it by the ranking's own
 * `matchCriterion()`. Ranges past `largest` (the file summary's) and ranges nothing matches are left out.
 */
export function sizeRanges(records: readonly { normalized: NormalizedRecord }[], largest: number | null): SizeRange[] {
  if (largest === null) return [];
  return SIZE_STARTS.flatMap((min, i): SizeRange[] => {
    const max = i + 1 < SIZE_STARTS.length ? SIZE_STARTS[i + 1] - 1 : largest;
    if (max < min) return [];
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
