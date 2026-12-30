import { describe, expect, it } from "vitest";
import { DISCOVERY_LIMITS } from "./limits";
import {
  contactRouteSchema,
  DISCOVER_ERROR_CODES,
  discoverLineSchema,
  discoveryInputSchema,
  EVIDENCE_LABEL_WORDS,
  EVIDENCE_LABELS,
  evidenceSchema,
  normalizeWebsite,
  PATHWAY_STATUS_WORDS,
  PATHWAY_STATUSES,
  RESEARCH_STAGE_WORDS,
  RESEARCH_STAGES,
  resultEnvelopeSchema,
  ROUTE_SCOPE_WORDS,
  ROUTE_SCOPES,
  ROUTE_TYPE_WORDS,
  ROUTE_TYPES,
  ROUTE_VALUE_KINDS,
  searchTraceEntrySchema,
  TARGET_STATUS_WORDS,
  TARGET_STATUSES,
  type ContactRoute,
  type DiscoveryInput,
  type Evidence,
  type ResultEnvelope,
  type SearchTraceEntry,
  type TargetStatus,
} from "./schema";

// Invented values only (`.example` domains), never a real business or person.

const INPUT: DiscoveryInput = {
  company: "Test Company 01",
  city: "Phoenix",
  state: "AZ",
  website: "https://test-company-01.example",
  contactName: "Test Person 01",
  contactTitle: "Owner",
};

const EVIDENCE: Evidence = {
  evidenceId: "ev-1",
  sourceTitle: "Contact us | Test Company 01",
  url: "https://test-company-01.example/contact",
  publishedDate: "unknown",
  accessedAt: "2026-12-15T10:00:00Z",
  proves: ["address", "role"],
  context: "Questions? Write to the owner, Test Person 01, at person01@test-company-01.example.",
  party: "first",
  conflictNote: null,
};

const ROUTE: ContactRoute = {
  routeId: "rt-1",
  routeType: "intended_named",
  value: "person01@test-company-01.example",
  recipientName: "Test Person 01",
  recipientRole: "Owner",
  scope: "local",
  evidenceLabel: "officially_published",
  evidenceIds: ["ev-1"],
  dateNote: null,
  nextAction: "Write to Test Person 01 at this address.",
};

const TRACE: SearchTraceEntry = {
  stage: "website",
  query: null,
  url: "https://test-company-01.example/contact",
  outcome: "email_found",
  accessLimit: null,
  retries: 0,
  searchesSoFar: 0,
  pagesSoFar: 1,
  reason: null,
  model: "gpt-5.4-mini",
  promptVersion: "discovery-1",
};

const RESULT: ResultEnvelope = {
  targetStatus: "accepted",
  pathwayStatus: "accepted_email",
  primaryRouteId: "rt-1",
  otherRouteIds: [],
  leadIds: [],
  routes: [ROUTE],
  evidence: [EVIDENCE],
  trace: [TRACE],
  reasonForStop: "target_accepted",
  limitsHit: [],
  explanation: "The owner's email is published on the company's own contact page.",
  costUsd: 0.014,
  model: "gpt-5.4-mini",
  promptVersion: "discovery-1",
};

/** The websites that must never be researched (the ticket's list). */
const BAD_WEBSITES = [
  "ftp://x.example",
  "https://user:pw@x.example",
  "https://x.example:8080",
  "http://10.0.0.1",
  "http://2130706433",
  "http://[::1]",
  "http://localhost",
  "https://intranet",
];

