import { readFileSync } from "node:fs";
import { vi } from "vitest";
import { z } from "zod";
import { DISCOVERY_LIMITS } from "../discovery/limits";
import { fromResearchTransport, researchReplySchema } from "../discovery/reply-schema";
import { discoveryInputSchema } from "../discovery/schema";
import type { PageFetchResult, PageFetcher, WebSearchCall, WebSearchErrorCode, WebSearchRequest, WebSearchResult } from "../discovery/types";

/**
 * The fake web (TR-59): a small made-up internet, so every contact discovery test runs offline,
 * gives the same result every time and costs nothing. One fake web for all of Phase 3: extend
 * this one, never write a second.
 *
 * - `createFakeWeb(world)` gives a `webSearch` (a `WebSearchCall`) that answers by the **exact
 *   query string**, a `fetchPage` (a `PageFetcher`) that answers by the **exact address**, and
 *   `calls`, every search request and page address in order. Both are `vi.fn`s.
 * - Strict, like the fake AI: a query or address the world doesn't have throws, so a test can't
 *   pass by accident. A world may set `"otherSearches": "empty"` so research can try every step
 *   without each query being scripted.
 * - A world lives in `web/<name>.json` (`loadWebWorld(name)`) and is checked by `parseWebWorld()`.
 *   Every web address, email and domain in it must use a reserved test domain (`.example`,
 *   `.invalid` or `example.com`), so a fake can never point at a real site or a real person.
 * - The replies follow what the real API returns (TR-57, `docs/translator/PHASE3-WEB-SEARCH-CHECK.md`)
 *   through TR-58's `WebSearchResult`: the reply text, the searches run (1 per call), the queries
 *   actually run, the source addresses and the token usage. There is no count of pages the AI
 *   opened: the real API doesn't give one.
 *
 * No network: this file never fetches, and imports no `openai` or `node:dns` (its test checks).
 * Test-only. App code must never import anything from __fixtures__.
 */

const { fetching } = DISCOVERY_LIMITS;

// ---------------------------------------------------------------------------------------------
// Reserved test domains
// ---------------------------------------------------------------------------------------------

/** True for a host under a domain reserved for tests and examples (RFC 2606, RFC 6761). */
export function isReservedHost(host: string): boolean {
  const name = host.toLowerCase().replace(/\.$/, "");
  return name === "example.com" || name.endsWith(".example.com") || /(^|\.)(example|invalid)$/.test(name);
}

/**
 * A text cut into the pieces a domain can be part of: letters, digits and `.-_%+@`. Everything
 * else (spaces, quotes, `:`, `/`, `<`, `>`) separates pieces, so an address's host, an email, an
 * `@domain` and a bare domain (`site:acme.example`) each end up in a piece of their own. Splitting
 * first keeps the scan linear, even on a page of a megabyte.
 */
const PIECE_SEPARATORS = /[^a-z0-9.\-_%+@]+/i;
/** A domain: dot-separated labels, ending in a label of two or more characters that starts with a letter. */
const DOMAIN = /^(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z][a-z0-9-]*[a-z0-9]$/i;
/** The longest host name DNS allows. */
const MAX_HOST_CHARS = 253;
/** Endings of file names in an address's path, which aren't domains. */
const FILE_ENDINGS = /\.(html?|php|aspx?|pdf|json|txt|xml|js|css|png|jpe?g|gif|svg)$/i;

/** Every domain written in `text`: in web addresses, emails, `@domain` and bare domains. */
function domainsIn(text: string): string[] {
  const found: string[] = [];
  for (const piece of text.split(PIECE_SEPARATORS)) {
    if (!piece.includes(".")) continue;
    const at = piece.lastIndexOf("@");
    const candidate = (at >= 0 ? piece.slice(at + 1) : piece).replace(/^\.+|\.+$/g, "");
    // Longer than any host name: not tested as a domain (the pattern would be slow), checked by its ending.
    if (candidate.length > MAX_HOST_CHARS) found.push(candidate);
    else if (DOMAIN.test(candidate) && (at >= 0 || !FILE_ENDINGS.test(candidate))) found.push(candidate);
  }
  return found;
}

