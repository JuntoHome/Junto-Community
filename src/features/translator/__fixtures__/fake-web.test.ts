import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { DISCOVERY_LIMITS } from "../discovery/limits";
import type { WebSearchRequest } from "../discovery/types";
import { createFakeWeb, EMPTY_SEARCH_REPLY, FAKE_WEB_NOW, isReservedHost, loadWebWorld, parseWebWorld } from "./fake-web";

/**
 * The fake web itself (TR-59): it answers searches by the exact query and pages by the exact
 * address, records every call, throws on anything unscripted, simulates every failure the real
 * search and fetcher can give, and refuses a world that points outside the reserved test domains.
 */

const SITE = "https://acme.example";
const USAGE = { inputTokens: 7151, cachedInputTokens: 2432, outputTokens: 149 };

/** One source in the research reply's transport form (TR-62). */
const source = (url: string, emailsSeen: string[]) => ({
  url,
  title: null,
  publishedDate: "unknown",
  emailsSeen,
  namesSeen: [],
  rolesSeen: [],
  proves: ["address"],
  quote: "A contact line.",
  firstParty: true,
  injectionNote: null,
});
const NOTHING = { sources: [], nothingFound: true };
const FOUND = { sources: [source(`${SITE}/contact`, ["dana@acme.example"])], nothingFound: false };

/** A small valid world; `extra` adds or replaces top-level keys. */
const world = (extra: Record<string, unknown> = {}) => ({
  description: "Test world.",
  business: { company: "Acme Tools", city: "Phoenix", state: "AZ", website: SITE, contactName: "Dana Ruiz", contactTitle: "Owner" },
  searches: [
    {
      query: '"@acme.example" email',
      result: { reply: FOUND, sources: [`${SITE}/contact`], usage: USAGE },
    },
    { query: "no results", result: { reply: NOTHING, usage: USAGE } },
    { query: "changed", result: { reply: NOTHING, queriesRun: ["changed but different"], usage: USAGE } },
    { query: "slow", result: { fails: "timeout" } },
    { query: "broken", result: { fails: "upstream" } },
    { query: "silent", result: { fails: "empty" } },
    { query: "garbled", result: { replyText: "Sure! Here are some emails.", usage: USAGE } },
    { query: "wrong shape", result: { replyText: '{"evidence":[]}', usage: USAGE } },
  ],
  pages: [
    { url: `${SITE}/contact`, html: "<p>Dana Ruiz, Owner: dana@acme.example</p>" },
    { url: `${SITE}/error`, status: 500 },
    { url: `${SITE}/staff`, status: 403, html: "<h1>Please sign in</h1>" },
    { url: `${SITE}/paywall`, status: 402 },
    { url: `${SITE}/slow`, fails: "timeout" },
    { url: `${SITE}/private`, fails: "robots" },
    { url: `${SITE}/down`, fails: "unreachable" },
    { url: `${SITE}/moved`, status: 301, redirectTo: `${SITE}/contact` },
    { url: `${SITE}/catalog.pdf`, contentType: "application/pdf" },
    { url: `${SITE}/notes.txt`, contentType: "text/plain", html: "Call us." },
    { url: `${SITE}/huge`, sizeBytes: DISCOVERY_LIMITS.fetching.maxPageBytes + 1 },
    { url: `${SITE}/big-text`, html: "x".repeat(DISCOVERY_LIMITS.fetching.maxPageBytes + 1) },
    { url: `${SITE}/r1`, status: 301, redirectTo: `${SITE}/r2` },
    { url: `${SITE}/r2`, status: 302, redirectTo: `${SITE}/r3` },
    { url: `${SITE}/r3`, status: 307, redirectTo: `${SITE}/r4` },
    { url: `${SITE}/r4`, status: 308, redirectTo: `${SITE}/contact` },
    { url: `${SITE}/r2-only`, status: 301, redirectTo: `${SITE}/r3` },
  ],
  ...extra,
});

const search = (query: string): WebSearchRequest => ({ stage: "email_trail", query, instructions: "Run exactly this one search." });

