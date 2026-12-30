import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { toArrayBuffer } from "../__fixtures__/build-workbook";
import { importRows, importWorkbook } from "../__fixtures__/import-pipeline";
import { RS_CONTACT_ROWS, RS_SAMPLE_PATH, rsSheet, SAMPLE_PATH, syntheticRow, syntheticSheet } from "../__fixtures__/records";
import { fullRsRecord } from "../__fixtures__/rs-row";
import { matchKey } from "../normalize/match-key";
import type { Category, NormalizedRecord, Text } from "../normalize/types";
import { FIELDS_TEXT, pickDiscoveryFields } from "./fields";
import { discoveryInputSchema } from "./schema";

const SIX_KEYS = ["city", "company", "contactName", "contactTitle", "state", "website"];

const known = (value: string): Text => ({ known: true, original: value, value });
const category = (value: string): Category => ({ known: true, original: value, value, key: matchKey(value) });
const blank: Text = { known: false, reason: "blank", original: null };

/** The full invented Reference Solutions record (`fullRsRecord()`), with some values replaced. */
function rsWith(changes: Partial<NormalizedRecord>) {
  return { record: { normalized: { ...fullRsRecord().normalized, ...changes } } };
}

/** The picked fields, or a failed test. */
function picked(row: Parameters<typeof pickDiscoveryFields>[0]) {
  const result = pickDiscoveryFields(row);
  if (!result.ok) throw new Error(result.reason);
  return result.fields;
}

describe("pickDiscoveryFields: a full Reference Solutions row", () => {
  it("privacy: discovery sends only the six fields", () => {
    const record = fullRsRecord();
    const normalized = record.normalized;
    // The row really holds all of these, so the test would catch a leak.
    expect(normalized.phone).toMatchObject({ known: true, value: "(602) 555-0101" });
    expect(normalized.recordId).toBe("900012345");
    expect(normalized.address).toMatchObject({ known: true, value: "100 Example Way" });
    expect(normalized.zip).toMatchObject({ known: true, value: "85001" });
    expect(normalized.naicsDescription).toMatchObject({ known: true, value: "Structural Metal Fabrication" });
    expect(normalized.otherExecutives).toHaveLength(3);
    expect(normalized.employees).toMatchObject({ known: true, count: 25 });

    const fields = picked({ record });
    expect(Object.keys(fields).sort()).toEqual(SIX_KEYS);
    expect(fields).toStrictEqual({
      company: "Synthetic Fixture Co 001",
      city: "Phoenix",
      state: "AZ",
      website: "https://www.synthetic-fixture.example",
      contactName: "Demo Person 001",
      contactTitle: "Owner",
    });
    expect(discoveryInputSchema.parse(fields)).toEqual(fields);

    const json = JSON.stringify(fields);
    const forbidden = [
      "(602) 555-0101",
      "602",
      "555-0101",
      "900012345",
      "100 Example Way",
      "85001",
      "Structural Metal Fabrication",
      "Fabrication",
      "20 to 49",
      "25",
      ...normalized.otherExecutives.flatMap(({ name, title }) => [name, title]).filter((text) => text !== null),
    ];
    // Exec 01's title, Exec 02's and Exec 03's: none of them is the main contact's.
    expect(forbidden).toEqual(expect.arrayContaining(["Other Exec 01", "Vice President", "Treasurer", "Secretary"]));
    for (const text of forbidden) expect(json, text).not.toContain(text);
  });

  it("privacy: discovery reads only the six fields of the record", () => {
    const read = new Set<string | symbol>();
    const normalized = new Proxy(fullRsRecord().normalized, {
      get(target, key, receiver) {
        read.add(key);
        return Reflect.get(target, key, receiver);
      },
    });
    picked({ record: { normalized } });
    expect([...read].sort()).toEqual(["city", "company", "name", "state", "title", "website"]);
  });

  it("privacy: an invented row of the full 396-column layout sends only its six fields", async () => {
    const { grouping } = await importRows(rsSheet(RS_CONTACT_ROWS));
    const business3 = grouping.records.find((record) => record.normalized.company.known && record.normalized.company.value === "Test Company 03");
    if (!business3) throw new Error("Test Company 03 is missing");
    const fields = picked({ record: business3 });
    expect(fields).toStrictEqual({
      company: "Test Company 03",
      city: "Tempe",
      state: "AZ",
      website: "https://www.test-company-03.invalid",
      contactName: "Test Person 03",
      contactTitle: "Operations Manager",
    });
    const json = JSON.stringify(fields);
    for (const text of ["(602) 555-0103", "TST-9003", "300 Test Street", "85281", "Invented NAICS Freight Text", "Executive 03", "Treasurer", "Logistics", "40"]) {
      expect(json, text).not.toContain(text);
    }
  });
});

