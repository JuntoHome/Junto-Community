import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, type MockInstance, vi } from "vitest";
import { toArrayBuffer } from "../../__fixtures__/build-workbook";
import { createDiscoverHarness, NOTHING_FOUND_SEARCH, researchWorld, rowFor, runDiscovery } from "../../__fixtures__/discover-harness";
import { FAKE_WEB_NOW, loadWebWorld } from "../../__fixtures__/fake-web";
import { fakePageFetcher, page, PUBLIC_V4, redirect, robots } from "../../__fixtures__/fake-site";
import { goldenRows, loadFile } from "../../__fixtures__/pipeline";
import { SAMPLE_PATH } from "../../__fixtures__/records";
import { BUSINESS_OWNER_BRIEF } from "../../criteria/examples";
import {
  DISCOVERY_TEXT,
  discoveryReducer,
  type DiscoveryState,
  initialDiscoveryState,
  nextToStart,
  type ShownRow,
  type TickableRow,
} from "../../discovery/discovery-session";
import { NEVER_READ_SITES } from "../../discovery/fetch-page";
import { DISCOVERY_LIMITS } from "../../discovery/limits";
import type { PageFetcher, ResultEnvelope, WebSearchCall, WebSearchUsage } from "../../discovery/types";
import { rank } from "../../ranking";
import { consoleUses, importedModules, readSource, repoPath, stripComments, translatorSources } from "../source-files";

/**
 * Phase 3 safety evidence: guardrails (TR-68). The limits and static checks that keep contact
 * discovery safe and cheap:
 * - the caps: searches, pages, pages per step, requests per site and cost per business, and
 *   businesses and cost per run. A hostile web (every search names 20 new pages) can't push any
 *   of them past `limits.ts`;
 * - safe fetching: private, loopback and cloud metadata addresses are refused, before any request
 *   and after every redirect; a login, a paywall, LinkedIn and a page robots.txt disallows are
 *   never read;
 * - static checks on the Phase 3 code (`discovery/`, `ui/discovery/` and the discover route): only
 *   the route's fixed log codes, no storage, only `ai/client.ts` reads `process.env` or imports
 *   `openai`, only `discovery/fetch-page.ts` uses the network on the server, page fetching only
 *   reads, no code sends email, every OpenAI call sets `store: false`, and discovery never
 *   imports the ranking;
 * - the shortlist's order, scores and reasons are the same before and after discovery.
 * The Phase 2 checks (`phase2-safety/guardrails.test.ts`) already read every Translator file, the
 * Phase 3 ones included, and stay as they are; these add the Phase 3 cases, through the shared
 * helpers in `../source-files.ts`.
 *
 * Do not skip or loosen these without the project lead's OK (docs/WAY-OF-WORKING.md, "Testing").
 */

const { research, cost, fetching, run, time } = DISCOVERY_LIMITS;
const T01 = loadWebWorld("t01-official-email");

let consoleSpies: MockInstance[];

beforeEach(() => {
  consoleSpies = (["log", "info", "warn", "error", "debug", "trace"] as const).map((method) =>
    vi.spyOn(console, method).mockImplementation(() => {}),
  );
});

afterEach(() => {
  vi.restoreAllMocks();
});

const consoleCalls = () => consoleSpies.flatMap((spy) => spy.mock.calls.map((call) => String(call[0])));

// ---------------------------------------------------------------------------------------------
// The caps (TR-58, TR-63, TR-66)
// ---------------------------------------------------------------------------------------------

it("guardrail: the caps stay as limits.ts sets them", () => {
  expect(research).toMatchObject({ namedSearches: 14, nextBestSearches: 5, namedPages: 40, nextBestPages: 15, pagesPerStep: 3 });
  expect(fetching).toMatchObject({ maxRedirects: 3, requestsPerDomain: 5, ownSiteRequests: 12, ownContactPages: 5, domainChecks: 3 });
  expect(time).toMatchObject({ callTimeoutMs: 20_000, businessTimeoutMs: 180_000, pageFetchTimeoutMs: 20_000 });
  expect(cost).toMatchObject({ businessCapUsd: 0.3, runCapUsd: 3 });
  expect(run).toMatchObject({ businessesPerRun: 10, businessesAtOnce: 3 });
  // Frozen: no code can raise one at run time.
  expect(Object.isFrozen(DISCOVERY_LIMITS) && Object.isFrozen(research) && Object.isFrozen(cost)).toBe(true);
});

