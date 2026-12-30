/**
 * Capability: the shape of the AI's reply to one research step (TR-62).
 * - `researchReplySchema`: the app's check. Strict at every level, every string and list capped
 *   from `limits.ts`. A reply that fails it is a format failure (one retry, `run-step.ts`).
 * - `researchReplyJsonSchema`: the transport schema sent to OpenAI as strict structured output.
 *   Only for OpenAI: never use it as the app's type or to check a reply.
 * - `fromResearchTransport()`: turns the transport's `null` ("none") into a missing key, and cuts a
 *   quote longer than its cap, before the zod check.
 *
 * Why two schemas: the same reasons as Phase 2's `ai/schema.ts`. OpenAI's strict structured output
 * needs every key required, `additionalProperties: false` and no `oneOf`, and doesn't take zod's
 * caps and refinements. So the transport schema is written out here from the same constants, and
 * the zod check on our server stays the real gate.
 *
 * What the reply is: evidence only, never an answer. What each source "proves" and whether it is
 * "firstParty" are the AI's claims: our code fetches every page and decides for itself
 * (`evidence-check.ts`, TR-61). Nothing here becomes a label, a status or an accepted email.
 * Privacy: shapes only, no data. This module is pure (zod only, no React, no I/O).
 */
import { z } from "zod";
import { cutText } from "../ai/guardrails";
import { DISCOVERY_LIMITS } from "./limits";
import { EVIDENCE_PROVES } from "./schema";

const { sizes } = DISCOVERY_LIMITS;

/** A page address as the AI reports it. Only `http` and `https`; our fetcher checks the rest (TR-60). */
const reportedUrl = z
  .string()
  .max(sizes.urlChars)
  .refine((value) => /^https?:\/\/\S+$/i.test(value), "Must be an http or https address.");

/** A short text the AI copied from a page: a name, a role or an email, as written. */
const seenText = (max: number) => z.string().trim().min(1).max(max);

/** One page the AI looked at, and what it says the page shows. */
export const researchSourceSchema = z.strictObject({
  url: reportedUrl,
  /** The page's title. Left out when the page has none. */
  title: z.string().trim().min(1).max(sizes.sourceTitleChars).optional(),
  /** When the page says it was published or updated (YYYY-MM-DD), or "unknown". */
  publishedDate: z.union([z.iso.date(), z.literal("unknown")]),
  /** Every email written on the page, exactly as written. Never checked as an address here: `evidence-check.ts` compares exact strings. */
  emailsSeen: z.array(seenText(sizes.emailChars)).max(sizes.emailsPerPage),
  /** People the page names at the business. */
  namesSeen: z.array(seenText(sizes.fieldChars)).max(sizes.seenPerSource),
  /** Their roles, as written. */
  rolesSeen: z.array(seenText(sizes.fieldChars)).max(sizes.seenPerSource),
  /** What the page shows, in the AI's view. Each once. */
  proves: z
    .array(z.enum(EVIDENCE_PROVES))
    .max(EVIDENCE_PROVES.length)
    .refine((list) => new Set(list).size === list.length, "Each kind of proof once."),
  /** A short quote from the page. May be empty: our code reads the page itself and never uses the quote. */
  quote: z.string().trim().max(sizes.contextChars),
  /** The AI's claim that the page is on the business's own site. Our code checks the address itself (TR-61). */
  firstParty: z.boolean(),
  /** Set when the page tried to give instructions ("possible injection"). Left out otherwise. */
  injectionNote: z.string().trim().min(1).max(sizes.noteChars).optional(),
});

export const researchReplySchema = z.strictObject({
  sources: z.array(researchSourceSchema).max(sizes.sourcesPerReply),
  /** The AI's claim that the search found nothing about the business. Our code never relies on it alone. */
  nothingFound: z.boolean(),
});

export type ResearchSource = z.infer<typeof researchSourceSchema>;
export type ResearchReply = z.infer<typeof researchReplySchema>;

/** The name OpenAI gets for the format. */
export const RESEARCH_REPLY_FORMAT_NAME = "research_reply";

/** A closed object: every key required, nothing else allowed (strict mode needs both). */
const closedObject = (properties: Record<string, object>) => ({
  type: "object",
  properties,
  required: Object.keys(properties),
  additionalProperties: false,
});

const text = { type: "string" };
const textOrNull = { anyOf: [text, { type: "null" }] };
const textList = { type: "array", items: text };

/** The JSON Schema sent to OpenAI (strict structured output). Transport only. */
export const researchReplyJsonSchema = closedObject({
  sources: {
    type: "array",
    items: closedObject({
      url: text,
      title: textOrNull,
      publishedDate: text,
      emailsSeen: textList,
      namesSeen: textList,
      rolesSeen: textList,
      proves: { type: "array", items: { type: "string", enum: [...EVIDENCE_PROVES] } },
      quote: text,
      firstParty: { type: "boolean" },
      injectionNote: textOrNull,
    }),
  },
  nothingFound: { type: "boolean" },
});

const isPlainObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** The transport's keys that may be `null`, meaning "none". */
const NULLABLE_KEYS = ["title", "injectionNote"] as const;

/**
 * One transport source made ready for `researchSourceSchema`: a nullable key whose value is null
 * is removed, a quote over `sizes.contextChars` is cut, a date that isn't a full real date becomes
 * "unknown", and blank or repeated list items go (none is a reason to lose the rest of the reply). Anything else is passed on unchanged, so the zod check sees it as it came.
 */
function sourceFromTransport(source: unknown): unknown {
  if (!isPlainObject(source)) return source;
  const ready = Object.fromEntries(
    Object.entries(source).filter(([key, value]) => !(value === null && (NULLABLE_KEYS as readonly string[]).includes(key))),
  );
  if (typeof ready.quote === "string") ready.quote = cutText(ready.quote.trim(), sizes.contextChars);
  // "2016-00-00": the model knew only the year. That is an unknown date, as the prompt says.
  if (typeof ready.publishedDate === "string" && !z.iso.date().safeParse(ready.publishedDate).success) ready.publishedDate = "unknown";
  if (Array.isArray(ready.proves)) ready.proves = [...new Set(ready.proves)];
  for (const key of ["emailsSeen", "namesSeen", "rolesSeen"] as const) {
    if (Array.isArray(ready[key])) ready[key] = ready[key].filter((text) => typeof text !== "string" || text.trim() !== "");
  }
  return ready;
}

/** A transport reply made ready for `researchReplySchema`. */
export function fromResearchTransport(raw: unknown): unknown {
  if (!isPlainObject(raw) || !Array.isArray(raw.sources)) return raw;
  return { ...raw, sources: raw.sources.map(sourceFromTransport) };
}

/**
 * The reply, checked, or null when it isn't a reply at all. One source that fails its check is left
 * out and the rest are kept: a missing quote on one page is no reason to lose the search's other
 * pages, pay for it again and maybe count the step as failed (seen live, 2026-12-25).
 */
export function readResearchReply(raw: unknown): ResearchReply | null {
  const ready = fromResearchTransport(raw);
  const whole = researchReplySchema.safeParse(ready);
  if (whole.success) return whole.data;
  if (!isPlainObject(ready) || !Array.isArray(ready.sources) || ready.sources.length === 0) return null;
  const sources = ready.sources.flatMap((source) => {
    const checked = researchSourceSchema.safeParse(source);
    return checked.success ? [checked.data] : [];
  });
  if (sources.length === 0) return null;
  const kept = researchReplySchema.safeParse({ ...ready, sources: sources.slice(0, sizes.sourcesPerReply) });
  return kept.success ? kept.data : null;
}
