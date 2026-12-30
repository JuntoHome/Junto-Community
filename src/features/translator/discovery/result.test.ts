import { readdirSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { createFakeWeb, FAKE_WEB_NOW, loadWebWorld } from "../__fixtures__/fake-web";
import { DISCOVERY_LIMITS } from "./limits";
import { findNextBestOption, type NextBestOption } from "./next-best-option";
import { researchBusiness, type NamedResearch, type ResearchDeps } from "./research";
import { buildResultEnvelope, RESULT_TEXT } from "./result";
import { resultEnvelopeSchema } from "./schema";
import type { ResultEnvelope } from "./types";

/** The result envelope for one business (TR-64). */

const { sizes } = DISCOVERY_LIMITS;
const MODEL = "gpt-5.4-mini";
const WORLDS = readdirSync(new URL("../__fixtures__/web/", import.meta.url))
  .filter((file) => file.endsWith(".json"))
  .map((file) => file.replace(/\.json$/, ""))
  .sort();

type Options = {
  /** Lower limits for named research. */
  named?: ResearchDeps["limits"];
  /** Lower limits for the Next Best Option. */
  nextBest?: ResearchDeps["limits"];
  /** A change to named research's outcome before the rest runs. */
  change?: (named: NamedResearch) => NamedResearch;
};

/** Named research, the Next Best Option and the envelope for one world. */
async function envelopeFor(name: string, options: Options = {}): Promise<{ named: NamedResearch; nextBest: NextBestOption; envelope: ResultEnvelope }> {
  const world = loadWebWorld(name);
  const web = createFakeWeb(world);
  const deps = (limits: ResearchDeps["limits"]): ResearchDeps => ({
    webSearch: web.webSearch,
    fetchPage: web.fetchPage,
    now: () => FAKE_WEB_NOW,
    model: MODEL,
    wait: async () => {},
    limits,
  });
  const named = (options.change ?? ((found) => found))(await researchBusiness(world.business, deps(options.named)));
  const nextBest = await findNextBestOption(world.business, named, deps(options.nextBest));
  const envelope = buildResultEnvelope(named, nextBest, { input: world.business, now: FAKE_WEB_NOW });
  return { named, nextBest, envelope };
}

const routeById = (envelope: ResultEnvelope, id: string | null) => envelope.routes.find((route) => route.routeId === id);

describe("buildResultEnvelope: every world", () => {
  it.each(WORLDS)("passes the envelope schema and keeps its rules (%s)", async (name) => {
    const { named, nextBest, envelope } = await envelopeFor(name);
    expect(resultEnvelopeSchema.safeParse(envelope).success).toBe(true);
    // The person's status and the stop reason are named research's, never changed.
    expect(envelope.targetStatus).toBe(named.targetStatus);
    expect(envelope.reasonForStop).toBe(named.reasonForStop);
    // Routes and leads are kept apart, and every route is in exactly one list.
    const listed = [envelope.primaryRouteId, ...envelope.otherRouteIds, ...envelope.leadIds].filter((id) => id !== null);
    expect([...listed].sort()).toEqual(envelope.routes.map((route) => route.routeId).sort());
    for (const id of envelope.leadIds) expect(id).not.toBe(envelope.primaryRouteId);
    // The trace is named research's, then the Next Best Option's; the cost is both.
    expect(envelope.trace).toEqual([...named.trace, ...nextBest.trace]);
    expect(envelope.costUsd).toBeCloseTo(named.costUsd + nextBest.costUsd, 10);
    expect(envelope.routes.length).toBeLessThanOrEqual(sizes.routesPerBusiness);
    expect(envelope.evidence.length).toBeLessThanOrEqual(sizes.evidencePerBusiness);
  });

  it.each(WORLDS)("gives the same envelope for the same input (%s)", async (name) => {
    const first = await envelopeFor(name);
    const second = await envelopeFor(name);
    expect(second.envelope).toEqual(first.envelope);
  });
});

describe("buildResultEnvelope: the primary route and the pathway", () => {
  it("makes the person's accepted address primary, other inboxes the other routes (T01)", async () => {
    const { envelope } = await envelopeFor("t01-official-email");
    expect(envelope).toMatchObject({ targetStatus: "accepted", pathwayStatus: "accepted_email", otherRouteIds: ["route-2"], leadIds: [] });
    expect(routeById(envelope, envelope.primaryRouteId)).toMatchObject({
      routeType: "intended_named",
      value: "dana@saguaro-metal.example",
      recipientName: "Dana Ruiz",
      recipientRole: "Owner",
      evidenceLabel: "officially_published",
      nextAction: RESULT_TEXT.nextAction.target,
    });
    expect(routeById(envelope, "route-2")).toMatchObject({ routeType: "general", value: "info@saguaro-metal.example" });
  });

  it("makes an inbox primary when the person's email wasn't found: accepted_email, target unchanged (T02)", async () => {
    const { envelope } = await envelopeFor("t02-general-inbox");
    expect(envelope).toMatchObject({ targetStatus: "not_established", pathwayStatus: "accepted_email", primaryRouteId: "route-1", otherRouteIds: [], leadIds: [] });
    expect(envelope.routes[0]).toMatchObject({ routeType: "general", scope: "firm", recipientName: null, evidenceIds: ["ev-1"] });
    expect(envelope.evidence[0]).toMatchObject({ evidenceId: "ev-1", party: "first", accessedAt: FAKE_WEB_NOW });
  });

  it("names the department an inbox is for (T03)", async () => {
    const { envelope } = await envelopeFor("t03-domain-only");
    expect(envelope.routes[0]).toMatchObject({ routeType: "department", value: "sales@mesquite-print.example", nextAction: RESULT_TEXT.nextAction.department("sales") });
  });

  it("puts the local branch first and the head office after it, with their scopes (T06)", async () => {
    const { envelope } = await envelopeFor("t06-chain-branch");
    expect(envelope.routes.map((route) => [route.routeType, route.scope])).toEqual([
      ["branch", "local"],
      ["corporate", "corporate"],
    ]);
    expect(envelope).toMatchObject({ primaryRouteId: "route-1", otherRouteIds: ["route-2"] });
  });

  it("gives other_route when only a phone is established (T11)", async () => {
    const { envelope } = await envelopeFor("t11-access-limited");
    expect(envelope).toMatchObject({ targetStatus: "not_established", pathwayStatus: "other_route", primaryRouteId: "route-1" });
    expect(envelope.routes[0]).toMatchObject({ routeType: "phone", value: "(602) 555-0142", nextAction: RESULT_TEXT.nextAction.phone });
  });

  it("keeps a lead apart and never makes it primary (T07)", async () => {
    const { envelope } = await envelopeFor("t07-historical-listings");
    expect(envelope).toMatchObject({ pathwayStatus: "qualified_lead_only", primaryRouteId: null, otherRouteIds: [], leadIds: ["route-1"] });
    expect(envelope.routes[0]).toMatchObject({ routeType: "intended_named", nextAction: RESULT_TEXT.nextAction.lead });
  });

  it("keeps the person's conflicting address as a lead, with the conflict shown, and the branch as primary (T13)", async () => {
    const { envelope } = await envelopeFor("t13-conflicting-role");
    expect(envelope).toMatchObject({ pathwayStatus: "accepted_email", primaryRouteId: "route-1", leadIds: ["route-2"] });
    const lead = routeById(envelope, "route-2");
    expect(lead).toMatchObject({ routeType: "intended_named", recipientName: "Ellen Park", evidenceLabel: "conflicting_unresolved", nextAction: RESULT_TEXT.nextAction.leadConflict });
    const notes = envelope.evidence.filter((item) => lead?.evidenceIds.includes(item.evidenceId)).map((item) => item.conflictNote);
    expect(notes).toContain(RESULT_TEXT.roleDiffers);
  });

  it("gives none_established when nothing is found (T12)", async () => {
    const { envelope } = await envelopeFor("t12-limits-and-failures");
    expect(envelope).toMatchObject({ pathwayStatus: "none_established", primaryRouteId: null, otherRouteIds: [], leadIds: [], routes: [], evidence: [] });
  });

  it("never puts another person in the contact's place (T05)", async () => {
    const { envelope } = await envelopeFor("t05-alternate-manager");
    expect(envelope.routes).toEqual([
      expect.objectContaining({ routeType: "alternative_named", recipientName: "Ray Kim", recipientRole: "Practice Manager", nextAction: RESULT_TEXT.nextAction.alternative_named }),
    ]);
    expect(envelope.explanation).toContain("Ellen Brooks");
  });

  it("caps the routes and the evidence", async () => {
    const { envelope } = await envelopeFor("t02-general-inbox", {
      change: (named) => {
        const [inbox] = named.addresses;
        const many = Array.from({ length: sizes.routesPerBusiness + 5 }, (_, index) => ({
          ...inbox,
          email: `info${index}@cholla-freight.example`,
          sources: Array.from({ length: 6 }, () => inbox.sources).flat(),
        }));
        return { ...named, addresses: many };
      },
    });
    expect(envelope.routes).toHaveLength(sizes.routesPerBusiness);
    expect(envelope.evidence).toHaveLength(sizes.evidencePerBusiness);
    // Every route keeps at least its first page.
    for (const route of envelope.routes) expect(route.evidenceIds.length).toBeGreaterThan(0);
  });
});

describe("buildResultEnvelope: the explanation", () => {
  it("found: one sentence (T01)", async () => {
    const { envelope } = await envelopeFor("t01-official-email");
    expect(envelope.explanation).toBe(RESULT_TEXT.found.officially_published("Dana Ruiz"));
  });

  it("next best: not found, then the route (T02)", async () => {
    const { envelope } = await envelopeFor("t02-general-inbox");
    expect(envelope.explanation).toBe(`${RESULT_TEXT.notFound("Marcus Webb")} ${RESULT_TEXT.nextBest.general}`);
  });

  it("no name in the row (T03)", async () => {
    const { envelope } = await envelopeFor("t03-domain-only");
    expect(envelope.explanation).toBe(`${RESULT_TEXT.noName} ${RESULT_TEXT.nextBest.department}`);
  });

  it("an address no page showed is said, not offered (T08)", async () => {
    const { envelope } = await envelopeFor("t08-snippet-only");
    expect(envelope.explanation).toBe(`${RESULT_TEXT.notFound("Tom Becker")} ${RESULT_TEXT.unconfirmed} ${RESULT_TEXT.nextBest.general}`);
  });

  it("some of the company's own pages blocked: said, and the search is complete (T11)", async () => {
    const { envelope } = await envelopeFor("t11-access-limited");
    expect(envelope.explanation).toBe(`${RESULT_TEXT.notFound("Grace Okafor")} ${RESULT_TEXT.nextBest.phone} ${RESULT_TEXT.someOwnUnread}`);
  });

  it("not found and no route, with blocked pages and failed searches (T12)", async () => {
    const { envelope } = await envelopeFor("t12-limits-and-failures");
    expect(envelope.explanation).toBe(
      `${RESULT_TEXT.notFound("Kevin Walsh")} ${RESULT_TEXT.unconfirmed} ${RESULT_TEXT.noRoute} ${RESULT_TEXT.someOwnUnread} ${RESULT_TEXT.searchesFailed(["email_trail"])}`,
    );
  });

  it("conflict (T13)", async () => {
    const { envelope } = await envelopeFor("t13-conflicting-role");
    expect(envelope.explanation).toBe(`${RESULT_TEXT.conflict("Ellen Park")} ${RESULT_TEXT.nextBest.branch}`);
  });

  it("a limit: says it isn't proof that no email exists", async () => {
    const { envelope } = await envelopeFor("t07-historical-listings", { named: { searches: 2 } });
    expect(envelope).toMatchObject({ targetStatus: "unresolved_at_limit", reasonForStop: "search_limit" });
    expect(envelope.limitsHit).toContain("searches");
    expect(envelope.explanation.endsWith(RESULT_TEXT.limit.searches)).toBe(true);
  });

  it("the Next Best Option's own limit", async () => {
    const { envelope } = await envelopeFor("t07-historical-listings", { nextBest: { searches: 1 } });
    expect(envelope).toMatchObject({ reasonForStop: "all_steps_done", limitsHit: ["searches"] });
    expect(envelope.explanation.endsWith(RESULT_TEXT.nextBestLimit)).toBe(true);
  });

  it("only leads besides the person", async () => {
    const { envelope } = await envelopeFor("t05-alternate-manager", {
      change: (named) => ({ ...named, addresses: named.addresses.map((address) => ({ ...address, sources: address.sources.map((source) => ({ ...source, rolesSeen: [] })) })) }),
    });
    expect(envelope).toMatchObject({ pathwayStatus: "qualified_lead_only", primaryRouteId: null, leadIds: ["route-1"] });
    expect(envelope.explanation).toBe(`${RESULT_TEXT.notFound("Ellen Brooks")} ${RESULT_TEXT.leadsOnly}`);
  });

  it("not searched", async () => {
    const { envelope } = await envelopeFor("t02-general-inbox", { named: { costUsd: 0 } });
    expect(envelope).toMatchObject({ targetStatus: "not_searched", pathwayStatus: "none_established", routes: [] });
    expect(envelope.explanation).toBe(RESULT_TEXT.notSearched);
  });

  it("not searched, but the website read is in another state", async () => {
    const { envelope } = await envelopeFor("t02-general-inbox", {
      named: { costUsd: 0 },
      nextBest: { costUsd: 0 },
      change: (named) => ({ ...named, siteWhereabouts: { agrees: false, otherStates: ["IL"] } }),
    });
    expect(envelope.targetStatus).toBe("not_searched");
    expect(envelope.explanation).toMatch(/^This business wasn't searched.* The website in your list may belong to another company: its addresses are in Illinois/);
  });

  it("never holds a value from a page: only the row's name and fixed text", async () => {
    for (const name of WORLDS) {
      const { envelope } = await envelopeFor(name);
      expect(envelope.explanation).not.toMatch(/@|https?:|\d{3}/);
    }
  });
});
