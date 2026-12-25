import { describe, expect, it } from "vitest";
import { worldResult } from "../../__fixtures__/discover-harness";
import { fullRsRecord } from "../../__fixtures__/rs-row";
import type { ResultEnvelope } from "../../discovery";
import type { NormalizedRecord, Text } from "../../normalize/types";
import { contactMethods, emailsToCopy, headlineMethods } from "./contact-methods";

const known = (value: string): Text => ({ known: true, original: value, value });
const blank: Text = { known: false, reason: "blank", original: null };

const row = (changes: Partial<NormalizedRecord>) => ({
  record: { normalized: { ...fullRsRecord().normalized, email: blank, phone: blank, ...changes } },
});

/** A result with routes made from the fixture's inbox: `[type, value, label]`, the leads named apart. */
async function resultWith(routes: [string, string, string?][], leads: number[] = []): Promise<ResultEnvelope> {
  const base = await worldResult("t01-official-email");
  const made = routes.map(([routeType, value, evidenceLabel = "officially_published"], i) => ({
    ...base.routes[1],
    routeId: `r${i}`,
    routeType,
    value,
    evidenceLabel,
  }));
  return {
    ...base,
    routes: made as ResultEnvelope["routes"],
    primaryRouteId: null,
    otherRouteIds: made.filter((_, i) => !leads.includes(i)).map((route) => route.routeId),
    leadIds: leads.map((i) => `r${i}`),
  };
}

describe("contactMethods", () => {
  it("a row with nothing in the file and no search has none", () => {
    expect(contactMethods(row({}), null)).toEqual([]);
  });

  it("the file's values are marked as from the file, never as verified, and their type isn't guessed", () => {
    const methods = contactMethods(row({ email: known("info@acme.example"), phone: known("(602) 555-0142") }), null);
    expect(methods).toMatchObject([
      { kind: "email", value: "info@acme.example", trust: "file", type: null, generalInbox: false, inFile: true, sourceUrl: null },
      { kind: "phone", value: "(602) 555-0142", trust: "file", type: null },
    ]);
  });

  it("a found contact has its person, type, trust and source page", async () => {
    const methods = contactMethods(row({}), await worldResult("t01-official-email"));
    expect(methods[0]).toMatchObject({
      value: "dana@saguaro-metal.example",
      trust: "verified",
      type: "Personal",
      person: "Dana Ruiz, Owner",
      inFile: false,
      sourceUrl: "https://saguaro-metal.example/contact",
    });
    expect(methods[1]).toMatchObject({ value: "info@saguaro-metal.example", type: "General inbox", generalInbox: true, person: null });
  });

  it("the same address or number in the file and the result is one method, however it is written", async () => {
    const result = await resultWith([
      ["general", "Info@Acme.example"],
      ["phone", "+1 602-555-0142"],
      ["form", "https://ACME.example/contact/"],
      ["named_link", "https://acme.example/contact"],
    ]);
    const methods = contactMethods(row({ email: known("info@acme.example"), phone: known("(602) 555-0142 ext. 12") }), result);
    expect(methods.map(({ value, inFile }) => [value, inFile])).toEqual([
      ["Info@Acme.example", true],
      ["+1 602-555-0142", true],
      ["https://ACME.example/contact/", false],
    ]);
  });

  it("orders verified, then the file's own, then unverified", async () => {
    const result = await resultWith([["general", "lead@acme.example"], ["department", "sales@acme.example"]], [0]);
    const methods = contactMethods(row({ email: known("me@acme.example") }), result);
    expect(methods.map(({ value, trust }) => [value, trust])).toEqual([
      ["sales@acme.example", "verified"],
      ["me@acme.example", "file"],
      ["lead@acme.example", "unverified"],
    ]);
  });
});

describe("headlineMethods", () => {
  it("is the best email and the best phone, or the first of any kind", async () => {
    const both = contactMethods(
      row({ email: known("me@acme.example") }),
      await resultWith([["phone", "602-555-0142"], ["general", "info@acme.example"], ["form", "https://acme.example/contact"]]),
    );
    expect(headlineMethods(both).map((method) => method.value)).toEqual(["info@acme.example", "602-555-0142"]);
    const formOnly = contactMethods(row({}), await resultWith([["form", "https://acme.example/contact"]]));
    expect(headlineMethods(formOnly)).toHaveLength(1);
    expect(headlineMethods([])).toEqual([]);
  });
});

describe("emailsToCopy", () => {
  it("takes verified and file addresses once each, and leaves unverified leads out, counted", async () => {
    const found = contactMethods(row({}), await resultWith([["general", "info@acme.example"], ["general", "guess@acme.example"]], [1]));
    const file = contactMethods(row({ email: known("INFO@acme.example") }), null);
    const other = contactMethods(row({ email: known("two@acme.example") }), null);
    expect(emailsToCopy([found, file, other])).toEqual({ emails: ["info@acme.example", "two@acme.example"], unverified: 1 });
  });

  it("keeps an address the file already had, even when the search only found it as a lead", async () => {
    const both = contactMethods(row({ email: known("me@acme.example") }), await resultWith([["general", "me@acme.example"]], [0]));
    expect(both[0].trust).toBe("unverified");
    expect(emailsToCopy([both])).toEqual({ emails: ["me@acme.example"], unverified: 0 });
  });

  it("skips a cell that isn't one plain address", () => {
    const list = contactMethods(row({ email: known("a@acme.example; b@acme.example") }), null);
    const words = contactMethods(row({ email: known("ask the front desk") }), null);
    expect(emailsToCopy([list, words])).toEqual({ emails: [], unverified: 0 });
  });
});