/** Every string inside `value`, with where it is (for the error message). */
function stringsIn(value: unknown, path: string): { path: string; text: string }[] {
  if (typeof value === "string") return [{ path, text: value }];
  if (Array.isArray(value)) return value.flatMap((item, index) => stringsIn(item, `${path}[${index}]`));
  if (typeof value === "object" && value !== null) {
    return Object.entries(value).flatMap(([key, item]) => stringsIn(item, path === "" ? key : `${path}.${key}`));
  }
  return [];
}

// ---------------------------------------------------------------------------------------------
// The world file
// ---------------------------------------------------------------------------------------------

const count = z.number().int().min(0);

/** A full http(s) address. Its domain is checked with the rest of the world. */
const address = z.string().refine((value) => {
  try {
    return ["http:", "https:"].includes(new URL(value).protocol);
  } catch {
    return false;
  }
}, "Must be a full http or https address.");

/** Tokens one call used, as `WebSearchUsage`. Given by the world so cost tests (TR-63) can check exact sums. */
const usageSchema = z
  .strictObject({ inputTokens: count, cachedInputTokens: count, outputTokens: count })
  .refine((usage) => usage.cachedInputTokens <= usage.inputTokens, "cachedInputTokens can't exceed inputTokens.");

/** What a successful search gave, apart from the reply. */
const searchDetails = {
  /** The source addresses (`action.sources`). */
  sources: z.array(address).default([]),
  /** The queries the search really ran. Leave out for "the query as sent"; give another to simulate a changed query (TR-57 Q1). */
  queriesRun: z.array(z.string().min(1)).min(1).optional(),
  /** Searches the call ran. 1, as every real call did with `max_tool_calls: 1` (TR-57 Q2). */
  searchesUsed: count.default(1),
  usage: usageSchema,
};

/** True when `reply` passes the research step's own check (`fromResearchTransport()`, then `researchReplySchema`, TR-62). */
const isResearchReply = (reply: unknown) => researchReplySchema.safeParse(fromResearchTransport(reply)).success;

/** True when `text` is JSON that passes the research step's check. */
const isResearchReplyText = (text: string) => {
  try {
    return isResearchReply(JSON.parse(text));
  } catch {
    return false;
  }
};

/**
 * What a scripted search gives:
 * - `reply`: the AI's evidence JSON in the transport form (`null` for "none"), sent as text as the
 *   real client would. It must pass the research step's own check (`researchReplySchema`, TR-62).
 *   "No results" is `{ "sources": [], "nothingFound": true }`.
 * - `replyText`: AI output in the wrong format: text that isn't JSON, or JSON that fails the
 *   research step's check. Simulates the format failure that gets one retry (TR-62).
 * - `fails`: the call fails with that code (`timeout`, `upstream` or `empty`).
 */
/** Every way a web search call can fail (`WebSearchErrorCode`, Phase 2's codes). */
const SEARCH_FAILURES = ["timeout", "upstream", "empty"] as const satisfies readonly WebSearchErrorCode[];

const searchResultSchema = z.union([
  z.strictObject({
    reply: z.record(z.string(), z.unknown()).refine(isResearchReply, "reply must pass the research reply check (researchReplySchema)."),
    ...searchDetails,
  }),
  z.strictObject({
    replyText: z.string().min(1).refine((text) => !isResearchReplyText(text), "replyText must not be a valid research reply."),
    ...searchDetails,
  }),
  z.strictObject({ fails: z.enum(SEARCH_FAILURES) }),
]);

/** Page failures that have no HTTP form in a world. Timeouts, robots.txt, an unreachable site and a refused address. */
const PAGE_FAILURES = ["timeout", "robots", "unreachable", "blocked_address"] as const;

/**
 * One fake page, answered by its exact address. Simulates, in `fetchPage()`'s terms (code guide
 * section 7): a normal page (`html`), an HTTP error (`status` 400 and up), a blocked page
 * (`status` 401, 402 or 403: a login or paywall), a redirect (`status` 3xx and `redirectTo`), a
 * non-HTML page (`contentType`), a too-large page (`sizeBytes`, the body's declared size, so a
 * world needn't hold a megabyte of text), and `fails` for a timeout, robots.txt, an unreachable
 * site or a refused address.
 */
