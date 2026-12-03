/**
 * Capability: the shape of the AI's interview reply (TR-42).
 * - `interviewReplySchema`: the app's check. Reuses `searchBriefSchema`, so there is one brief shape.
 * - `interviewReplyJsonSchema`: the transport schema sent to OpenAI as structured output. Only for
 *   OpenAI: never use it as the app's type or to check a reply.
 * - `fromTransport()`: turns the transport's `null` for "not given" back into a missing key, and
 *   drops any `priorityOrder` (the AI can't set one, see below).
 *
 * Why two: OpenAI's strict structured output needs every key required, `additionalProperties:
 * false`, no `oneOf` and no `default`. `z.toJSONSchema(interviewReplySchema)` gives `oneOf` for
 * the criterion union and `default` for the lists, and OpenAI
 * rejects it ("'oneOf' is not permitted"). So the transport schema is written out here, from the
 * same constants as the brief, and the full zod check on the server stays the real gate.
 *
 * Each part of the transport brief allows only the fields the form can edit there
 * (`MUST_HAVE_FIELDS`, `PREFERENCE_DIMENSIONS`, `EXCLUSION_FIELDS` in criteria/from-form.ts), so
 * the model can't send, for example, a company size must-have: before this, it often did, and the
 * reply check then dropped the whole proposal with the "can't edit" note. The reply check
 * (validate.ts) still checks the same rules.
 *
 * There is no `priorityOrder` (prompt 2.1): the model set an importance order nobody asked for,
 * which quietly changed the scoring weights. The app carries over the current brief's order
 * instead (`parseInterviewReply()`), and the patron sets one in the form.
 *
 * Privacy: shapes only, no data. This module is pure (zod only, no React, no I/O).
 */
import { z } from "zod";
import { EXCLUSION_FIELDS, MUST_HAVE_FIELDS, PREFERENCE_DIMENSIONS } from "../criteria/from-form";
import { BRIEF_INTENTS, BRIEF_OPERATORS, type BriefField, type BriefOperator, OPERATOR_FIELDS, searchBriefSchema } from "../criteria/schema";

/** Longest message the AI may show, in characters. */
export const MAX_REPLY_MESSAGE_CHARS = 800;

export const interviewReplySchema = z
  .object({
    message: z.string().min(1).max(MAX_REPLY_MESSAGE_CHARS), // what the user sees
    proposal: searchBriefSchema.nullable(), // the brief so far, or null before the first criterion
  })
  .strict();

export type InterviewReply = z.infer<typeof interviewReplySchema>;

/** The name OpenAI gets for the format. */
export const INTERVIEW_REPLY_FORMAT_NAME = "interview_reply";

/** A closed object: every key required, nothing else allowed (strict mode needs both). */
const closedObject = (properties: Record<string, object>) => ({
  type: "object",
  properties,
  required: Object.keys(properties),
  additionalProperties: false,
});

const oneOf = (values: readonly string[]) => ({ type: "string", enum: [...values] });

/** Each operator's value. Keyed by operator, so a new operator fails to compile until it has one. */
const OPERATOR_VALUE: Record<BriefOperator, object> = {
  equals: { type: "string" },
  in: { type: "array", items: { type: "string" } },
  range: closedObject({ min: { type: "integer" }, max: { type: "integer" } }),
};

/**
 * The criteria one part of a brief may hold: one kind of criterion per operator that has a field
 * in `fields` (from OPERATOR_FIELDS), with only those fields. A new field or operator shows up here.
 */
function transportCriteria(fields: readonly BriefField[]) {
  const kinds = BRIEF_OPERATORS.flatMap((operator) => {
    const allowed = OPERATOR_FIELDS[operator].filter((field) => fields.includes(field));
    return allowed.length === 0
      ? []
      : [closedObject({ field: oneOf(allowed), operator: oneOf([operator]), value: OPERATOR_VALUE[operator] })];
  });
  return { type: "array", items: { anyOf: kinds } };
}

/**
 * The brief for transport: the keys with a default are required and never null, there is no
 * `priorityOrder`, and there are no refinements: list size, ranges and the cross-field rules are
 * checked by `searchBriefSchema` on the server.
 */
const transportBrief = closedObject({
  intent: oneOf(BRIEF_INTENTS),
  mustHaves: transportCriteria(MUST_HAVE_FIELDS),
  preferences: transportCriteria(PREFERENCE_DIMENSIONS),
  exclusions: transportCriteria(EXCLUSION_FIELDS),
  listSize: { type: "integer" },
  assumptions: { type: "array", items: { type: "string" } },
});

/** The JSON Schema sent to OpenAI (strict structured output). Transport only. */
export const interviewReplyJsonSchema = closedObject({
  message: { type: "string" },
  proposal: { anyOf: [transportBrief, { type: "null" }] },
});

const isPlainObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/**
 * A transport reply made ready for `interviewReplySchema`: a proposal key whose value is null
 * ("not given") is removed, and so is any `priorityOrder`, because the AI never sets one (the
 * app carries over the current brief's). Anything else is passed on unchanged, so the zod check
 * sees it as it came.
 */
export function fromTransport(raw: unknown): unknown {
  if (!isPlainObject(raw) || !isPlainObject(raw.proposal)) return raw;
  const proposal = Object.fromEntries(
    Object.entries(raw.proposal).filter(([key, value]) => value !== null && key !== "priorityOrder"),
  );
  return { ...raw, proposal };
}