describe("normalizeWebsite", () => {
  it.each([
    ["HTTP://WWW.Example.com/about?x=1#y", "https://www.example.com"],
    ["example.com", "https://example.com"],
    ["www.test-company-03.invalid", "https://www.test-company-03.invalid"],
    ["  https://Example.com/  ", "https://example.com"],
    ["http://example.com:80/path", "https://example.com"],
    ["http://example.com:443", "https://example.com"],
    ["https://example.com.", "https://example.com"],
    ["https://bücher.example/x", "https://xn--bcher-kva.example"],
  ])("%s gives %s", (value, expected) => {
    expect(normalizeWebsite(value)).toBe(expected);
  });

  it.each([
    ...BAD_WEBSITES,
    "http://0x7f000001",
    "http://127.1",
    "http://[fe80::1]",
    "https://printer.local",
    "https://db.internal",
    "https://app.localhost",
    "localhost.",
    "file:///etc/passwd",
    "javascript:alert(1)",
    "mailto:jane@acme.example",
    "jane@acme.example",
    "602-555-0101",
    "www.example .com",
    "",
    "   ",
  ])("%s gives null", (value) => {
    expect(normalizeWebsite(value)).toBeNull();
  });

  it("refuses a host over 253 characters", () => {
    const label = "a".repeat(60);
    // 4 labels: 251 characters, allowed. 5 labels: 312, refused.
    expect(normalizeWebsite(`${label}.${label}.${label}.${label}.example`)).not.toBeNull();
    expect(normalizeWebsite(`${label}.${label}.${label}.${label}.${label}.example`)).toBeNull();
  });
});

describe("a valid example of each shape parses", () => {
  it.each([
    ["discoveryInputSchema", discoveryInputSchema, INPUT],
    ["evidenceSchema", evidenceSchema, EVIDENCE],
    ["contactRouteSchema", contactRouteSchema, ROUTE],
    ["searchTraceEntrySchema", searchTraceEntrySchema, TRACE],
    ["resultEnvelopeSchema", resultEnvelopeSchema, RESULT],
  ] as const)("%s", (_, schema, value) => {
    expect(schema.parse(value)).toEqual(value);
  });

  it("the input with only a company", () => {
    const only = { company: "Test Company 01", city: null, state: null, website: null, contactName: null, contactTitle: null };
    expect(discoveryInputSchema.safeParse(only).success).toBe(true);
  });
});

describe("every schema refuses an extra key", () => {
  it.each([
    ["discoveryInputSchema", discoveryInputSchema, { ...INPUT, phone: "(602) 555-0101" }],
    ["evidenceSchema", evidenceSchema, { ...EVIDENCE, html: "<p>page</p>" }],
    ["contactRouteSchema", contactRouteSchema, { ...ROUTE, confidence: "high" }],
    ["searchTraceEntrySchema", searchTraceEntrySchema, { ...TRACE, page: "text" }],
    ["resultEnvelopeSchema", resultEnvelopeSchema, { ...RESULT, recordId: "SYN-0001" }],
    ["resultEnvelopeSchema, in a route", resultEnvelopeSchema, { ...RESULT, routes: [{ ...ROUTE, extra: 1 }] }],
    ["resultEnvelopeSchema, in the evidence", resultEnvelopeSchema, { ...RESULT, evidence: [{ ...EVIDENCE, extra: 1 }] }],
    ["resultEnvelopeSchema, in the trace", resultEnvelopeSchema, { ...RESULT, trace: [{ ...TRACE, extra: 1 }] }],
  ] as const)("%s", (_, schema, value) => {
    expect(schema.safeParse(value).success).toBe(false);
  });
});

describe("discoveryInputSchema", () => {
  const refuses = (changes: Record<string, unknown>) =>
    expect(discoveryInputSchema.safeParse({ ...INPUT, ...changes }).success).toBe(false);

  it.each(BAD_WEBSITES)("refuses the website %s", (website) => refuses({ website }));

  it.each(["example.com", "http://example.com", "https://example.com/", "https://Example.com", "https://example.com/about"])(
    "refuses the non-canonical website %s",
    (website) => refuses({ website }),
  );

  it("refuses a record ID key", () => refuses({ recordId: "SYN-0001" }));

  it("requires a company of 1 to 120 characters", () => {
    refuses({ company: "" });
    refuses({ company: "   " });
    refuses({ company: null });
    refuses({ company: "x".repeat(DISCOVERY_LIMITS.sizes.fieldChars + 1) });
    expect(discoveryInputSchema.safeParse({ ...INPUT, company: "x".repeat(120) }).success).toBe(true);
  });

  it.each(["city", "state", "contactName", "contactTitle"])("caps %s at 120 characters", (field) => {
    refuses({ [field]: "x".repeat(121) });
  });

  it.each([
    ["contactTitle", "Owner, person01@test-company-01.example"],
    ["contactName", "Test Person 602 555 0101"],
    ["city", "www.phoenix.example"],
    ["company", "https://test-company-01.example"],
  ])("refuses %s holding contact data", (field, value) => refuses({ [field]: value }));

  it("needs every key, with null for a missing value", () => {
    const withoutWebsite: Partial<DiscoveryInput> = { ...INPUT };
    delete withoutWebsite.website;
    expect(discoveryInputSchema.safeParse(withoutWebsite).success).toBe(false);
  });
});