describe("createFakeWeb: searches", () => {
  it("answers a scripted query with the reply as JSON text, and records the whole request", async () => {
    const web = createFakeWeb(parseWebWorld(world()));
    const request = search('"@acme.example" email');
    expect(await web.webSearch(request)).toEqual({
      ok: true,
      raw: JSON.stringify(FOUND),
      searchesUsed: 1,
      queriesRun: ['"@acme.example" email'],
      sources: [`${SITE}/contact`],
      usage: USAGE,
    });
    expect(web.calls).toEqual([{ kind: "search", request }]);
    expect(web.webSearch).toHaveBeenCalledTimes(1);
  });

  it("answers by the exact query only: a different quote mark or space is another query", async () => {
    const web = createFakeWeb(parseWebWorld(world()));
    await expect(web.webSearch(search("@acme.example email"))).rejects.toThrow('fake-web: no scripted search for "@acme.example email"');
    await expect(web.webSearch(search('"@acme.example"  email'))).rejects.toThrow("no scripted search");
  });

  it("gives no results, a changed query, each failure code, and a reply in the wrong format", async () => {
    const web = createFakeWeb(parseWebWorld(world()));
    expect(await web.webSearch(search("no results"))).toMatchObject({ ok: true, raw: JSON.stringify(NOTHING), sources: [] });
    expect(await web.webSearch(search("changed"))).toMatchObject({ ok: true, queriesRun: ["changed but different"] });
    expect(await web.webSearch(search("slow"))).toEqual({ ok: false, code: "timeout" });
    expect(await web.webSearch(search("broken"))).toEqual({ ok: false, code: "upstream" });
    expect(await web.webSearch(search("silent"))).toEqual({ ok: false, code: "empty" });
    const garbled = await web.webSearch(search("garbled"));
    if (!garbled.ok) throw new Error("expected a reply");
    expect(garbled.raw).toBe("Sure! Here are some emails.");
    expect(() => JSON.parse(garbled.raw)).toThrow();
    expect(await web.webSearch(search("wrong shape"))).toMatchObject({ ok: true, raw: '{"evidence":[]}' });
  });

  it("throws on an unknown query, or gives an empty reply when the world allows other searches", async () => {
    await expect(createFakeWeb(parseWebWorld(world())).webSearch(search("anything else"))).rejects.toThrow(
      'fake-web: no scripted search for "anything else"',
    );
    const web = createFakeWeb(parseWebWorld(world({ otherSearches: "empty" })));
    expect(await web.webSearch(search("anything else"))).toEqual({
      ok: true,
      raw: JSON.stringify(EMPTY_SEARCH_REPLY),
      searchesUsed: 1,
      queriesRun: ["anything else"],
      sources: [],
      usage: { inputTokens: 0, cachedInputTokens: 0, outputTokens: 0 },
    });
    expect(web.calls).toEqual([{ kind: "search", request: search("anything else") }]);
  });

  it("takes token usage from the world, so cost tests can check exact sums", async () => {
    const web = createFakeWeb(loadWebWorld("t12-limits-and-failures"));
    const result = await web.webSearch(search('"Kevin Walsh" "Juniper Industrial Supply"'));
    expect(result).toMatchObject({ ok: true, searchesUsed: 1, usage: { inputTokens: 8795, cachedInputTokens: 0, outputTokens: 284 } });
  });
});

