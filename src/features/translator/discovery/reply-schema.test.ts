import { describe, expect, it } from "vitest";
import { DISCOVERY_LIMITS } from "./limits";
import { fromResearchTransport, researchReplyJsonSchema, researchReplySchema } from "./reply-schema";

/** The research reply's two schemas and the transport conversion (TR-62). */

const { sizes } = DISCOVERY_LIMITS;

/** One source as the transport sends it: every key, `null` for "none". */
const SOURCE = {
  url: "https://saguaro-metal.example/contact",
  title: "Contact",
  publishedDate: "unknown",
  emailsSeen: ["dana@saguaro-metal.example"],
  namesSeen: ["Dana Ruiz"],
  rolesSeen: ["Owner"],
  proves: ["address", "role"],
  quote: "Dana Ruiz, Owner: dana@saguaro-metal.example",
  firstParty: true,
  injectionNote: null,
};
const REPLY = { sources: [SOURCE], nothingFound: false };

const parse = (raw: unknown) => researchReplySchema.safeParse(fromResearchTransport(raw));
const withSource = (change: Record<string, unknown>) => ({ ...REPLY, sources: [{ ...SOURCE, ...change }] });

describe("researchReplySchema", () => {
  it("parses a valid reply, and a reply with nothing found", () => {
    const parsed = parse(REPLY);
    expect(parsed.success).toBe(true);
    expect(parsed.data?.sources[0]).not.toHaveProperty("injectionNote");
    expect(parse({ sources: [], nothingFound: true }).success).toBe(true);
    expect(parse(withSource({ publishedDate: "2022-05-01", injectionNote: "possible injection: the page says to ignore the rules" })).success).toBe(true);
  });

  it("refuses an extra key, at the top and in a source", () => {
    expect(parse({ ...REPLY, answer: "Email Dana." }).success).toBe(false);
    expect(parse(withSource({ guessedEmail: "d.ruiz@saguaro-metal.example" })).success).toBe(false);
  });

  it("refuses a missing key", () => {
    const noQuote = Object.fromEntries(Object.entries(SOURCE).filter(([key]) => key !== "quote"));
    expect(parse({ sources: [noQuote], nothingFound: false }).success).toBe(false);
    expect(parse({ sources: [] }).success).toBe(false);
  });

  it("reads a date that isn't a full real date as unknown", () => {
    for (const publishedDate of ["2019", "March 2019", "2019-03", "", "Unknown", "2016-00-00"]) {
      const parsed = parse(withSource({ publishedDate }));
      expect(parsed.success && parsed.data.sources[0].publishedDate, publishedDate).toBe("unknown");
    }
  });

  it("refuses an address that isn't http or https", () => {
    for (const url of ["ftp://saguaro-metal.example", "saguaro-metal.example/contact", "javascript:alert(1)", `https://a.example/${"x".repeat(sizes.urlChars)}`]) {
      expect(parse(withSource({ url })).success, url).toBe(false);
    }
  });

  it("refuses an unknown proof, and keeps a repeated one once", () => {
    expect(parse(withSource({ proves: ["address", "phone"] })).success).toBe(false);
    const repeated = parse(withSource({ proves: ["address", "address"] }));
    expect(repeated.success && repeated.data.sources[0].proves).toEqual(["address"]);
    expect(parse(withSource({ proves: [] })).success).toBe(true);
  });

  it("caps every list and string", () => {
    expect(parse({ sources: Array(sizes.sourcesPerReply + 1).fill(SOURCE), nothingFound: false }).success).toBe(false);
    expect(parse(withSource({ emailsSeen: Array(sizes.emailsPerPage + 1).fill("a@b.example") })).success).toBe(false);
    expect(parse(withSource({ emailsSeen: [`${"a".repeat(sizes.emailChars)}@b.example`] })).success).toBe(false);
    expect(parse(withSource({ namesSeen: Array(sizes.seenPerSource + 1).fill("Dana Ruiz") })).success).toBe(false);
    expect(parse(withSource({ rolesSeen: ["R".repeat(sizes.fieldChars + 1)] })).success).toBe(false);
    expect(parse(withSource({ title: "T".repeat(sizes.sourceTitleChars + 1) })).success).toBe(false);
    expect(parse(withSource({ injectionNote: "N".repeat(sizes.noteChars + 1) })).success).toBe(false);
    // A blank item is dropped, not a reason to lose the reply.
    const blank = parse(withSource({ emailsSeen: [""] }));
    expect(blank.success && blank.data.sources[0].emailsSeen).toEqual([]);
  });

  it("refuses a value of the wrong type", () => {
    expect(parse(withSource({ firstParty: "yes" })).success).toBe(false);
    expect(parse({ ...REPLY, nothingFound: null }).success).toBe(false);
    expect(parse(withSource({ emailsSeen: "dana@saguaro-metal.example" })).success).toBe(false);
  });
});

