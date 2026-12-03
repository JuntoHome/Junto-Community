/**
 * Capability: check the AI's interview reply before anything in it reaches the app (TR-42).
 * Input: the raw reply (the JSON text, or the parsed value), the file summary the AI was given and
 * the current brief it started from, if any.
 * Output: `{ ok: true, reply, note }`, where `reply.proposal` passed every check below or is null
 * and `note` says why a proposal was dropped (or is null); or `{ ok: false, reason: "shape" }`
 * when the reply isn't in the format at all (the caller may retry once).
 *
 * The checks, in order:
 * 1. Shape: JSON, then `fromTransport()`, then a list size outside 1 to 100 is set to the nearest
 *    end, with a note (it used to drop the whole proposal with the vague "don't fit together"
 *    note, and a patron asking for 250 retried in a loop), then `interviewReplySchema`. A reply
 *    whose message is fine but whose proposal breaks another brief rule (a range, a cross-field
 *    rule) keeps its message and loses the proposal, with the "don't fit together" note.
 * 2. Text: the message and each assumption go through `cleanAiText()`. At most 5 assumptions of
 *    200 characters each. An assumption that says what is a must-have or a preference is dropped
 *    (prompt 2.1): the chips' groups already say it, so it can only repeat them or contradict them.
 * 3. The proposal, if there is one:
 *    - only the parts the form can edit (`MUST_HAVE_FIELDS`, `PREFERENCE_DIMENSIONS`,
 *      `EXCLUSION_FIELDS` in criteria/from-form.ts);
 *    - every city, state, industry and title value is in the file summary, compared by
 *      `matchKey()`, and takes the summary's spelling ("phoenix" becomes "Phoenix"). That is the
 *      same value, so it is a spelling fix, not a change. Anything else is never changed;
 *    - duplicates in an "in" list are removed, and an "in" with one value left becomes "equals";
 *    - two or more criteria on the same text field in one part become one "in" list: the AI
 *      sometimes writes "title Owner" and "title General Manager" as two preferences, which the
 *      form can't hold, so the whole proposal was dropped while the AI said it was done. In
 *      must-haves, two values on one field could never both match one business, so "any of
 *      these" is the only reading that keeps any row;
 *    - a must-have that lists every value of its field in the file (every city) is taken out with
 *      a note: it narrows nothing, and is the same as no location;
 *    - a preference that lists every value of its field in the file, or a size range that takes in
 *      every size in the file, is removed, with a note: it would move up every business that has a
 *      value at all, which isn't what the patron chose, so it doesn't help sort the list;
 *    - the importance order is the current brief's, kept for the preferences still there, never
 *      the AI's (the transport schema has none, and `fromTransport()` drops one);
 *    - the corrected brief passes `searchBriefSchema` again;
 *    - it is put in the form's shape with `inFormShape()` (criteria/to-form.ts, TR-45): the
 *      form's field order, "in" values in the pickers' order, a full importance order. None of
 *      that changes the ranking, and it makes `toBrief(briefToFormState(proposal))` give back
 *      exactly the proposal, so the chips, the form and the ranked brief all agree. A brief the
 *      form can't hold (two criteria on one field in one part) gets the "can't edit" note.
 *    Any part that fails drops the whole proposal (null) with a note. Nothing is applied in part.
 *
 * Privacy: reads only the AI's reply and the file summary. Never logs (the caller logs codes only).
 * This module is pure (zod only, no React, no I/O).
 */
import { CRITERION_FIELD_NAMES } from "../criteria/describe";
import { EXCLUSION_FIELDS, MUST_HAVE_FIELDS, PREFERENCE_DIMENSIONS } from "../criteria/from-form";
import {
  type BriefCriterion,
  type BriefDimension,
  type BriefField,
  FIELD_DIMENSION,
  LIST_SIZE_MAX,
  LIST_SIZE_MIN,
  type SearchBrief,
  searchBriefSchema,
} from "../criteria/schema";
import { inFormShape } from "../criteria/to-form";
import { matchKey } from "../normalize/match-key";
import { cleanAiText, cutText, MAX_SUMMARY_VALUE_CHARS } from "./guardrails";
import { fromTransport, interviewReplySchema, type InterviewReply } from "./schema";
import type { FileSummary } from "./summary";

/** Most assumptions a proposal keeps. Extra ones are dropped. */
export const MAX_ASSUMPTIONS = 5;
/** Longest assumption, in characters. Longer ones are cut. */
export const MAX_ASSUMPTION_CHARS = 200;