const pageSchema = z
  .strictObject({
    url: address,
    status: z.number().int().min(100).max(599).default(200),
    contentType: z.string().min(1).default("text/html; charset=utf-8"),
    html: z.string().default(""),
    sizeBytes: count.optional(),
    redirectTo: address.optional(),
    fails: z.enum(PAGE_FAILURES).optional(),
  })
  .refine((page) => (page.redirectTo !== undefined) === (page.status >= 300 && page.status < 400), {
    message: "A redirect has a 3xx status and redirectTo, and only a redirect has them.",
    path: ["redirectTo"],
  })
  .refine((page) => page.fails === undefined || (page.html === "" && page.redirectTo === undefined), {
    message: "A failing page has no html or redirectTo.",
    path: ["fails"],
  });

const worldSchema = z
  .strictObject({
    /** What the world is for and what the right answer is, for the reader. */
    description: z.string().min(1),
    /** The six fields sent for the business, as `discoveryInputSchema` checks them (TR-58). */
    business: discoveryInputSchema,
    searches: z.array(z.strictObject({ query: z.string().min(1), result: searchResultSchema })),
    pages: z.array(pageSchema),
    /** `"empty"`: an unscripted query gets a reply with no evidence instead of throwing. */
    otherSearches: z.literal("empty").optional(),
  })
  .superRefine((world, context) => {
    const queries = world.searches.map((search) => search.query);
    queries.forEach((query, index) => {
      if (queries.indexOf(query) !== index) context.addIssue({ code: "custom", path: ["searches", index, "query"], message: `Query "${query}" is scripted twice.` });
    });
    const urls = world.pages.map((page) => page.url);
    urls.forEach((url, index) => {
      if (urls.indexOf(url) !== index) context.addIssue({ code: "custom", path: ["pages", index, "url"], message: `Page "${url}" is listed twice.` });
    });
    for (const { path, text } of stringsIn(world, "")) {
      for (const domain of domainsIn(text)) {
        if (!isReservedHost(domain)) {
          context.addIssue({
            code: "custom",
            path: path.split(/[.[\]]+/).filter(Boolean),
            message: `"${domain}" isn't a reserved test domain: use .example, .invalid or example.com.`,
          });
        }
      }
    }
  });

/** A checked world: one made-up business and its corner of the web. */
export type WebWorld = z.infer<typeof worldSchema>;

type Issue = z.core.$ZodIssue;

/**
 * Each problem as "path: message". A search result is one of three forms (a union), for which zod
 * says only "Invalid input": the problems of the form it came closest to are given instead.
 */
function describeIssues(issues: readonly Issue[], prefix: readonly PropertyKey[] = []): string[] {
  return issues.flatMap((issue) => {
    const path = [...prefix, ...issue.path];
    if (issue.code === "invalid_union" && issue.errors.length > 0) {
      const closest = issue.errors.reduce((best, branch) => (branch.length < best.length ? branch : best));
      return describeIssues(closest, path);
    }
    return [`${path.map(String).join(".") || "(world)"}: ${issue.message}`];
  });
}

/** Checks a parsed world file. Throws a message naming each problem on a malformed file. */
export function parseWebWorld(raw: unknown): WebWorld {
  const parsed = worldSchema.safeParse(raw);
  if (parsed.success) return parsed.data;
  throw new Error(`fake-web: bad world file\n${describeIssues(parsed.error.issues).join("\n")}`);
}

/** Reads `web/<name>.json` and checks it (`parseWebWorld()`). */
export function loadWebWorld(name: string): WebWorld {
  if (!/^[a-z0-9-]+$/.test(name)) throw new Error(`fake-web: bad world name "${name}"`);
  const text = readFileSync(new URL(`./web/${name}.json`, import.meta.url), "utf8");
  return parseWebWorld(JSON.parse(text));
}

// ---------------------------------------------------------------------------------------------
// The fake web
// ---------------------------------------------------------------------------------------------

/** One recorded call: a search with its whole request, or a page by its address. */
export type FakeWebCall = { kind: "search"; request: WebSearchRequest } | { kind: "page"; url: string };