describe("evidenceSchema", () => {
  const parses = (changes: Partial<Record<keyof Evidence, unknown>>) => evidenceSchema.safeParse({ ...EVIDENCE, ...changes }).success;

  it("takes a published date or unknown, and an ISO date and time", () => {
    expect(parses({ publishedDate: "2026-11-30" })).toBe(true);
    expect(parses({ publishedDate: "2026-13-01" })).toBe(false);
    expect(parses({ publishedDate: "last year" })).toBe(false);
    expect(parses({ accessedAt: "2026-12-15" })).toBe(false);
  });

  it("needs a non-empty list of different proofs", () => {
    expect(parses({ proves: [] })).toBe(false);
    expect(parses({ proves: ["role", "role"] })).toBe(false);
    expect(parses({ proves: ["phone"] })).toBe(false);
  });

  it("needs a public http(s) page address", () => {
    expect(parses({ url: "http://test-company-01.example/team" })).toBe(true);
    expect(parses({ url: "ftp://test-company-01.example/team" })).toBe(false);
    expect(parses({ url: "test-company-01.example/team" })).toBe(false);
    expect(parses({ url: "http://10.0.0.1/team" })).toBe(false);
  });

  it("caps the page excerpt", () => {
    expect(parses({ context: "x".repeat(DISCOVERY_LIMITS.sizes.contextChars) })).toBe(true);
    expect(parses({ context: "x".repeat(DISCOVERY_LIMITS.sizes.contextChars + 1) })).toBe(false);
  });
});

describe("contactRouteSchema", () => {
  const parses = (changes: Partial<ContactRoute>) => contactRouteSchema.safeParse({ ...ROUTE, ...changes }).success;

  it("refuses an email route holding an address", () => {
    expect(parses({ routeType: "general", value: "https://test-company-01.example/contact" })).toBe(false);
  });

  it("refuses a form route holding an email", () => {
    expect(parses({ routeType: "form", value: "info@test-company-01.example" })).toBe(false);
  });

  it("refuses a phone route holding text", () => {
    expect(parses({ routeType: "phone", value: "call the front desk" })).toBe(false);
    expect(parses({ routeType: "phone", value: "555-01" })).toBe(false);
  });

  it("takes each kind of value in its own route type", () => {
    expect(parses({ routeType: "general", value: "info@test-company-01.example" })).toBe(true);
    expect(parses({ routeType: "form", value: "https://test-company-01.example/contact" })).toBe(true);
    expect(parses({ routeType: "named_link", value: "https://test-company-01.example/team/person-01" })).toBe(true);
    expect(parses({ routeType: "phone", value: "+1 (602) 555-0101" })).toBe(true);
  });

  it("needs https for a form or a named contact page", () => {
    expect(parses({ routeType: "form", value: "http://test-company-01.example/contact" })).toBe(false);
  });

  it("needs at least one evidence ID, each once", () => {
    expect(parses({ evidenceIds: [] })).toBe(false);
    expect(parses({ evidenceIds: ["ev-1", "ev-1"] })).toBe(false);
  });

  it("every route type has a value kind", () => {
    expect(Object.keys(ROUTE_VALUE_KINDS).sort()).toEqual([...ROUTE_TYPES].sort());
  });
});