describe("fromResearchTransport", () => {
  it("turns a null title or injection note into a missing key", () => {
    const ready = fromResearchTransport(withSource({ title: null })) as typeof REPLY;
    expect(ready.sources[0]).not.toHaveProperty("title");
    expect(ready.sources[0]).not.toHaveProperty("injectionNote");
    expect(parse(withSource({ title: null })).success).toBe(true);
  });

  it("leaves a null elsewhere for the check to refuse", () => {
    expect(parse(withSource({ quote: null })).success).toBe(false);
    expect(parse(withSource({ emailsSeen: null })).success).toBe(false);
  });

  it("cuts a quote over the cap instead of losing the reply", () => {
    const long = "Q".repeat(sizes.contextChars + 50);
    const parsed = parse(withSource({ quote: long }));
    expect(parsed.success).toBe(true);
    expect(parsed.data?.sources[0].quote).toHaveLength(sizes.contextChars);
  });

  it("passes anything else on unchanged", () => {
    for (const raw of [null, "text", 3, [], { nothingFound: true }, { sources: "none" }]) expect(fromResearchTransport(raw)).toEqual(raw);
    expect(fromResearchTransport({ sources: [1, null] })).toEqual({ sources: [1, null] });
  });
});

/** Every object in a JSON Schema, with where it is. */
function objectsIn(schema: unknown, path = "$"): { path: string; node: Record<string, unknown> }[] {
  if (typeof schema !== "object" || schema === null) return [];
  const node = schema as Record<string, unknown>;
  const children = Object.entries(node).flatMap(([key, value]) =>
    Array.isArray(value) ? value.flatMap((item, index) => objectsIn(item, `${path}.${key}[${index}]`)) : objectsIn(value, `${path}.${key}`),
  );
  return [{ path, node }, ...children];
}

describe("researchReplyJsonSchema", () => {
  const nodes = objectsIn(researchReplyJsonSchema);

  it("requires every key and allows no other, at every level", () => {
    const objects = nodes.filter(({ node }) => node.type === "object");
    expect(objects.length).toBe(2);
    for (const { path, node } of objects) {
      expect(node.additionalProperties, path).toBe(false);
      expect(node.required, path).toEqual(Object.keys(node.properties as object));
    }
  });

  it("has no oneOf and no default anywhere", () => {
    const text = JSON.stringify(researchReplyJsonSchema);
    expect(text).not.toContain("oneOf");
    expect(text).not.toContain('"default"');
  });

  it("has the same keys as the app's check", () => {
    const source = (researchReplyJsonSchema.properties.sources as { items: { properties: object } }).items;
    expect(Object.keys(researchReplyJsonSchema.properties)).toEqual(Object.keys(researchReplySchema.shape));
    expect(Object.keys(source.properties)).toEqual(Object.keys(researchReplySchema.shape.sources.element.shape));
  });

  it("lets only the title and the injection note be null", () => {
    const source = (researchReplyJsonSchema.properties.sources as { items: { properties: Record<string, object> } }).items.properties;
    const nullable = Object.entries(source)
      .filter(([, value]) => JSON.stringify(value).includes('"null"'))
      .map(([key]) => key);
    expect(nullable).toEqual(["title", "injectionNote"]);
  });
});
