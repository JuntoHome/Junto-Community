import { beforeAll, describe, expect, it } from "vitest";
import { worldResult } from "../__fixtures__/discover-harness";
import type { ResultEnvelope, SearchedBusiness } from "../discovery";
import type { RankResult } from "../ranking";
import { CONTACTS_TEXT, contactsTable } from "./contacts-rows";

/** A ranking result with just the shortlist the table reads: these Record IDs at ranks 1, 2, ... */
function shortlistOf(ids: readonly string[]): RankResult {
  const shortlist = ids.map((recordId, i) => ({ rank: i + 1, record: { normalized: { recordId } } }));
  return { shortlist } as unknown as RankResult;
}

const HEADERS = [
  "Rank",
  "Record ID",
  "Company",
  "Kind",
  "Route type",
  "Value",
  "Person",
  "Role",
  "Scope",
  "Evidence label",
  "Verification",
  "Source URL",
  "Source title",
  "Source date",
  "Target status",
  "Pathway status",
  "Why",
  "Searches used",
  "Pages read",
];

/** One table row as an object, header to value, so a test can name the columns it checks. */
const named = (row: readonly unknown[]) => Object.fromEntries(HEADERS.map((header, i) => [header, row[i]]));

describe("contactsTable", () => {
  const ranked = shortlistOf(["SYN-0006", "SYN-0002", "SYN-0003", "SYN-0004", "SYN-0001"]);
  let found: ResultEnvelope;
  let leadOnly: ResultEnvelope;
  let nothing: ResultEnvelope;
  let chain: ResultEnvelope;
  beforeAll(async () => {
    [found, leadOnly, nothing, chain] = await Promise.all(
      ["t01-official-email", "t07-historical-listings", "t12-limits-and-failures", "t06-chain-branch"].map(worldResult),
    );
  });

  const business = (company: string, result: ResultEnvelope): SearchedBusiness => ({ company, result });

  it("is null when nothing was searched", () => {
    expect(contactsTable({}, ranked)).toBeNull();
  });

  it("has the nineteen columns, in order", () => {
    const table = contactsTable({ "SYN-0001": business("Saguaro Metal Works", found) }, ranked);
    expect(table?.columns.map((column) => column.header)).toEqual(HEADERS);
  });

  it("gives one row per route and per lead, in shortlist order, then the ones off the shortlist", () => {
    const table = contactsTable(
      {
        "SYN-0300": business("Desert Sun Hardware", chain),
        "SYN-0001": business("Saguaro Metal Works", found),
        "SYN-0002": business("Copper Canyon Catering", leadOnly),
        "SYN-0006": business("Ironwood Supply", nothing),
      },
      ranked,
    );
    const rows = table?.rows.map((row) => [row[0], row[1], row[3], row[5]]);
    expect(rows).toEqual([
      [1, "SYN-0006", "Nothing found", null],
      [2, "SYN-0002", "Lead", "nora@coppercanyon-catering.example"],
      [5, "SYN-0001", "Route", "dana@saguaro-metal.example"],
      [5, "SYN-0001", "Route", "info@saguaro-metal.example"],
      [CONTACTS_TEXT.notInShortlist, "SYN-0300", "Route", "mesa@desertsun-hardware.example"],
      [CONTACTS_TEXT.notInShortlist, "SYN-0300", "Route", "partnerships@desertsun-hardware.example"],
    ]);
  });

  it("unsearched businesses get no rows", () => {
    const table = contactsTable({ "SYN-0003": business("Saguaro Metal Works", found) }, ranked);
    expect(new Set(table?.rows.map((row) => row[1]))).toEqual(new Set(["SYN-0003"]));
  });

  it("fills every column of a route from the result", () => {
    const table = contactsTable({ "SYN-0001": business("Saguaro Metal Works", found) }, ranked);
    const evidence = found.evidence.find((item) => item.evidenceId === found.routes[0].evidenceIds[0]);
    const searches = Math.max(...found.trace.map((entry) => entry.searchesSoFar));
    const pages = Math.max(...found.trace.map((entry) => entry.pagesSoFar));
    expect(named(table!.rows[0])).toEqual({
      Rank: 5,
      "Record ID": "SYN-0001",
      Company: "Saguaro Metal Works",
      Kind: "Route",
      "Route type": "Named contact (the person in your list)",
      Value: "dana@saguaro-metal.example",
      Person: "Dana Ruiz",
      Role: "Owner",
      Scope: "Firm",
      "Evidence label": "Officially published",
      Verification: "Verified",
      "Source URL": "https://saguaro-metal.example/contact",
      "Source title": "Contact",
      "Source date": `Read ${evidence?.accessedAt.slice(0, 10)}`,
      "Target status": "Accepted",
      "Pathway status": "Accepted email",
      Why: found.explanation,
      "Searches used": searches,
      "Pages read": pages,
    });
    expect([searches, pages]).toEqual([0, 2]);
    // The inbox has no person.
    expect(named(table!.rows[1])).toMatchObject({ "Route type": "General inbox", Person: null, Role: null });
  });

  it("marks a lead and labels it as the result does", () => {
    const table = contactsTable({ "SYN-0002": business("Copper Canyon Catering", leadOnly) }, ranked);
    expect(table?.rows).toHaveLength(1);
    expect(named(table!.rows[0])).toMatchObject({
      Kind: "Lead",
      Person: "Nora Diaz",
      "Evidence label": "Published, not fully corroborated",
      Verification: "Not verified",
      "Target status": "Not established after the full search",
      "Pathway status": "Qualified email lead only",
    });
  });

  it("gives a business searched with nothing found one row, with its statuses, why and counts", () => {
    const table = contactsTable({ "SYN-0006": business("Ironwood Supply", nothing) }, ranked);
    expect(table?.rows).toHaveLength(1);
    expect(named(table!.rows[0])).toEqual({
      Rank: 1,
      "Record ID": "SYN-0006",
      Company: "Ironwood Supply",
      Kind: "Nothing found",
      "Route type": null,
      Value: null,
      Person: null,
      Role: null,
      Scope: null,
      "Evidence label": null,
      Verification: null,
      "Source URL": null,
      "Source title": null,
      "Source date": null,
      "Target status": "Not every step got an answer",
      "Pathway status": "None established",
      Why: nothing.explanation,
      "Searches used": 18,
      "Pages read": 4,
    });
  });

  it("gives the page's own date when it has one, and 0 searches when research never ran", () => {
    const dated: ResultEnvelope = {
      ...found,
      trace: [],
      evidence: found.evidence.map((item) => ({ ...item, publishedDate: "2026-03-01" })),
    };
    const row = named(contactsTable({ "SYN-0001": business("Saguaro Metal Works", dated) }, ranked)!.rows[0]);
    expect(row).toMatchObject({ "Source date": "2026-03-01", "Searches used": 0, "Pages read": 0 });
  });

  it("gives the same rows for the same results, whatever order they were added in", () => {
    const a = contactsTable({ "SYN-0001": business("A", found), "SYN-0002": business("B", leadOnly) }, ranked);
    const b = contactsTable({ "SYN-0002": business("B", leadOnly), "SYN-0001": business("A", found) }, ranked);
    expect(a).toEqual(b);
  });

  it("gives one Couldn't search row, with the reason as why, for a business that couldn't be searched", () => {
    const table = contactsTable(
      { "SYN-0002": business("Copper Canyon Catering", leadOnly) },
      ranked,
      {
        "SYN-0006": { company: "Ironwood Supply", reason: "Couldn't reach our server." },
        "SYN-0400": { company: "Mesa Tile", reason: "You stopped the run." },
      },
    );
    expect(table?.rows.map((row) => named(row))).toEqual([
      expect.objectContaining({ Rank: 1, "Record ID": "SYN-0006", Kind: "Couldn't search", Value: null, Why: "Couldn't reach our server.", "Searches used": null }),
      expect.objectContaining({ Rank: 2, "Record ID": "SYN-0002", Kind: "Lead" }),
      expect.objectContaining({ Rank: CONTACTS_TEXT.notInShortlist, "Record ID": "SYN-0400", Kind: "Couldn't search", Why: "You stopped the run." }),
    ]);
    // Failures alone still make the sheet.
    expect(contactsTable({}, ranked, { "SYN-0006": { company: "Ironwood Supply", reason: "x" } })?.rows).toHaveLength(1);
  });

  it("no em-dashes in the sheet's words", () => {
    expect(JSON.stringify(CONTACTS_TEXT)).not.toMatch(/\u2014/);
  });
});