describe("createFakeWeb: pages", () => {
  const web = () => createFakeWeb(parseWebWorld(world()));

  it("reads a page with a fixed fetch time, and records the address", async () => {
    const fake = web();
    expect(await fake.fetchPage(`${SITE}/contact`)).toEqual({
      ok: true,
      finalUrl: `${SITE}/contact`,
      status: 200,
      html: "<p>Dana Ruiz, Owner: dana@acme.example</p>",
      fetchedAt: FAKE_WEB_NOW,
    });
    expect(await fake.fetchPage(`${SITE}/notes.txt`)).toMatchObject({ ok: true, html: "Call us." });
    expect(fake.calls).toEqual([
      { kind: "page", url: `${SITE}/contact` },
      { kind: "page", url: `${SITE}/notes.txt` },
    ]);
    const later = createFakeWeb(parseWebWorld(world()), { now: "2026-12-16T09:00:00.000Z" });
    expect(await later.fetchPage(`${SITE}/contact`)).toMatchObject({ fetchedAt: "2026-12-16T09:00:00.000Z" });
  });

  it("throws on an unknown address", async () => {
    await expect(web().fetchPage(`${SITE}/nowhere`)).rejects.toThrow(`fake-web: no page for "${SITE}/nowhere"`);
  });

  it("simulates an HTTP error, a blocked page, a timeout, robots.txt and an unreachable site", async () => {
    const fake = web();
    expect(await fake.fetchPage(`${SITE}/error`)).toEqual({ ok: false, code: "http_error" });
    expect(await fake.fetchPage(`${SITE}/staff`)).toEqual({ ok: false, code: "login_or_paywall" });
    expect(await fake.fetchPage(`${SITE}/paywall`)).toEqual({ ok: false, code: "login_or_paywall" });
    expect(await fake.fetchPage(`${SITE}/slow`)).toEqual({ ok: false, code: "timeout" });
    expect(await fake.fetchPage(`${SITE}/private`)).toEqual({ ok: false, code: "robots" });
    expect(await fake.fetchPage(`${SITE}/down`)).toEqual({ ok: false, code: "unreachable" });
  });

  it("follows a redirect to another fake page, up to the limit, and refuses one more", async () => {
    const fake = web();
    expect(await fake.fetchPage(`${SITE}/moved`)).toMatchObject({ ok: true, finalUrl: `${SITE}/contact` });
    // r2-only -> r3 -> r4 -> contact: 3 redirects, the limit.
    expect(DISCOVERY_LIMITS.fetching.maxRedirects).toBe(3);
    expect(await fake.fetchPage(`${SITE}/r2-only`)).toMatchObject({ ok: true, finalUrl: `${SITE}/contact` });
    // r1 -> r2 -> r3 -> r4 -> contact: a fourth redirect is an access limit.
    expect(await fake.fetchPage(`${SITE}/r1`)).toEqual({ ok: false, code: "too_many_redirects" });
    expect(fake.calls).toEqual([`${SITE}/moved`, `${SITE}/r2-only`, `${SITE}/r1`].map((url) => ({ kind: "page", url })));
  });

  it("refuses a non-HTML page and a too-large page, by declared size or by its text", async () => {
    const fake = web();
    expect(await fake.fetchPage(`${SITE}/catalog.pdf`)).toEqual({ ok: false, code: "wrong_type" });
    expect(await fake.fetchPage(`${SITE}/huge`)).toEqual({ ok: false, code: "too_big" });
    expect(await fake.fetchPage(`${SITE}/big-text`)).toEqual({ ok: false, code: "too_big" });
  });

  it("throws when a redirect leads to an address the world doesn't have", async () => {
    const fake = createFakeWeb(parseWebWorld(world({ pages: [{ url: `${SITE}/a`, status: 301, redirectTo: `${SITE}/b` }] })));
    await expect(fake.fetchPage(`${SITE}/a`)).rejects.toThrow(`fake-web: no page for "${SITE}/b"`);
  });
});