describe("searchTraceEntrySchema", () => {
  const parses = (changes: Partial<Record<keyof SearchTraceEntry, unknown>>) =>
    searchTraceEntrySchema.safeParse({ ...TRACE, ...changes }).success;

  it("takes a search with its exact query, unchanged", () => {
    const query = ' "Test Person 01" "test-company-01.example"';
    const entry = { ...TRACE, stage: "email_trail", query, url: null, outcome: "no_email", searchesSoFar: 1 };
    expect(searchTraceEntrySchema.parse(entry).query).toBe(query);
  });

  it("needs a query or a page", () => {
    expect(parses({ query: null, url: null })).toBe(false);
  });

  it("pairs an access limit with the access_limited outcome", () => {
    expect(parses({ outcome: "access_limited", accessLimit: "robots" })).toBe(true);
    expect(parses({ outcome: "access_limited", accessLimit: null })).toBe(false);
    expect(parses({ outcome: "no_email", accessLimit: "robots" })).toBe(false);
  });

  it("counts are whole numbers from 0, within the budget", () => {
    expect(parses({ retries: -1 })).toBe(false);
    expect(parses({ pagesSoFar: 1.5 })).toBe(false);
    const { namedSearches, nextBestSearches, namedPages, nextBestPages } = DISCOVERY_LIMITS.research;
    expect(parses({ searchesSoFar: namedSearches + nextBestSearches })).toBe(true);
    expect(parses({ searchesSoFar: namedSearches + nextBestSearches + 1 })).toBe(false);
    expect(parses({ pagesSoFar: namedPages + nextBestPages + 1 })).toBe(false);
  });
});

describe("resultEnvelopeSchema", () => {
  const parses = (changes: Partial<ResultEnvelope>) => resultEnvelopeSchema.safeParse({ ...RESULT, ...changes }).success;
  const SECOND_ROUTE: ContactRoute = { ...ROUTE, routeId: "rt-2", routeType: "general", value: "info@test-company-01.example" };

  it("refuses an unknown primaryRouteId", () => {
    expect(parses({ primaryRouteId: "rt-9" })).toBe(false);
  });

  it("refuses unknown IDs in otherRouteIds and leadIds", () => {
    expect(parses({ otherRouteIds: ["rt-9"] })).toBe(false);
    expect(parses({ leadIds: ["rt-9"] })).toBe(false);
    expect(parses({ routes: [ROUTE, SECOND_ROUTE], otherRouteIds: ["rt-2"], leadIds: ["rt-2"] })).toBe(true);
  });

  it("refuses an unknown evidence ID in a route", () => {
    expect(parses({ routes: [{ ...ROUTE, evidenceIds: ["ev-1", "ev-9"] }] })).toBe(false);
  });

  it("refuses duplicate IDs", () => {
    expect(parses({ routes: [ROUTE, { ...SECOND_ROUTE, routeId: "rt-1" }] })).toBe(false);
    expect(parses({ evidence: [EVIDENCE, { ...EVIDENCE }] })).toBe(false);
    expect(parses({ routes: [ROUTE, SECOND_ROUTE], otherRouteIds: ["rt-2", "rt-2"] })).toBe(false);
    expect(parses({ routes: [ROUTE, SECOND_ROUTE], leadIds: ["rt-2", "rt-2"] })).toBe(false);
  });

  it("refuses a negative, infinite or missing number cost", () => {
    expect(parses({ costUsd: 0 })).toBe(true);
    expect(parses({ costUsd: -0.01 })).toBe(false);
    expect(parses({ costUsd: Infinity })).toBe(false);
    expect(parses({ costUsd: Number.NaN })).toBe(false);
  });

  it("takes no route at all", () => {
    const none = { ...RESULT, targetStatus: "not_established", pathwayStatus: "none_established", primaryRouteId: null, routes: [], evidence: [] };
    expect(resultEnvelopeSchema.safeParse(none).success).toBe(true);
  });

  it("caps the lists", () => {
    const { routesPerBusiness, traceEntriesPerBusiness } = DISCOVERY_LIMITS.sizes;
    const routes = Array.from({ length: routesPerBusiness + 1 }, (_, n) => ({ ...ROUTE, routeId: `rt-${n}` }));
    expect(parses({ routes, primaryRouteId: null })).toBe(false);
    expect(parses({ trace: Array.from({ length: traceEntriesPerBusiness + 1 }, () => TRACE) })).toBe(false);
    expect(parses({ limitsHit: ["time", "time"] })).toBe(false);
  });
});