describe("pickDiscoveryFields: other rows", () => {
  it("a synthetic-layout row (no website column) gives website null and the rest filled", async () => {
    const { grouping } = await importRows(syntheticSheet([syntheticRow(1)]));
    const [record] = grouping.records;
    expect(record.normalized.email).toMatchObject({ known: true, value: "person01@example.invalid" });
    const fields = picked({ record });
    expect(fields).toStrictEqual({
      company: "Test Company 01",
      city: "Phoenix",
      state: "AZ",
      website: null,
      contactName: "Test Person 01",
      contactTitle: "Owner",
    });
    const json = JSON.stringify(fields);
    for (const text of ["person01@example.invalid", "@", "TST-0001", "Fabrication", "25"]) expect(json, text).not.toContain(text);
  });

  it.each([
    ["no company", blank],
    ["a blank company", { known: false, reason: "blank", original: "   " } as const],
    ["a company that is only a web address", category("www.test-company.example")],
  ])("%s gives the reason, not fields", (_, company) => {
    expect(pickDiscoveryFields(rsWith({ company }))).toEqual({ ok: false, reason: FIELDS_TEXT.noCompany });
  });

  it("a title holding an email becomes null", () => {
    expect(picked(rsWith({ title: category("Owner (demo.person@synthetic-fixture.example)") })).contactTitle).toBeNull();
  });

  it("a name holding a phone number becomes null", () => {
    expect(picked(rsWith({ name: known("Demo Person 602 555 0101") })).contactName).toBeNull();
  });

  it("a date or a phone number in the notes drops the notes, never the name", () => {
    const cell = "Dana Ruiz and Omar Webb, owners (Ruiz: operations; Webb: VP, sales). Both since the news of 2026-02-01";
    expect(picked(rsWith({ name: known(cell), title: blank }))).toMatchObject({ contactName: "Dana Ruiz", contactTitle: "owners" });
    const phone = picked(rsWith({ name: known("Dana Ruiz, Owner, 602 555 0101"), title: blank }));
    expect(phone).toMatchObject({ contactName: "Dana Ruiz", contactTitle: null });
  });

  it("unknown values become null", () => {
    const fields = picked(rsWith({ city: blank, state: blank, name: blank, title: blank, website: blank }));
    expect(fields).toStrictEqual({ company: "Synthetic Fixture Co 001", city: null, state: null, website: null, contactName: null, contactTitle: null });
    expect(discoveryInputSchema.safeParse(fields).success).toBe(true);
  });

  it("a website is reduced to https://host", () => {
    expect(picked(rsWith({ website: known("HTTP://WWW.Example.com/about?x=1#y") })).website).toBe("https://www.example.com");
  });

  it.each([
    "ftp://x.example",
    "https://user:pw@x.example",
    "https://x.example:8080",
    "http://10.0.0.1",
    "http://2130706433",
    "http://[::1]",
    "http://localhost",
    "https://intranet",
  ])("the website %s becomes null and the row can still be researched", (value) => {
    const result = pickDiscoveryFields(rsWith({ website: known(value) }));
    expect(result).toMatchObject({ ok: true, fields: { website: null, company: "Synthetic Fixture Co 001" } });
  });

  it("a 300-character company is cut to 120", () => {
    const company = picked(rsWith({ company: category("Long Company ".repeat(24)) })).company;
    expect("Long Company ".repeat(24)).toHaveLength(312);
    expect(company.length).toBeLessThanOrEqual(120);
    expect(company).toBe("Long Company ".repeat(24).slice(0, 120).trimEnd());
    expect(discoveryInputSchema.safeParse(picked(rsWith({ company: category("x".repeat(300)) }))).success).toBe(true);
  });
});

describe("pickDiscoveryFields: the samples", () => {
  it.each([
    ["the synthetic sample", SAMPLE_PATH],
    ["the Reference Solutions sample", RS_SAMPLE_PATH],
  ])("every record of %s gives fields that pass discoveryInputSchema", async (_, path) => {
    const { grouping } = await importWorkbook(toArrayBuffer(readFileSync(path)));
    expect(grouping.records.length).toBeGreaterThan(0);
    for (const record of grouping.records) {
      const result = pickDiscoveryFields({ record });
      if (!result.ok) continue;
      expect(discoveryInputSchema.safeParse(result.fields).success, record.normalized.recordId).toBe(true);
    }
  });
});