describe("parseWebWorld", () => {
  it("accepts reserved test domains only", () => {
    expect(["acme.example", "www.acme.example", "example.com", "mail.example.com", "acme.invalid"].every(isReservedHost)).toBe(true);
    expect(["acme.com", "example.org", "examples.com", "notexample.com", "acme.example.net"].some(isReservedHost)).toBe(false);
  });

  it("refuses a real-looking domain in an address, an email, a query or the website", () => {
    const refused = (changed: Record<string, unknown>) => expect(() => parseWebWorld(world(changed))).toThrow(/isn't a reserved test domain/);
    refused({ pages: [{ url: "https://acme.com/contact", html: "" }] });
    refused({ pages: [{ url: `${SITE}/contact`, html: "<p>Write to dana@acme.com</p>" }] });
    refused({ searches: [{ query: '"@acme.com" email', result: { fails: "timeout" } }] });
    refused({ searches: [{ query: '"Dana Ruiz" "acme.com"', result: { fails: "timeout" } }] });
    refused({ searches: [{ query: "site:acme.com contact", result: { fails: "timeout" } }] });
    refused({ business: { ...world().business, website: "https://acme.com" } });
    refused({
      searches: [{ query: "q", result: { reply: { sources: [source("https://directory.example/acme", ["dana@realmail.net"])], nothingFound: false }, usage: USAGE } }],
    });
  });

  it("names where the problem is", () => {
    expect(() => parseWebWorld(world({ pages: [{ url: `${SITE}/contact`, html: "dana@acme.com" }] }))).toThrow(
      /pages\.0\.html: "acme\.com" isn't a reserved test domain/,
    );
  });

  it("doesn't mistake a file name or an email's local part for a domain", () => {
    expect(() =>
      parseWebWorld(world({ pages: [{ url: `${SITE}/team.html`, html: "<a href='/staff.php'>j.ortiz@acme.example</a>" }] })),
    ).not.toThrow();
  });

  it("refuses an extra key, a missing field, and a bad page or search", () => {
    expect(() => parseWebWorld({ ...world(), extra: true })).toThrow();
    const noDescription: Partial<ReturnType<typeof world>> = world();
    delete noDescription.description;
    expect(() => parseWebWorld(noDescription)).toThrow(/description/);
    expect(() => parseWebWorld(world({ pages: [{ url: `${SITE}/x`, html: "", extra: 1 }] }))).toThrow();
    expect(() => parseWebWorld(world({ searches: [{ query: "q", result: { reply: NOTHING } }] }))).toThrow(/usage/);
    expect(() => parseWebWorld(world({ searches: [{ query: "q", result: { reply: { evidence: [] }, usage: USAGE } }] }))).toThrow(
      /research reply check/,
    );
    expect(() => parseWebWorld(world({ searches: [{ query: "q", result: { replyText: JSON.stringify(NOTHING), usage: USAGE } }] }))).toThrow(
      /must not be a valid research reply/,
    );
    expect(() => parseWebWorld(world({ searches: [{ query: "q", result: { fails: "rate_limited" } }] }))).toThrow();
    expect(() =>
      parseWebWorld(world({ searches: [{ query: "q", result: { reply: NOTHING, usage: { inputTokens: 1, cachedInputTokens: 2, outputTokens: 0 } } }] })),
    ).toThrow(/cachedInputTokens/);
  });

  it("refuses a redirect without a 3xx status, a 3xx without a target, a failing page with content, and duplicates", () => {
    expect(() => parseWebWorld(world({ pages: [{ url: `${SITE}/a`, redirectTo: `${SITE}/b` }] }))).toThrow(/redirect/);
    expect(() => parseWebWorld(world({ pages: [{ url: `${SITE}/a`, status: 301 }] }))).toThrow(/redirect/);
    expect(() => parseWebWorld(world({ pages: [{ url: `${SITE}/a`, fails: "timeout", html: "<p>x</p>" }] }))).toThrow(/failing page/);
    expect(() => parseWebWorld(world({ pages: [{ url: `${SITE}/a` }, { url: `${SITE}/a` }] }))).toThrow(/listed twice/);
    const twice = { query: "q", result: { fails: "timeout" } };
    expect(() => parseWebWorld(world({ searches: [twice, twice] }))).toThrow(/scripted twice/);
  });

  it("refuses a business the discovery schema refuses (TR-58)", () => {
    expect(() => parseWebWorld(world({ business: { ...world().business, website: "https://acme.example/contact" } }))).toThrow();
    expect(() => parseWebWorld(world({ business: { ...world().business, recordId: "SYN-0001" } }))).toThrow();
  });
});

describe("the 14 worlds", () => {
  const names = readdirSync(new URL("./web/", import.meta.url))
    .filter((name) => name.endsWith(".json"))
    .map((name) => name.replace(/\.json$/, ""));

  it("one world per scenario, T01 to T14", () => {
    expect(names.map((name) => name.slice(0, 3))).toEqual(Array.from({ length: 14 }, (_, i) => `t${String(i + 1).padStart(2, "0")}`));
  });

  it.each(names)("%s loads, says what it is for and what the right answer is", (name) => {
    const loaded = loadWebWorld(name);
    expect(loaded.description).toMatch(new RegExp(`^${name.slice(0, 3).toUpperCase()}: `));
    expect(loaded.description).toMatch(/Right answer:/);
  });

  it.each(names)("%s: every source and evidence address is a page in the world", (name) => {
    const loaded = loadWebWorld(name);
    const pages = new Set(loaded.pages.map((page) => page.url));
    for (const { result } of loaded.searches) {
      if (!("sources" in result)) continue;
      const evidence = "reply" in result ? ((result.reply.sources as { url: string }[] | undefined) ?? []) : [];
      for (const url of [...result.sources, ...evidence.map((item) => item.url)]) expect(pages, `${name}: ${url}`).toContain(url);
    }
    expect(loaded.business.website && pages.has(loaded.business.website)).toBe(true);
  });

  it("refuses a bad world name", () => {
    expect(() => loadWebWorld("../secrets")).toThrow('fake-web: bad world name "../secrets"');
  });
});

describe("no network", () => {
  it("the fake web never fetches, and imports no openai, DNS or network module", () => {
    const source = readFileSync(new URL("./fake-web.ts", import.meta.url), "utf8");
    expect(source).not.toMatch(/\bfetch\s*\(/);
    expect(source).not.toMatch(/from\s+["'](openai|node:(dns|http|https|net|tls)|dns|http|https|net|tls|undici)["']/);
  });
});