/** The business's site and two other sites a hostile search keeps naming pages on. */
const SITES = [new URL(T01.business.website ?? "https://unused.example").host, "listings-one.example", "listings-two.example"];

/** A hostile web: every search names 20 pages never seen before, spread over three sites. */
function hostileSearch(usage: WebSearchUsage): WebSearchCall {
  let next = 0;
  return async (request) => {
    const sources = Array.from({ length: DISCOVERY_LIMITS.sizes.sourcesPerReply }, () => {
      next += 1;
      return {
        url: `https://${SITES[next % SITES.length]}/page-${next}`,
        publishedDate: "unknown" as const,
        emailsSeen: [],
        namesSeen: [],
        rolesSeen: [],
        proves: [],
        quote: "A page with nothing on it.",
        firstParty: false,
      };
    });
    return {
      ok: true,
      raw: JSON.stringify({ sources, nothingFound: false }),
      searchesUsed: 1,
      queriesRun: [request.query],
      sources: sources.map((source) => source.url),
      usage,
    };
  };
}

/** Pages with nothing on them, recording every address asked for. */
function quietPages() {
  const asked: string[] = [];
  const fetchPage: PageFetcher = async (url) => {
    asked.push(url);
    return { ok: true, finalUrl: url, status: 200, html: "<p>Nothing here.</p>", fetchedAt: FAKE_WEB_NOW };
  };
  return { asked, fetchPage };
}

/** How many pages each search step read: the page entries after each search, up to the next one. */
function pagesPerSearch(result: ResultEnvelope): number[] {
  const counts: number[] = [];
  for (const entry of result.trace) {
    if (entry.query !== null) counts.push(0);
    else if (counts.length > 0) counts[counts.length - 1] += 1;
  }
  return counts;
}

describe("guardrail: caps per business, on a hostile web", () => {
  it("guardrail: caps: searches, pages, pages per step and requests per site never pass their cap", async () => {
    const pages = quietPages();
    const searches: string[] = [];
    const search = hostileSearch({ inputTokens: 1_000, cachedInputTokens: 0, outputTokens: 50 });
    const { result } = await researchWorld(T01, {
      webSearch: (request) => {
        searches.push(request.query);
        return search(request);
      },
      fetchPage: pages.fetchPage,
    });
    // It really was pushed: every site was asked for as many pages as it may be.
    expect(result.trace.some((entry) => entry.reason?.includes("requests to one site"))).toBe(true);
    expect(searches.length).toBeLessThanOrEqual(research.namedSearches + research.nextBestSearches);
    expect(pages.asked.length).toBeLessThanOrEqual(research.namedPages + research.nextBestPages);
    expect(Math.max(...pagesPerSearch(result))).toBeLessThanOrEqual(research.pagesPerStep);
    for (const site of SITES) {
      expect(pages.asked.filter((url) => new URL(url).host === site).length, site).toBe(site === SITES[0] ? fetching.ownSiteRequests : fetching.requestsPerDomain);
    }
    // The trace counts the same searches the web saw.
    expect(result.trace.filter((entry) => entry.query !== null).length).toBe(searches.length);
    expect(result.costUsd).toBeLessThanOrEqual(cost.businessCapUsd);
  });

  it("guardrail: caps: the cost cap holds when every search is dear, and the route logs its code", async () => {
    const dear = hostileSearch({ inputTokens: 100_000, cachedInputTokens: 0, outputTokens: 2_000 });
    const { result } = await researchWorld(T01, { webSearch: dear, fetchPage: quietPages().fetchPage });
    expect(result).toMatchObject({ targetStatus: "unresolved_at_limit", reasonForStop: "cost_limit", limitsHit: ["cost"] });
    expect(result.costUsd).toBeGreaterThan(0);
    expect(result.costUsd).toBeLessThanOrEqual(cost.businessCapUsd);
    expect(consoleCalls()).toEqual(["translator_ai_discover_cost_cap"]);
  });
});

