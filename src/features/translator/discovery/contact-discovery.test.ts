import { describe, expect, it } from "vitest";
import { createFakeWeb, FAKE_WEB_NOW, parseWebWorld } from "../__fixtures__/fake-web";
import { looksLikePersonsAddress } from "./evidence-check";
import { findNextBestOption } from "./next-best-option";
import { readResearchReply } from "./reply-schema";
import { researchBusiness, type ResearchDeps } from "./research";
import { buildResultEnvelope, RESULT_TEXT } from "./result";
import type { ResultEnvelope } from "./types";

/**
 * The defects five real searches showed on 2026-12-25, each on an invented business: a second mail
 * domain, a page no program can read, other companies' numbers and addresses, and guessed formats.
 */

const BUSINESS = { company: "Agave Mixers Manufacturing", city: null, state: "AZ", website: "https://agave-mixers.example", contactName: "Dana Ruiz", contactTitle: "Owner" };

type Page = { url: string; html?: string; status?: number; redirectTo?: string };
type Source = { url: string; emailsSeen?: string[]; namesSeen?: string[]; publishedDate?: string };

/** The whole research of `BUSINESS` on these pages; every search in `searches` reports its sources, the rest find nothing. `asServed` changes what the web gives. */
async function discover(pages: Page[], searches: Record<string, Source[]> = {}, business: Partial<typeof BUSINESS> | { website: null } = {}, asServed: (text: string) => string = (text) => text): Promise<ResultEnvelope> {
  const world = parseWebWorld({
    description: "T00: a defect seen in real searches.",
    business: { ...BUSINESS, ...business },
    searches: Object.entries(searches).map(([query, sources]) => ({
      query,
      result: {
        reply: {
          sources: sources.map((source) => ({
            url: source.url, title: null, publishedDate: source.publishedDate ?? "unknown", emailsSeen: source.emailsSeen ?? [], namesSeen: source.namesSeen ?? [],
            rolesSeen: [], proves: [], quote: "A page about the business.", firstParty: false, injectionNote: null,
          })),
          nothingFound: false,
        },
        sources: sources.map((source) => source.url),
        usage: { inputTokens: 100, cachedInputTokens: 0, outputTokens: 10 },
      },
    })),
    pages,
    otherSearches: "empty",
  });
  const web = createFakeWeb(world);
  const served = <T,>(value: T): T => JSON.parse(asServed(JSON.stringify(value)));
  const deps: ResearchDeps = { webSearch: async (request) => served(await web.webSearch(request)), fetchPage: async (url) => served(await web.fetchPage(url)), now: () => FAKE_WEB_NOW, model: "gpt-5.4-mini", wait: async () => {} };
  const named = await researchBusiness(world.business, deps);
  return buildResultEnvelope(named, await findNextBestOption(world.business, named, deps), { input: world.business, now: FAKE_WEB_NOW });
}

const HOME: Page = { url: "https://agave-mixers.example", html: "<h1>Agave Mixers Manufacturing</h1><p>Mesa, AZ</p>" };
const EMAIL_SEARCH = '"Agave Mixers Manufacturing" email';
const routeOf = (result: ResultEnvelope, value: string) => result.routes.find((route) => route.value === value);

describe("a second mail domain", () => {
  const listing: Page = { url: "https://bizlist.example/agave", html: "<h1>Agave Mixers Manufacturing</h1><p>Dana Ruiz, Owner: dana@agavemixers.example</p>" };
  const search = { [EMAIL_SEARCH]: [{ url: listing.url, emailsSeen: ["dana@agavemixers.example"] }] };

  it("is the company's when its website leads to the company's own; one listing is still only a lead", async () => {
    const result = await discover([HOME, listing, { url: "https://agavemixers.example", status: 301, redirectTo: HOME.url }], search);
    expect(result.trace.map((entry) => entry.query)).toContain('"@agavemixers.example" email');
    expect(routeOf(result, "dana@agavemixers.example")).toMatchObject({ routeType: "intended_named", evidenceLabel: "published_not_fully_corroborated" });
    expect(result).toMatchObject({ targetStatus: "not_established", primaryRouteId: null });
  });

  it("unproven, the person's address on it is a lead, never verified, even on two sites", async () => {
    const second: Page = { url: "https://guide.example/agave", html: "<h2>Agave Mixers Manufacturing of Mesa</h2><p>Ask for Dana Ruiz at dana@agavemixers.example any weekday</p>" };
    const result = await discover([HOME, listing, second], { [EMAIL_SEARCH]: [...search[EMAIL_SEARCH], { url: second.url, emailsSeen: ["dana@agavemixers.example"] }] });
    const lead = routeOf(result, "dana@agavemixers.example");
    expect(lead?.routeType).toBe("intended_named");
    expect(result.leadIds).toContain(lead?.routeId);
    expect(result.targetStatus).toBe("not_established");
    expect(result.explanation).toContain("Couldn't verify an email for Dana Ruiz.");
  });
});

