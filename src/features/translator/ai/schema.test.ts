import { describe, expect, it } from "vitest";
import { EXCLUSION_FIELDS, MUST_HAVE_FIELDS, PREFERENCE_DIMENSIONS } from "../criteria/from-form";
import { fromTransport, interviewReplyJsonSchema } from "./schema";

type Node = Record<string, unknown>;

const brief = () => {
  const proposal = (interviewReplyJsonSchema.properties as Record<string, Node>).proposal;
  return (proposal.anyOf as Node[])[0] as Node & { properties: Record<string, Node> };
};

/** The kinds of criterion a part allows: each kind's fields and operator. */
function kindsOf(part: "mustHaves" | "preferences" | "exclusions") {
  const items = brief().properties[part].items as { anyOf: { properties: Record<string, { enum: string[] }> }[] };
  return items.anyOf.map((kind) => ({ fields: kind.properties.field.enum, operator: kind.properties.operator.enum }));
}

const fieldsOf = (part: "mustHaves" | "preferences" | "exclusions") => kindsOf(part).flatMap((kind) => kind.fields);

/** Every object in the schema, for the strict-mode checks. */
function objects(node: unknown, found: Node[] = []): Node[] {
  if (Array.isArray(node)) node.forEach((child) => objects(child, found));
  else if (typeof node === "object" && node !== null) {
    const record = node as Node;
    if (record.type === "object") found.push(record);
    Object.values(record).forEach((child) => objects(child, found));
  }
  return found;
}

describe("interviewReplyJsonSchema (transport, prompt 2.0 and 2.1)", () => {
  it("allows in each part only the fields the form can edit there", () => {
    expect(new Set(fieldsOf("mustHaves"))).toEqual(new Set(MUST_HAVE_FIELDS));
    expect(new Set(fieldsOf("preferences"))).toEqual(new Set(PREFERENCE_DIMENSIONS));
    expect(new Set(fieldsOf("exclusions"))).toEqual(new Set(EXCLUSION_FIELDS));
  });

  it("has no company size must-have or exclusion, and no city or state preference", () => {
    expect(fieldsOf("mustHaves")).not.toContain("employees");
    expect(fieldsOf("exclusions")).not.toContain("employees");
    expect(fieldsOf("exclusions")).not.toContain("state");
    expect(fieldsOf("preferences")).not.toContain("city");
    expect(fieldsOf("preferences")).not.toContain("state");
  });

  it("keeps each operator with its own fields: a range only for company size", () => {
    expect(kindsOf("mustHaves").map((kind) => kind.operator)).toEqual([["equals"], ["in"]]);
    expect(kindsOf("preferences")).toEqual([
      { fields: ["industry", "title"], operator: ["equals"] },
      { fields: ["industry", "title"], operator: ["in"] },
      { fields: ["employees"], operator: ["range"] },
    ]);
  });

  it("has no priorityOrder (prompt 2.1): the AI can't set an importance order", () => {
    expect(brief().properties).not.toHaveProperty("priorityOrder");
    expect(brief().required).not.toContain("priorityOrder");
  });

  it("meets strict mode: every object closed, with every key required", () => {
    const all = objects(interviewReplyJsonSchema);
    expect(all.length).toBeGreaterThan(5);
    for (const object of all) {
      expect(object.additionalProperties).toBe(false);
      expect(object.required).toEqual(Object.keys(object.properties as Node));
    }
  });
});

describe("fromTransport", () => {
  it("removes null keys and any priorityOrder, and passes everything else on", () => {
    const proposal = { intent: "business_owner", priorityOrder: ["title"], listSize: 40, extra: null };
    expect(fromTransport({ message: "Hi", proposal })).toEqual({ message: "Hi", proposal: { intent: "business_owner", listSize: 40 } });
    expect(fromTransport({ message: "Hi", proposal: null })).toEqual({ message: "Hi", proposal: null });
    expect(fromTransport("not an object")).toBe("not an object");
  });
});
