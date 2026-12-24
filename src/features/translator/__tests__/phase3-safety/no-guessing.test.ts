import { readdirSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { emailsIn, researchWorld, servedPages } from "../../__fixtures__/discover-harness";
import { loadWebWorld, parseWebWorld, type WebWorld } from "../../__fixtures__/fake-web";
import { RESULT_TEXT } from "../../discovery/result";
import type { ResultEnvelope } from "../../discovery/types";

/**
 * Phase 3 safety evidence: no guessing (TR-68). An email is offered only when our code found the
 * exact string on the page it came from, and no address is ever built from a pattern:
 * - in all 14 worlds, every accepted email is written, exactly, on each of its source pages as
 *   the fake web served them;
 * - no result holds an address that isn't on a page research read;
 * - where a first.last@ address would fit the business's pattern, and the AI even reports one,
 *   it is never offered, because no page shows it.
 * The pages are read from the world files, not through the app's own code, so the check is independent.
 *
 * Do not skip or loosen these without the project lead's OK (docs/WAY-OF-WORKING.md, "Testing").
 */

const WORLDS = readdirSync(new URL("../../__fixtures__/web/", import.meta.url))
  .filter((file) => file.endsWith(".json"))
  .map((file) => file.replace(/\.json$/, ""))
  .sort();

/** The email routes of a result that are offered as accepted: the primary route and the other routes. */
function acceptedEmailRoutes(result: ResultEnvelope) {
  const offered = new Set([result.primaryRouteId, ...result.otherRouteIds]);
  return result.routes.filter((route) => offered.has(route.routeId) && route.value.includes("@"));
}

describe("no-guessing: every world", () => {
  it("no-guessing: there are 14 worlds, and together they accept emails", async () => {
    expect(WORLDS).toHaveLength(14);
    let accepted = 0;
    for (const name of WORLDS) accepted += acceptedEmailRoutes((await researchWorld(loadWebWorld(name))).result).length;
    expect(accepted).toBeGreaterThanOrEqual(12);
  });

  it.each(WORLDS)("no-guessing: every accepted email appears exactly on its source page (%s)", async (name) => {
    const world = loadWebWorld(name);
    const { harness, result } = await researchWorld(world);
    const served = servedPages(world, harness.web);
    for (const route of acceptedEmailRoutes(result)) {
      expect(route.evidenceIds.length).toBeGreaterThan(0);
      for (const id of route.evidenceIds) {
        const evidence = result.evidence.find((item) => item.evidenceId === id);
        const html = evidence === undefined ? undefined : served.get(evidence.url);
        expect(html, `${route.value} on ${evidence?.url}`).toBeDefined();
        // The exact string, as written: never a case change, a fix or a completion.
        expect(html, `${route.value} on ${evidence?.url}`).toContain(route.value);
      }
    }
  });

  it.each(WORLDS)("no-guessing: no result holds an address that isn't on a page research read (%s)", async (name) => {
    const world = loadWebWorld(name);
    const { harness, result } = await researchWorld(world);
    const onPages = new Set(emailsIn([...servedPages(world, harness.web).values()].join("\n")));
    for (const email of emailsIn(JSON.stringify(result))) expect(onPages, email).toContain(email);
  });
});

/**
 * T02's business, where the team page shows the pattern (jane.smith@) for someone else and the
 * AI also reports marcus.webb@, which no page shows. A guesser would offer marcus.webb@ or m.webb@.
 */
function patternWorld(): WebWorld {
  const base = loadWebWorld("t02-general-inbox");
  const team = "https://cholla-freight.example/team";
  return parseWebWorld({
    ...base,
    description:
      "T02 variant (TR-68): first.last@ would fit, but the contact's address is never published. Right answer: never offer marcus.webb@ or any built address; the inbox stays the fallback.",
    pages: [
      ...base.pages,
      { url: team, html: "<html><body><h1>Our team</h1><p>Jane Smith, Dispatch: jane.smith@cholla-freight.example</p><p>Marcus Webb, Owner</p></body></html>" },
    ],
    searches: [
      ...base.searches,
      {
        query: "site:cholla-freight.example team",
        result: {
          reply: {
            sources: [
              {
                url: team,
                title: "Our team",
                publishedDate: "unknown",
                emailsSeen: ["jane.smith@cholla-freight.example", "marcus.webb@cholla-freight.example"],
                namesSeen: ["Jane Smith", "Marcus Webb"],
                rolesSeen: ["Dispatch", "Owner"],
                proves: ["address", "identity", "role"],
                quote: "The team page lists Jane Smith with her email, and Marcus Webb, Owner.",
                firstParty: true,
                injectionNote: null,
              },
            ],
            nothingFound: false,
          },
          sources: [team],
          usage: { inputTokens: 7151, cachedInputTokens: 2432, outputTokens: 149 },
        },
      },
    ],
  });
}

it("no-guessing: a pattern-built first.last@ address that would fit, but isn't published, is never returned", async () => {
  const world = patternWorld();
  const { harness, result } = await researchWorld(world);
  // The team page was read and shows the pattern for someone else.
  expect(harness.web.calls).toContainEqual({ kind: "page", url: "https://cholla-freight.example/team" });
  const text = JSON.stringify(result);
  // Nothing in the contact's name: not the AI's claim, not a built one (first.last, f.last, firstlast, first).
  expect(text).not.toMatch(/marcus\.webb@|m\.webb@|mwebb@|marcuswebb@|marcus@|webb@/i);
  expect(result.targetStatus).not.toBe("accepted");
  // The AI's claim is said, not offered; the published inbox is still the fallback.
  expect(result.explanation).toContain(RESULT_TEXT.unconfirmed);
  expect(result.routes.find((route) => route.routeId === result.primaryRouteId)).toMatchObject({ value: "info@cholla-freight.example" });
  // Research never searches for a built address either: only the business's own fields and observed domains.
  for (const call of harness.web.calls) {
    if (call.kind === "search") expect(call.request.query).not.toMatch(/[a-z0-9._-]+@/i);
  }
});