describe("whose address it is", () => {
  it("another first name with the same last name is someone else's", () => {
    const of = (local: string) => looksLikePersonsAddress(`${local}@agave-mixers.example`, BUSINESS);
    for (const local of ["dana", "ruiz", "dana.ruiz", "d.ruiz", "druiz", "danar"]) expect(of(local), local).toBe(true);
    for (const local of ["omar.ruiz", "dana.smith", "oruiz", "info"]) expect(of(local), local).toBe(false);
  });

  it("an address with no name beside it is never called a general inbox", async () => {
    const result = await discover([{ ...HOME, html: `${HOME.html}<p>Jobs: omar@agave-mixers.example</p>` }]);
    expect(routeOf(result, "omar@agave-mixers.example")?.routeType).toBe("other_address");
  });

  it("the company's name reported as a person's isn't shown as a recipient", async () => {
    const page: Page = { url: "https://agave-mixers.example/dealers", html: "<p>Agave Mixers Manufacturing Inc. Omar Lopez omar@agave-mixers.example</p>" };
    const result = await discover([HOME, page], { [EMAIL_SEARCH]: [{ url: page.url, emailsSeen: ["omar@agave-mixers.example"], namesSeen: ["Agave Mixers Manufacturing Inc."] }] });
    expect(routeOf(result, "omar@agave-mixers.example")?.recipientName ?? null).toBeNull();
  });

  it("a dealer's address on the company's dealer page isn't offered", async () => {
    const page: Page = { url: "https://agave-mixers.example/dealers", html: "<p>Western Truck: western@dealer-mail.example, 480-555-0111</p>" };
    const result = await discover([HOME, page], { [EMAIL_SEARCH]: [{ url: page.url, emailsSeen: ["western@dealer-mail.example"] }] });
    expect(result.routes).toEqual([]);
  });

  it("nothing on a page of guessed address formats is offered", async () => {
    const page: Page = { url: "https://formats.example/agave", html: "<h1>Agave Mixers Manufacturing email format</h1><p>JohnDoe@agave-mixers.example, dana@agave-mixers.example</p>" };
    const result = await discover([HOME, page], { [EMAIL_SEARCH]: [{ url: page.url, emailsSeen: ["dana@agave-mixers.example"] }] });
    expect(result.routes).toEqual([]);
  });
});

describe("a scrambled address", () => {
  it("is offered as the page's script shows it, also when the AI reports the scrambled form", async () => {
    const page: Page = { ...HOME, html: `${HOME.html}<a href="javascript:obfuscateEmail('office@example.com')">office@example.com</a>` };
    const scramble = (text: string) => text.replaceAll("office@example.com", "bssvpr@rknzcyr.pbz");
    const result = await discover([page], { [EMAIL_SEARCH]: [{ url: HOME.url, emailsSeen: ["office@example.com"] }] }, {}, scramble);
    expect(result.routes.map((route) => route.value)).toEqual(["office@example.com"]);
    expect(result.trace.some((entry) => entry.query?.includes("pbz"))).toBe(false);
  });
});

describe("an old page", () => {
  const notice: Page = { url: "https://notices.example/agave", html: "<h1>Agave Mixers Manufacturing</h1><p>Media: Dana Ruiz, Owner: dana@agavemixers.example</p>" };
  const on = (publishedDate: string) => discover([HOME, notice], { [EMAIL_SEARCH]: [{ url: notice.url, emailsSeen: ["dana@agavemixers.example"], publishedDate }] });

  it("makes the person's lead historical, with its date and a warning", async () => {
    const result = await on("2017-03-16");
    expect(routeOf(result, "dana@agavemixers.example")).toMatchObject({
      evidenceLabel: "historical",
      dateNote: "This page seems to be from March 2017.",
      nextAction: "Only old sources show this, so it may be out of date. Check it before using it.",
    });
  });

  it.each(["2026-06-01", "unknown"])("a page dated %s doesn't", async (date) => {
    expect(routeOf(await on(date), "dana@agavemixers.example")).toMatchObject({ evidenceLabel: "published_not_fully_corroborated" });
  });
});