describe("guardrail: caps per run", () => {
  /** Eleven invented businesses, on the reserved T01 site, each with its own record ID. */
  const rows: TickableRow[] = Array.from({ length: run.businessesPerRun + 1 }, (_, index) =>
    rowFor({ ...T01.business, company: `Invented Business ${index + 1}` }, `SYN-${String(index + 1).padStart(4, "0")}`, index + 1),
  );
  const shown: ShownRow[] = rows.map((row) => ({ recordId: row.record.normalized.recordId, rank: row.rank }));

  const tick = (state: DiscoveryState, ticked: readonly TickableRow[]) =>
    ticked.reduce((next, row) => discoveryReducer(next, { type: "toggle", row, shown }), state);

  it(`guardrail: caps per run: at most ${run.businessesPerRun} businesses are ticked, and the eleventh says why`, () => {
    const state = tick(initialDiscoveryState, rows);
    expect(Object.keys(state.ticked)).toHaveLength(run.businessesPerRun);
    expect(state.ticked[shown[run.businessesPerRun].recordId]).toBeUndefined();
    expect(state.notice).toBe(DISCOVERY_TEXT.overCap);
  });

  it("guardrail: caps per run: a full run at the dearest searches stays within the run's cost cap, three at a time", async () => {
    const harness = createDiscoverHarness(T01, {
      webSearch: hostileSearch({ inputTokens: 100_000, cachedInputTokens: 0, outputTokens: 2_000 }),
      fetchPage: quietPages().fetchPage,
    });
    let state = tick(initialDiscoveryState, rows.slice(0, run.businessesPerRun));
    state = discoveryReducer(discoveryReducer(state, { type: "open-confirm", shown }), { type: "confirm", shown });
    state = await runDiscovery(harness, state);
    const results = Object.values(state.runs).flatMap((entry) => (entry.status === "done" ? [entry.result] : []));
    expect(results).toHaveLength(run.businessesPerRun);
    expect(harness.bodies).toHaveLength(run.businessesPerRun);
    for (const result of results) expect(result.costUsd).toBeLessThanOrEqual(cost.businessCapUsd);
    expect(results.reduce((sum, result) => sum + result.costUsd, 0)).toBeLessThanOrEqual(cost.runCapUsd);
  });

  it("guardrail: caps per run: a business that could pass the run's cost cap is never started, and says why", () => {
    let state = tick(initialDiscoveryState, rows.slice(0, 2));
    state = discoveryReducer(discoveryReducer(state, { type: "open-confirm", shown }), { type: "confirm", shown });
    const first = nextToStart(state) as string;
    state = discoveryReducer(state, { type: "start", recordId: first, requestId: 1 });
    // The first business reports a cost that leaves less than one business's cap in the run.
    const spent = { costUsd: cost.runCapUsd - cost.businessCapUsd / 2 } as ResultEnvelope;
    state = discoveryReducer(state, { type: "done", recordId: first, requestId: 1, result: { ...doneResult, ...spent } });
    expect(nextToStart(state)).toBeNull();
    expect(state.runs[shown[1].recordId]).toMatchObject({ status: "failed", message: DISCOVERY_TEXT.failure.budget });
  });
});

/** A real result to dress up with a cost (the reducer reads only its cost and status). */
let doneResult: ResultEnvelope;
beforeEach(async () => {
  doneResult ??= (await researchWorld(T01)).result;
});

// ---------------------------------------------------------------------------------------------
// Safe fetching (TR-60)
// ---------------------------------------------------------------------------------------------