describe("the word lists", () => {
  // Written out from the roadmap (#134, section 5), not copied from schema.ts.
  it("evidence labels use the roadmap's words exactly", () => {
    expect(Object.values(EVIDENCE_LABEL_WORDS)).toEqual([
      "officially published",
      "independently corroborated",
      "published, not fully corroborated",
      "historical",
      "conflicting/unresolved",
    ]);
  });

  it("target statuses use the roadmap's words exactly", () => {
    expect(Object.values(TARGET_STATUS_WORDS)).toEqual([
      "accepted",
      "not established after the full search",
      "unresolved at the limit",
      "not every step got an answer",
      "not searched",
    ]);
  });

  it("pathway statuses use the roadmap's words exactly", () => {
    expect(Object.values(PATHWAY_STATUS_WORDS)).toEqual([
      "accepted email",
      "qualified email lead only",
      "other appropriate route",
      "none established",
    ]);
  });

  it.each([
    ["EVIDENCE_LABELS", EVIDENCE_LABELS, EVIDENCE_LABEL_WORDS],
    ["TARGET_STATUSES", TARGET_STATUSES, TARGET_STATUS_WORDS],
    ["PATHWAY_STATUSES", PATHWAY_STATUSES, PATHWAY_STATUS_WORDS],
    ["ROUTE_TYPES", ROUTE_TYPES, ROUTE_TYPE_WORDS],
    ["ROUTE_SCOPES", ROUTE_SCOPES, ROUTE_SCOPE_WORDS],
    ["RESEARCH_STAGES", RESEARCH_STAGES, RESEARCH_STAGE_WORDS],
  ] as const)("%s has words for every value, in order, and nothing else", (_, values, words) => {
    expect(Object.keys(words)).toEqual([...values]);
    for (const text of Object.values(words)) expect(text.trim()).not.toBe("");
    expect(Object.isFrozen(words)).toBe(true);
  });

  it("machine values are short lowercase words", () => {
    for (const value of [...EVIDENCE_LABELS, ...TARGET_STATUSES, ...PATHWAY_STATUSES, ...ROUTE_TYPES, ...ROUTE_SCOPES, ...RESEARCH_STAGES]) {
      expect(value).toMatch(/^[a-z_]{2,40}$/);
    }
  });

  it("the research stages are the roadmap's six, in order", () => {
    expect(Object.values(RESEARCH_STAGE_WORDS)).toEqual([
      "company website",
      "email trail",
      "business profiles",
      "professional ecosystem",
      "public records",
      "historical sources",
    ]);
  });
});

// Compile-time check (`npm run typecheck`): the words map has exactly one key per value, so a
// new status without its words can't be used where the full map is expected.
// @ts-expect-error A status with no words is not covered by TARGET_STATUS_WORDS.
const _missingWords: Record<TargetStatus | "new_status", string> = TARGET_STATUS_WORDS;
void _missingWords;

describe("discoverLineSchema (TR-65)", () => {
  const parses = (line: unknown) => discoverLineSchema.safeParse(line).success;

  it("takes a progress line for each step, out of 6", () => {
    RESEARCH_STAGES.forEach((stage, index) => expect(parses({ type: "progress", step: index + 1, of: 6, stage })).toBe(true));
    expect(parses({ type: "progress", step: 0, of: 6, stage: "website" })).toBe(false);
    expect(parses({ type: "progress", step: 7, of: 6, stage: "website" })).toBe(false);
    expect(parses({ type: "progress", step: 1, of: 5, stage: "website" })).toBe(false);
    expect(parses({ type: "progress", step: 1, of: 6, stage: "next_best" })).toBe(false);
  });

  it("takes a result line only with a valid envelope", () => {
    expect(parses({ type: "result", result: RESULT })).toBe(true);
    expect(parses({ type: "result", result: { ...RESULT, primaryRouteId: "rt-9" } })).toBe(false);
  });

  it("takes an error line only with a known code and a message", () => {
    for (const code of DISCOVER_ERROR_CODES) expect(parses({ type: "error", code, message: "Try again." })).toBe(true);
    expect(parses({ type: "error", code: "boom", message: "Try again." })).toBe(false);
    expect(parses({ type: "error", code: "server_error", message: "" })).toBe(false);
  });

  it("refuses an unknown type and an extra key", () => {
    expect(parses({ type: "done" })).toBe(false);
    expect(parses({ type: "progress", step: 1, of: 6, stage: "website", query: "x" })).toBe(false);
    expect(parses({ type: "result", result: RESULT, recordId: "r-1" })).toBe(false);
  });
});