export type FakeWeb = {
  webSearch: ReturnType<typeof vi.fn<WebSearchCall>>;
  fetchPage: ReturnType<typeof vi.fn<PageFetcher>>;
  /** Every search and page read, in the order they were asked for. */
  calls: FakeWebCall[];
};

export type FakeWebOptions = {
  /** The time every page read reports as `fetchedAt`. A fixed default, so results are the same every run. */
  now?: string;
};

/** The `fetchedAt` of every page read unless a test sets `now`. */
export const FAKE_WEB_NOW = "2026-12-01T12:00:00.000Z";

/** The reply an unscripted query gets when the world sets `"otherSearches": "empty"`: no evidence, no tokens. */
export const EMPTY_SEARCH_REPLY = Object.freeze({ sources: [], nothingFound: true });

type ScriptedResult = WebWorld["searches"][number]["result"];

function searchAnswer(query: string, result: ScriptedResult): WebSearchResult {
  if ("fails" in result) return { ok: false, code: result.fails };
  return {
    ok: true,
    raw: "reply" in result ? JSON.stringify(result.reply) : result.replyText,
    searchesUsed: result.searchesUsed,
    queriesRun: result.queriesRun ?? [query],
    sources: result.sources,
    usage: result.usage,
  };
}

const LOGIN_OR_PAYWALL_STATUSES = new Set([401, 402, 403]);
/** Content types `fetchPage()` reads: HTML and plain text (code guide section 7). */
const READABLE_TYPE = /^\s*text\/(html|plain)\s*(;|$)/i;

/** Gives the world's web to research code under test. */
export function createFakeWeb(world: WebWorld, options: FakeWebOptions = {}): FakeWeb {
  const searches = new Map(world.searches.map((search) => [search.query, search.result]));
  const pages = new Map(world.pages.map((page) => [page.url, page]));
  const fetchedAt = options.now ?? FAKE_WEB_NOW;
  const calls: FakeWebCall[] = [];

  const webSearch = vi.fn<WebSearchCall>(async (request) => {
    calls.push({ kind: "search", request });
    const result = searches.get(request.query);
    if (result !== undefined) return searchAnswer(request.query, result);
    if (world.otherSearches === "empty") {
      return searchAnswer(request.query, { reply: EMPTY_SEARCH_REPLY, sources: [], searchesUsed: 1, usage: { inputTokens: 0, cachedInputTokens: 0, outputTokens: 0 } });
    }
    throw new Error(`fake-web: no scripted search for "${request.query}"`);
  });

  /** Reads `url`, following redirects inside the fake web: at most `maxRedirects`, as the real fetcher. */
  const read = (url: string, redirects: number): PageFetchResult => {
    const page = pages.get(url);
    if (page === undefined) throw new Error(`fake-web: no page for "${url}"`);
    if (page.fails !== undefined) return { ok: false, code: page.fails };
    if (page.redirectTo !== undefined) {
      if (redirects >= fetching.maxRedirects) return { ok: false, code: "too_many_redirects" };
      return read(page.redirectTo, redirects + 1);
    }
    if (LOGIN_OR_PAYWALL_STATUSES.has(page.status)) return { ok: false, code: "login_or_paywall" };
    if (page.status >= 400) return { ok: false, code: "http_error" };
    if (!READABLE_TYPE.test(page.contentType)) return { ok: false, code: "wrong_type" };
    if ((page.sizeBytes ?? Buffer.byteLength(page.html, "utf8")) > fetching.maxPageBytes) return { ok: false, code: "too_big" };
    return { ok: true, finalUrl: url, status: page.status, html: page.html, fetchedAt };
  };

  const fetchPage = vi.fn<PageFetcher>(async (url) => {
    calls.push({ kind: "page", url });
    return read(url, 0);
  });

  return { webSearch, fetchPage, calls };
}

/** `world` with no links on its pages: the contact pages turn up only through a search, as on a site whose menu a script draws. */
export function withoutLinks(world: WebWorld): WebWorld {
  return { ...world, pages: world.pages.map((page) => ({ ...page, html: page.html.replace(/<a href="\/[^"]*">([^<]*)<\/a>/g, "$1") })) };
}