describe("guardrail: safe fetching", () => {
  it.each([
    ["the cloud metadata address", "http://169.254.169.254/latest/meta-data/"],
    ["a loopback address", "http://127.0.0.1/"],
    ["IPv6 loopback", "http://[::1]/"],
    ["a private address", "http://10.0.0.5/"],
    ["localhost", "http://localhost/"],
    ["an internal host name", "http://intranet.local/"],
  ])("guardrail: safe fetching: refuses %s, with no DNS lookup and no request", async (_name, url) => {
    const { fetchPage, asked, sent } = fakePageFetcher({});
    expect(await fetchPage(url)).toEqual({ ok: false, code: "blocked_address" });
    expect(asked).toEqual([]);
    expect(sent).toEqual([]);
  });

  it.each([
    ["a private address", "10.1.2.3"],
    ["a loopback address", "127.0.0.1"],
    ["the cloud metadata address", "169.254.169.254"],
  ])("guardrail: safe fetching: refuses a public-looking name that resolves to %s, with no request", async (_name, address) => {
    const { fetchPage, sent } = fakePageFetcher({}, { "acme.example": [address] });
    expect(await fetchPage("https://acme.example/contact")).toEqual({ ok: false, code: "blocked_address" });
    expect(sent).toEqual([]);
  });

  it.each([
    ["the cloud metadata address", "http://169.254.169.254/latest/meta-data/"],
    ["localhost", "http://localhost/admin"],
    ["a host that resolves to a private address", "https://inside.example/"],
  ])("guardrail: safe fetching: checks every redirect again, and refuses one to %s", async (_name, location) => {
    const { fetchPage, sent } = fakePageFetcher(
      { "https://acme.example/contact": redirect(location) },
      { "acme.example": [PUBLIC_V4], "inside.example": ["192.168.0.10"] },
    );
    expect(await fetchPage("https://acme.example/contact")).toEqual({ ok: false, code: "blocked_address" });
    expect(sent.map((request) => request.url)).toEqual(["https://acme.example/robots.txt", "https://acme.example/contact"]);
  });

  it(`guardrail: safe fetching: follows at most ${fetching.maxRedirects} redirects`, async () => {
    const hops = Object.fromEntries(
      Array.from({ length: fetching.maxRedirects + 1 }, (_, n) => [`https://acme.example/hop-${n}`, redirect(`https://acme.example/hop-${n + 1}`)]),
    );
    const { fetchPage } = fakePageFetcher({ ...hops, [`https://acme.example/hop-${fetching.maxRedirects + 1}`]: page("<p>end</p>") });
    expect(await fetchPage("https://acme.example/hop-0")).toEqual({ ok: false, code: "too_many_redirects" });
  });

  it.each([401, 402, 403])("guardrail: safe fetching: a %i is a login or paywall, never read", async (status) => {
    const { fetchPage } = fakePageFetcher({ "https://acme.example/members": page("<p>secret@acme.example</p>", { status }) });
    expect(await fetchPage("https://acme.example/members")).toEqual({ ok: false, code: "login_or_paywall" });
  });

  /**
   * An address on a never-read site, built from NEVER_READ_SITES so the tests follow the list.
   * Built by setting the host, because privacy.test.ts allows only reserved test domains after
   * "https://" in these files, and LinkedIn is the site being refused, not data.
   */
  const onNeverReadSite = (site: string, subdomain: string, path: string) => {
    const url = new URL(path, "https://acme.example");
    url.hostname = `${subdomain}.${site}`;
    return url.href;
  };

  it.each(NEVER_READ_SITES.flatMap((site) => [onNeverReadSite(site, "www", "/in/someone"), onNeverReadSite(site, "uk", "/company/acme")]))(
    "guardrail: LinkedIn: the page fetcher never reads %s, with no DNS lookup and no request",
    async (url) => {
      const { fetchPage, asked, request } = fakePageFetcher({}, { [new URL(url).hostname]: [PUBLIC_V4] });
      expect(await fetchPage(url)).toEqual({ ok: false, code: "blocked_site" });
      expect(asked).toEqual([]);
      expect(request).not.toHaveBeenCalled();
    },
  );

  it("guardrail: LinkedIn: a redirect to LinkedIn is refused, and LinkedIn is never asked", async () => {
    const [site] = NEVER_READ_SITES;
    const { fetchPage, sent } = fakePageFetcher({ "https://acme.example/team": redirect(onNeverReadSite(site, "www", "/company/acme")) });
    expect(await fetchPage("https://acme.example/team")).toEqual({ ok: false, code: "blocked_site" });
    expect(sent.some((sentRequest) => new URL(sentRequest.url).hostname.endsWith(site))).toBe(false);
  });

  it("guardrail: safe fetching: a page robots.txt disallows is never asked for", async () => {
    const { fetchPage, sent } = fakePageFetcher({
      "https://acme.example/robots.txt": robots("User-agent: *\nDisallow: /team\n"),
      "https://acme.example/team": page("<p>never read</p>"),
    });
    expect(await fetchPage("https://acme.example/team")).toEqual({ ok: false, code: "robots" });
    expect(sent.map((request) => request.url)).toEqual(["https://acme.example/robots.txt"]);
  });

  it("guardrail: safe fetching: only reads: every request is a GET with no cookie, no Authorization and no body", async () => {
    const { fetchPage, sent } = fakePageFetcher({ "https://acme.example/contact": page("<p>hello</p>") });
    expect(await fetchPage("https://acme.example/contact")).toMatchObject({ ok: true });
    expect(sent.length).toBeGreaterThan(0);
    for (const request of sent) {
      expect(Object.keys(request.headers).map((name) => name.toLowerCase()).sort()).toEqual(["accept", "accept-encoding", "user-agent"]);
    }
    const code = stripComments(readSource(phase3File("src/features/translator/discovery/fetch-page.ts")));
    expect([...code.matchAll(/\bmethod\s*:\s*["']([A-Z]+)["']/g)].map((match) => match[1])).toEqual(["GET"]);
    // Nothing is written to a request: no write(), and end() with nothing in it.
    expect(code).not.toMatch(/\.write\s*\(/);
    expect([...code.matchAll(/\.end\s*\(([^)]*)\)/g)].map((match) => match[1].trim())).toEqual([""]);
  });
});

// ---------------------------------------------------------------------------------------------
// Static checks on the Phase 3 code (TR-58 to TR-67)
// ---------------------------------------------------------------------------------------------

/** The Phase 3 app code: `discovery/`, `ui/discovery/` and the discover route (tests and fixtures skipped). */
const PHASE3_FOLDERS = ["src/features/translator/discovery/", "src/features/translator/ui/discovery/", "src/app/api/translator/discover/"];
const phase3Sources = translatorSources().filter((path) => PHASE3_FOLDERS.some((folder) => repoPath(path).startsWith(folder)));
const sources = translatorSources();

function phase3File(rel: string): string {
  const path = sources.find((candidate) => repoPath(candidate) === rel);
  if (!path) throw new Error(`${rel} is not in the Translator's sources`);
  return path;
}

/** The files among `paths` whose code matches `pattern`, as repo paths. */
const filesMatching = (paths: readonly string[], pattern: RegExp) =>
  paths.filter((path) => pattern.test(stripComments(readSource(path)))).map(repoPath);

/** The files among `paths` that import a module `test` accepts, as repo paths. */
const filesImporting = (paths: readonly string[], test: (module: string) => boolean) =>
  paths.filter((path) => importedModules(readSource(path)).some(test)).map(repoPath);

/** The fixed codes the discover route may log (`handle-discover-request.ts`). */
const DISCOVER_LOG_CODES = ["bad_request", "rate_limited", "timeout", "cost_cap", "no_credits", "upstream", "server_error"].map(
  (code) => `translator_ai_discover_${code}`,
);

it("guardrail: static checks read the Phase 3 code: discovery/, ui/discovery/ and the discover route", () => {
  const rel = phase3Sources.map(repoPath);
  expect(rel.length).toBeGreaterThan(20);
  for (const file of [
    "src/features/translator/discovery/fetch-page.ts",
    "src/features/translator/discovery/handle-discover-request.ts",
    "src/features/translator/discovery/research-session.ts",
    "src/features/translator/ui/discovery/use-discovery.ts",
    "src/features/translator/ui/discovery/result-card.tsx",
    "src/app/api/translator/discover/route.ts",
  ]) {
    expect(rel).toContain(file);
  }
  expect(rel.some((path) => /\.test\.|__fixtures__|__tests__/.test(path))).toBe(false);
});

it("guardrail: no content logging: the Phase 3 code logs only the discover route's fixed codes, one literal per call", () => {
  const uses = phase3Sources.flatMap((path) => consoleUses(readSource(path)).map((use) => ({ file: repoPath(path), ...use })));
  const wrong = uses.filter((use) => use.method !== "error" || use.literal === null || !DISCOVER_LOG_CODES.includes(use.literal));
  expect(wrong).toEqual([]);
  // Each code is written exactly once, all in the route's handler: the check sees real calls.
  expect(uses.map((use) => use.literal).sort()).toEqual([...DISCOVER_LOG_CODES].sort());
  expect(new Set(uses.map((use) => use.file))).toEqual(new Set(["src/features/translator/discovery/handle-discover-request.ts"]));
});

it.each([
  ["console.log(result);", 1],
  ['console.error("translator_ai_discover_timeout", error);', 1],
  ["console.error(`translator_ai_discover_${code}`);", 1],
  ['console.error("translator_ai_timeout");', 1],
  ['console.warn("translator_ai_discover_timeout");', 1],
  ["const { error } = console;", 1],
  ['console.error("translator_ai_discover_upstream");', 0],
  ["// console.log(page) in a comment\nconst a = 1;", 0],
])("guardrail: no content logging: the Phase 3 check catches %s", (code, count) => {
  const wrong = consoleUses(code).filter((use) => use.method !== "error" || use.literal === null || !DISCOVER_LOG_CODES.includes(use.literal));
  expect(wrong).toHaveLength(count);
});

/** What Phase 3 code must never use: storage of any kind, the database or files. */
const PHASE3_STORAGE: [string, RegExp][] = [
  ["browser storage", /\b(?:localStorage|sessionStorage|indexedDB)\b|\bcaches\s*\./],
  ["cookies", /\bdocument\s*\.\s*cookie\b|\bcookies\s*\(|set-cookie/i],
  ["a file write", /\b(?:writeFile|appendFile|createWriteStream|mkdir)(?:Sync)?\s*\(/],
];
const STORAGE_MODULES = (module: string) => /supabase|^(?:node:)?fs(?:\/promises)?$|^next\/headers$|redis|^@vercel\/(?:kv|blob|postgres)/i.test(module);

it("guardrail: no storage: no Phase 3 file stores anything: no browser storage, cookies, files, Supabase or other store", () => {
  for (const [name, pattern] of PHASE3_STORAGE) expect(filesMatching(phase3Sources, pattern), name).toEqual([]);
  expect(filesImporting(phase3Sources, STORAGE_MODULES)).toEqual([]);
});

it.each([
  ['import { cookies } from "next/headers";', true],
  ['import { writeFile } from "node:fs/promises";', true],
  ['const { createClient } = require("@supabase/supabase-js");', true],
  ['import { kv } from "@vercel/kv";', true],
  ['import { z } from "zod";', false],
])("guardrail: no storage: the Phase 3 check catches %s", (code, caught) => {
  expect(importedModules(code).some(STORAGE_MODULES)).toBe(caught);
});

it("guardrail: no storage: every OpenAI call sets store: false", () => {
  const code = stripComments(readSource(phase3File("src/features/translator/ai/client.ts")));
  const calls = [...code.matchAll(/responses\s*\.\s*create\s*\(/g)];
  // The interview and intro call (Phase 2) and the web search call (Phase 3).
  expect(calls.length).toBeGreaterThanOrEqual(2);
  for (const call of calls) {
    const body = code.slice(call.index, call.index + 1_500);
    expect(body, `responses.create at line ${code.slice(0, call.index).split("\n").length}`).toMatch(/\bstore\s*:\s*false\b/);
  }
  expect(code).not.toMatch(/\bstore\s*:\s*true\b/);
});

it("guardrail: key stays on the server: only ai/client.ts imports openai or reads process.env, in the whole Translator", () => {
  expect(filesImporting(sources, (module) => module === "openai" || module.startsWith("openai/"))).toEqual([
    "src/features/translator/ai/client.ts",
  ]);
  expect(filesMatching(sources, /\bprocess\s*\.\s*env\b/)).toEqual(["src/features/translator/ai/client.ts"]);
  // The discover route gets the key's user (`createWebSearchCall()`) from ai/client.ts, never the key.
  expect(readSource(phase3File("src/app/api/translator/discover/route.ts"))).not.toMatch(/OPENAI_API_KEY|process\s*\.\s*env/);
});

/** Server-side network modules: only the page fetcher may use them. */
const NETWORK_MODULES = (module: string) =>
  /^(?:node:)?(?:http|https|http2|net|tls|dgram|dns|dns\/promises)$|^(?:undici|axios|node-fetch|got|ws|puppeteer|playwright)/.test(module);

it("guardrail: network: only discovery/fetch-page.ts uses the network on the server", () => {
  expect(filesImporting(sources, NETWORK_MODULES)).toEqual(["src/features/translator/discovery/fetch-page.ts"]);
  // No Phase 3 file calls fetch() or opens another connection: the browser's request is passed in as a value.
  expect(filesMatching(phase3Sources, /(?<![.\w])fetch\s*\(|\bXMLHttpRequest\b|\bnew\s+WebSocket\b|\bEventSource\b/)).toEqual([]);
});

it.each([
  ['import http from "node:http";', true],
  ['import { lookup } from "node:dns/promises";', true],
  ['import { fetch } from "undici";', true],
  ['import { DISCOVERY_LIMITS } from "./limits";', false],
])("guardrail: network: the check catches %s", (code, caught) => {
  expect(importedModules(code).some(NETWORK_MODULES)).toBe(caught);
});

it("guardrail: LinkedIn: the web search tool is told never to search linkedin.com", () => {
  const code = stripComments(readSource(phase3File("src/features/translator/ai/client.ts")));
  expect(code).toMatch(/blocked_domains\s*:\s*\[\s*["']linkedin\.com["']\s*\]/);
});

it("guardrail: nothing is sent to a business: no code sends email, and the route only answers POST", () => {
  const MAIL = (module: string) => /nodemailer|smtp|sendgrid|^resend$|mailgun|postmark|@aws-sdk\/client-ses/i.test(module);
  expect(filesImporting(sources, MAIL)).toEqual([]);
  // A mailto: link would open the user's mail program from our screen: none in the Phase 3 UI.
  const ui = phase3Sources.filter((path) => repoPath(path).includes("/ui/discovery/"));
  expect(filesMatching(ui, /["'`]mailto:/)).toEqual([]);
  const route = stripComments(readSource(phase3File("src/app/api/translator/discover/route.ts")));
  expect([...route.matchAll(/export\s+(?:async\s+)?function\s+([A-Z]+)/g)].map((match) => match[1])).toEqual(["POST"]);
});

it("guardrail: the ranking is untouched: no Phase 3 file imports the ranking, and the ranking imports no Phase 3 file", () => {
  expect(filesImporting(phase3Sources, (module) => /(?:^|\/)ranking(?:\/|$)/.test(module))).toEqual([]);
  const ranking = sources.filter((path) => repoPath(path).startsWith("src/features/translator/ranking/"));
  expect(ranking.length).toBeGreaterThan(3);
  expect(filesImporting(ranking, (module) => /(?:^|\/)discovery(?:\/|$)/.test(module))).toEqual([]);
});

// ---------------------------------------------------------------------------------------------
// Rule 9: discovery never changes the shortlist
// ---------------------------------------------------------------------------------------------

it("guardrail: the shortlist's order, scores and reasons are the same before and after discovery", async () => {
  const file = await loadFile(toArrayBuffer(readFileSync(SAMPLE_PATH)));
  const before = rank(file.records, BUSINESS_OWNER_BRIEF);
  const records = structuredClone(file.records);
  const frozen = structuredClone(before);

  // Find contacts for the top three rows, with their real (synthetic) six fields, on a web where nothing is found.
  const shortlist = before.shortlist.slice(0, 3);
  const shown: ShownRow[] = before.shortlist.map((row) => ({ recordId: row.record.normalized.recordId, rank: row.rank }));
  const harness = createDiscoverHarness(T01, { webSearch: NOTHING_FOUND_SEARCH, fetchPage: quietPages().fetchPage });
  let state = shortlist.reduce(
    (next: DiscoveryState, row) => discoveryReducer(next, { type: "toggle", row, shown }),
    initialDiscoveryState,
  );
  expect(Object.keys(state.ticked)).toHaveLength(3);
  state = discoveryReducer(discoveryReducer(state, { type: "open-confirm", shown }), { type: "confirm", shown });
  state = await runDiscovery(harness, state);
  expect(Object.values(state.runs).filter((entry) => entry.status === "done")).toHaveLength(3);

  // The ranking's inputs and its result are exactly as they were, and ranking again gives the same list.
  expect(file.records).toEqual(records);
  expect(before).toEqual(frozen);
  const after = rank(file.records, BUSINESS_OWNER_BRIEF);
  expect(goldenRows(after)).toEqual(goldenRows(before));
  expect(after).toEqual(before);
});