describe("phone numbers", () => {
  const directory: Page = {
    url: "https://bureau.example/members",
    html: "<p>Early Feed 480-555-0101</p><p>Agave Mixers Manufacturing 480-555-0102</p><p>Late Tractor 480-555-0103</p>",
  };

  it("from a directory, only the number right after the company's name, as a lead", async () => {
    const result = await discover([HOME, directory], { [EMAIL_SEARCH]: [{ url: directory.url }] });
    expect(result.routes.map((route) => route.value)).toEqual(["480-555-0102"]);
    expect(result.leadIds).toHaveLength(1);
  });

  it("with a number on its own site, that one only, once however it is written", async () => {
    const home = { ...HOME, html: `${HOME.html}<p>Call (480) 555-0199 or <a href="tel:+14805550199">480.555.0199</a></p>` };
    const result = await discover([home, directory], { [EMAIL_SEARCH]: [{ url: directory.url }] });
    expect(result.routes.filter((route) => route.routeType === "phone").map((route) => route.value)).toEqual(["(480) 555-0199"]);
  });
});

describe("what makes a search incomplete", () => {
  it("a website that answers with no text is said, as the company's site and not as 'not found'", async () => {
    const result = await discover([{ ...HOME, html: "<div id='root'></div><script>draw()</script>" }]);
    expect(result.trace[0]).toMatchObject({ outcome: "access_limited", accessLimit: "no_text" });
    expect(result.targetStatus).toBe("access_limited");
    expect(result.explanation).toContain("drawn by scripts we can't read");
  });

  it("a blocked directory among other sources doesn't", async () => {
    const result = await discover([HOME, { url: "https://bizlist.example/agave", status: 403 }], { [EMAIL_SEARCH]: [{ url: "https://bizlist.example/agave" }] });
    expect(result.targetStatus).toBe("not_established");
    expect(result.explanation).toContain("1 other website couldn't be read");
  });
});

describe("no website in the row", () => {
  const search = { '"Agave Mixers Manufacturing" AZ official website': [{ url: "https://agave-mixers.example" }] };

  it("a homepage that names the company and its state becomes its site", async () => {
    const result = await discover([{ ...HOME, html: `${HOME.html}<p>info@agave-mixers.example</p>` }], search, { website: null });
    expect(routeOf(result, "info@agave-mixers.example")).toMatchObject({ routeType: "general", evidenceLabel: "officially_published" });
  });

  it("one that doesn't name the place doesn't", async () => {
    const result = await discover([{ ...HOME, html: "<h1>Agave Mixers Manufacturing</h1><p>Leeds, UK. info@agave-mixers.example</p>" }], search, { website: null });
    expect(result.primaryRouteId).toBeNull();
  });
});

it("one unusable source in a reply is left out, and the rest are kept", () => {
  const source = {
    url: "https://bizlist.example/agave", title: null, publishedDate: "2026-00-00", emailsSeen: [], namesSeen: [], rolesSeen: [],
    proves: [], quote: "", firstParty: false, injectionNote: null,
  };
  const reply = readResearchReply({ sources: [source, { ...source, url: "not an address" }], nothingFound: false });
  expect(reply?.sources.map((kept) => [kept.url, kept.publishedDate])).toEqual([["https://bizlist.example/agave", "unknown"]]);
  expect(readResearchReply({ sources: [{ ...source, url: "not an address" }], nothingFound: false })).toBeNull();
});

describe("a website that belongs to another company (2026-12-30)", () => {
  const elsewhere = (extra = ""): Page => ({ url: HOME.url, html: `<h1>Agave Mixers Manufacturing</h1><p>100 Example Way, Decatur, IL 62526. 217-555-0142. info@agave-mixers.example</p>${extra}` });

  it("nothing on it is verified, and the explanation says why", async () => {
    const result = await discover([elsewhere()]);
    expect(result).toMatchObject({ targetStatus: "not_established", pathwayStatus: "qualified_lead_only", primaryRouteId: null, otherRouteIds: [] });
    expect(result.leadIds).toHaveLength(result.routes.length);
    expect(routeOf(result, "info@agave-mixers.example")?.nextAction).toBe(RESULT_TEXT.nextAction.leadOtherCompany);
    expect(result.explanation).toContain(RESULT_TEXT.otherCompany(["Illinois"], "Arizona"));
  });

  it.each([
    ["it also has an address in the row's state", "<p>Plant: 200 Example Way, Mesa, AZ 85201</p>"],
    ["it names the row's state", "<p>Proudly serving Arizona</p>"],
    ["it names the row's contact", "<p>Dana Ruiz founded the company</p>"],
  ])("is the row's own when %s", async (_, extra) => {
    const result = await discover([elsewhere(extra)]);
    expect(result.pathwayStatus).toBe("accepted_email");
    expect(result.explanation).not.toContain("another company");
  });

  it("a site with no address, or a row with no state, is given the benefit of the doubt", async () => {
    const silent = await discover([{ url: HOME.url, html: "<h1>Agave Mixers Manufacturing</h1><p>info@agave-mixers.example</p>" }]);
    expect(silent.pathwayStatus).toBe("accepted_email");
    const stateless = await discover([elsewhere()], {}, { state: null } as never);
    expect(stateless.pathwayStatus).toBe("accepted_email");
  });
});