/** "a", "a and b", "a, b and c". */
const andList = (items: readonly string[]) =>
  items.length < 2 ? items.join("") : `${items.slice(0, -1).join(", ")} and ${items.at(-1)}`;

/** `"A"`, `"A" and "B"`, `"A", "B" and "C"`. */
const quotedList = (values: readonly string[]) => {
  const quoted = values.map((value) => `"${value}"`);
  return quoted.length < 2 ? quoted.join("") : `${quoted.slice(0, -1).join(", ")} and ${quoted.at(-1)}`;
};

export const VALIDATE_TEXT = {
  notEditable:
    "I couldn't use that suggestion because it includes an option this tool can't edit yet. Try the form, or ask me again.",
  notInFile: (values: readonly string[]) =>
    `I couldn't use ${quotedList(values)} because ${values.length === 1 ? "it's" : "they're"} not in this file.`,
  doesNotFit: "I couldn't use that suggestion because some parts don't fit together. Try again, or use the form.",
  /** "I left out the industry preference because it took in every industry in this file, so it wouldn't help sort the list." */
  everyValue: (fields: readonly string[]) =>
    fields.length === 1
      ? `I left out the ${fields[0]} preference because it took in every ${fields[0]} in this file, so it wouldn't help sort the list.`
      : `I left out the ${andList(fields)} preferences because they took in every ${andList(fields)} in this file, so they wouldn't help sort the list.`,
  /** "I left out the city must-have because it took in every city in this file, so it wouldn't narrow the list." */
  everyValueMustHave: (fields: readonly string[]) =>
    fields.length === 1
      ? `I left out the ${fields[0]} must-have because it took in every ${fields[0]} in this file, so it wouldn't narrow the list.`
      : `I left out the ${andList(fields)} must-haves because they took in every ${andList(fields)} in this file, so they wouldn't narrow the list.`,
  listSizeTooBig: `The list can show at most ${LIST_SIZE_MAX} businesses, so I set it to ${LIST_SIZE_MAX}.`,
  listSizeTooSmall: `The list needs at least ${LIST_SIZE_MIN} business, so I set it to ${LIST_SIZE_MIN}.`,
} as const;

export type ParsedInterviewReply =
  | { ok: true; reply: InterviewReply; note: string | null }
  | { ok: false; reason: "shape" };

const SHAPE: ParsedInterviewReply = { ok: false, reason: "shape" };

type TextField = Exclude<BriefField, "employees">;

/** The summary list that holds each text field's values. */
const SUMMARY_LIST: Record<TextField, "cities" | "states" | "industries" | "titles"> = {
  city: "cities",
  state: "states",
  industry: "industries",
  title: "titles",
};

/** The fields the form can edit in each part of a brief (the TR-41 table). */
const ALLOWED_FIELDS: Record<"mustHaves" | "preferences" | "exclusions", readonly BriefField[]> = {
  mustHaves: MUST_HAVE_FIELDS,
  preferences: PREFERENCE_DIMENSIONS,
  exclusions: EXCLUSION_FIELDS,
};

const isPlainObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** The parsed JSON, or undefined when a string isn't JSON. A value that isn't a string is passed on. */
function readJson(raw: unknown): unknown {
  if (typeof raw !== "string") return raw;
  try {
    return JSON.parse(raw);
  } catch {
    return undefined;
  }
}

/** True when every criterion uses a field the form can edit in its part of the brief. */
const onlyEditableParts = (brief: SearchBrief) =>
  (Object.keys(ALLOWED_FIELDS) as (keyof typeof ALLOWED_FIELDS)[]).every((part) =>
    brief[part].every((criterion) => ALLOWED_FIELDS[part].includes(criterion.field)),
  );

/** For each text field: the summary's spelling of each value, by match key. */
function summarySpellings(summary: FileSummary): Record<TextField, Map<string, string>> {
  const spellings = {} as Record<TextField, Map<string, string>>;
  for (const field of Object.keys(SUMMARY_LIST) as TextField[]) {
    spellings[field] = new Map(summary[SUMMARY_LIST[field]].map(({ value }) => [matchKey(value), value]));
  }
  return spellings;
}

/** Values in order, each once (compared by match key). */
const unique = (values: readonly string[]) => {
  const seen = new Set<string>();
  return values.filter((value) => {
    const key = matchKey(value);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
};

/**
 * The criterion with each text value in the summary's spelling, an "in" list without duplicates
 * (and "equals" when one value is left). Values that aren't in the summary are added to `unknown`.
 */
function fixSpelling(
  criterion: BriefCriterion,
  spellings: Record<TextField, Map<string, string>>,
  unknown: string[],
): BriefCriterion {
  if (criterion.operator === "range") return criterion;
  const inFile = spellings[criterion.field];
  const fix = (value: string) => {
    const spelling = inFile.get(matchKey(value));
    if (spelling === undefined) unknown.push(value);
    return spelling ?? value;
  };
  if (criterion.operator === "equals") return { ...criterion, value: fix(criterion.value) };
  const values = unique(criterion.value.map(fix));
  return values.length === 1
    ? { field: criterion.field, operator: "equals", value: values[0] }
    : { ...criterion, value: values };
}

/**
 * Words that say what is a must-have or a preference. The chips' groups (Must have, Prefer)
 * already say that, so an assumption using them can only repeat the chips or contradict them
 * (prompt 2.0 once noted "Owners taken as a must-have title" for a title preference).
 */
const SAYS_MUST_HAVE_OR_PREFERENCE = /\b(must[- ]?haves?|required|requirements?|prefer|preferences?|preferred|preferring)\b/i;

/**
 * Assumptions cleaned, empty ones and ones that say what is a must-have or a preference left out,
 * at most MAX_ASSUMPTIONS of MAX_ASSUMPTION_CHARS each.
 */
const cleanAssumptions = (assumptions: readonly string[]) =>
  assumptions
    .map((assumption) => cutText(cleanAiText(assumption), MAX_ASSUMPTION_CHARS))
    .filter((assumption) => assumption !== "" && !SAYS_MUST_HAVE_OR_PREFERENCE.test(assumption))
    .slice(0, MAX_ASSUMPTIONS);

/**
 * True when `criterion` takes in every value its field has in the file: two or more values, and a
 * list the summary didn't cut at 100 (a cut list may not hold them all); or a size range from the
 * file's smallest size or less to its largest or more, when the file has two sizes or more.
 */
function listsEveryValue(criterion: BriefCriterion, summary: FileSummary): boolean {
  if (criterion.operator === "range") {
    const { min, max } = summary.employees;
    return min !== null && max !== null && min < max && criterion.value.min <= min && criterion.value.max >= max;
  }
  const list = SUMMARY_LIST[criterion.field];
  const inFile = summary[list];
  if (inFile.length < 2 || summary.truncated[list]) return false;
  const chosen = new Set((criterion.operator === "in" ? criterion.value : [criterion.value]).map(matchKey));
  return inFile.every(({ value }) => chosen.has(matchKey(value)));
}

/**
 * One criterion per text field: criteria on the same field are joined into one, its values in
 * order and each once ("equals" when one is left), in the place of the first. Ranges are left as
 * they are (two ranges can't be one), so the form-shape check still refuses them.
 */
function mergeSameField(criteria: readonly BriefCriterion[]): BriefCriterion[] {
  const merged: BriefCriterion[] = [];
  for (const criterion of criteria) {
    if (criterion.operator === "range") {
      merged.push(criterion);
      continue;
    }
    // Same field means a text criterion too: ranges are only on employees.
    const at = merged.findIndex((other) => other.field === criterion.field);
    if (at === -1) {
      merged.push(criterion);
      continue;
    }
    const other = merged[at];
    if (other.operator === "range") continue; // never: found only text criteria
    const values = unique([...(other.operator === "in" ? other.value : [other.value]), ...(criterion.operator === "in" ? criterion.value : [criterion.value])]);
    merged[at] =
      values.length === 1
        ? { field: criterion.field, operator: "equals", value: values[0] }
        : ({ field: criterion.field, operator: "in", value: values } as BriefCriterion);
  }
  return merged;
}

/**
 * The reply with its proposal's list size set to the nearest allowed end when it is a whole
 * number outside 1 to 100, and the note that says so. Anything else is passed on unchanged.
 */
function clampListSize(value: unknown): { value: unknown; note: string | null } {
  if (!isPlainObject(value) || !isPlainObject(value.proposal)) return { value, note: null };
  const size = value.proposal.listSize;
  if (typeof size !== "number" || !Number.isInteger(size)) return { value, note: null };
  if (size > LIST_SIZE_MAX) return { value: { ...value, proposal: { ...value.proposal, listSize: LIST_SIZE_MAX } }, note: VALIDATE_TEXT.listSizeTooBig };
  if (size < LIST_SIZE_MIN) return { value: { ...value, proposal: { ...value.proposal, listSize: LIST_SIZE_MIN } }, note: VALIDATE_TEXT.listSizeTooSmall };
  return { value, note: null };
}

/**
 * The importance order to keep: the current brief's, for the dimensions the proposal still prefers.
 * Undefined when there is none. `inFormShape()` then adds any other preference at the end.
 */
function carriedOrder(proposal: SearchBrief, currentBrief: SearchBrief | undefined): BriefDimension[] | undefined {
  const preferred = new Set(proposal.preferences.map(({ field }) => FIELD_DIMENSION[field]));
  const order = currentBrief?.priorityOrder?.filter((dimension) => preferred.has(dimension));
  return order && order.length > 0 ? order : undefined;
}

/** Step 3: the proposal, checked against the form and the file, or null with the note that says why. */
function checkProposal(
  proposal: SearchBrief,
  summary: FileSummary,
  currentBrief: SearchBrief | undefined,
): { proposal: SearchBrief | null; note: string | null } {
  if (!onlyEditableParts(proposal)) return { proposal: null, note: VALIDATE_TEXT.notEditable };

  const spellings = summarySpellings(summary);
  const unknown: string[] = [];
  const fixAll = (criteria: readonly BriefCriterion[]) =>
    mergeSameField(criteria.map((criterion) => fixSpelling(criterion, spellings, unknown)));
  const corrected: SearchBrief = {
    ...proposal,
    mustHaves: fixAll(proposal.mustHaves),
    preferences: fixAll(proposal.preferences),
    exclusions: fixAll(proposal.exclusions),
    assumptions: cleanAssumptions(proposal.assumptions),
  };
  if (unknown.length > 0) {
    // Shown to the user, so cleaned and cut like any AI text.
    const named = unique(unknown).map((value) => cutText(cleanAiText(value), MAX_SUMMARY_VALUE_CHARS));
    return { proposal: null, note: VALIDATE_TEXT.notInFile(named) };
  }

  // A preference or a must-have on every value of its field changes nothing: take it out, and say so.
  const everyValue = corrected.preferences.filter((criterion) => listsEveryValue(criterion, summary));
  const preferences = corrected.preferences.filter((criterion) => !everyValue.includes(criterion));
  const everyValueMustHave = corrected.mustHaves.filter((criterion) => listsEveryValue(criterion, summary));
  const mustHaves = corrected.mustHaves.filter((criterion) => !everyValueMustHave.includes(criterion));
  const kept: SearchBrief = { ...corrected, mustHaves, preferences };
  const priorityOrder = carriedOrder(kept, currentBrief);
  if (priorityOrder) kept.priorityOrder = priorityOrder;

  const rechecked = searchBriefSchema.safeParse(kept);
  if (!rechecked.success) return { proposal: null, note: VALIDATE_TEXT.doesNotFit };
  const shaped = inFormShape(rechecked.data);
  if (!shaped.ok) return { proposal: null, note: VALIDATE_TEXT.notEditable };
  const fieldNames = (criteria: readonly BriefCriterion[]) => criteria.map(({ field }) => CRITERION_FIELD_NAMES[field].toLowerCase());
  const notes = [
    ...(everyValueMustHave.length > 0 ? [VALIDATE_TEXT.everyValueMustHave(fieldNames(everyValueMustHave))] : []),
    ...(everyValue.length > 0 ? [VALIDATE_TEXT.everyValue(fieldNames(everyValue))] : []),
  ];
  return { proposal: shaped.brief, note: notes.length > 0 ? notes.join(" ") : null };
}

export function parseInterviewReply(raw: unknown, summary: FileSummary, currentBrief?: SearchBrief): ParsedInterviewReply {
  // Step 1: shape, with a list size out of range set to the nearest end.
  const clamped = clampListSize(fromTransport(readJson(raw)));
  const value = clamped.value;
  let message: string;
  let proposal: SearchBrief | null;
  let note: string | null = null;

  const full = interviewReplySchema.safeParse(value);
  if (full.success) {
    ({ message, proposal } = full.data);
  } else {
    // The message may be fine and only the proposal break a brief rule: keep the message.
    if (!isPlainObject(value) || value.proposal === null || value.proposal === undefined) return SHAPE;
    const messageOnly = interviewReplySchema.safeParse({ ...value, proposal: null });
    if (!messageOnly.success) return SHAPE;
    message = messageOnly.data.message;
    proposal = null;
    note = VALIDATE_TEXT.doesNotFit;
  }

  // Step 2: text.
  message = cleanAiText(message);
  if (message === "") return SHAPE;

  // Step 3: the proposal. The list size note goes first, then any note the check adds.
  if (proposal !== null) {
    const checked = checkProposal(proposal, summary, currentBrief);
    proposal = checked.proposal;
    note = checked.proposal === null ? checked.note : [clamped.note, checked.note].filter(Boolean).join(" ") || null;
  }
  return { ok: true, reply: { message, proposal }, note };
}
