import "server-only";

/**
 * Safe page fetching (TR-60): the only file in the Translator that fetches web pages.
 *
 * Capability: `createPageFetcher()` gives the real `PageFetcher` (`types.ts`). Our server reading
 * an address it was given is a well-known way to reach internal services (SSRF), so every page
 * goes through every rule of the code guide's section 7, in this order, and again after each
 * redirect:
 * 1. `http` or `https`, port 80 or 443, no user name or password (`bad_url`).
 * 2. A host name, never an IP address, and none of `localhost`, `.local`, `.internal` (the rules
 *    of `parsePublicUrl()`, `schema.ts`); then every address DNS gives for it must be public
 *    (`blocked_address`). The connection then goes to the checked address only (DNS pinning), so
 *    a second DNS answer can't swap in a private one.
 *    Sites we never read, whatever their `robots.txt` says, are refused before any DNS lookup
 *    (`blocked_site`): LinkedIn (`NEVER_READ_SITES`).
 * 3. The site's `robots.txt` allows the page for our user agent (`robots`). Read once per site
 *    per fetcher, through this same safe path; a `robots.txt` that can't be read allows the page.
 * 4. One GET with a fixed, honest user agent: no cookies, no `Authorization`, never a login.
 *    Redirects are followed here, at most `fetching.maxRedirects` (`too_many_redirects`).
 * 5. A 401, 402 or 403 is a login or paywall (`login_or_paywall`); any other status outside 2xx
 *    is `http_error`. Only `text/html`, `text/plain` and PDF are read (`wrong_type`), as a stream that
 *    stops at `fetching.maxPageBytes`, or `maxPdfBytes` for a PDF (`too_big`). A PDF is turned into
 *    text by `pdf-text.ts`; one with no text layer is `no_text`. The whole page, DNS and `robots.txt`
 *    included, must finish within `time.pageFetchTimeoutMs` (`timeout`).
 * The codes are `PAGE_FETCH_CODES` (`schema.ts`), the same the fake web (TR-59) gives.
 * The DNS lookup, the request and the clock are parameters, so tests run without the network.
 * Build one fetcher per request to the discover route (code guide section 4): its `robots.txt`
 * memory lives only as long as that request.
 * Privacy: sends only the address, the user agent and what it accepts. Never throws, never logs,
 * and never returns an error's message.
 */
import { lookup as systemDnsLookup } from "node:dns/promises";
import http from "node:http";
import https from "node:https";
import { BlockList, isIP, type LookupFunction } from "node:net";
import { pipeline, type Transform } from "node:stream";
import { createBrotliDecompress, createGunzip, createInflate } from "node:zlib";
import { withTimeout } from "../ai/guardrails";
import { DISCOVERY_LIMITS } from "./limits";
import { type PdfReader, readPdf } from "./pdf-text";
import { parsePublicUrl } from "./schema";
import type { PageFetchCode, PageFetchResult, PageFetcher } from "./types";

const { fetching, sizes, time } = DISCOVERY_LIMITS;

/** The product token sites name in `robots.txt` to give rules to the JCA Translator. */
export const ROBOTS_AGENT = "JCA-Translator";

/** The one user agent of every request: names the JCA Translator and links to JCA. Never a browser's. */
export const USER_AGENT = `${ROBOTS_AGENT}/1.0 (Junto Community Alliance; +https://www.juntocommunity.org)`;

/** The only headers ever sent. No cookie, no `Authorization`, nothing from the file. */
const PAGE_HEADERS = Object.freeze({
  "user-agent": USER_AGENT,
  accept: "text/html, application/pdf;q=0.9, text/plain;q=0.9",
  "accept-encoding": "gzip, deflate, br",
});
const ROBOTS_HEADERS = Object.freeze({ ...PAGE_HEADERS, accept: "text/plain" });

// ---------------------------------------------------------------------------------------------
// Public addresses
// ---------------------------------------------------------------------------------------------

/** IPv4 ranges that are never fetched: everything not routed on the public internet (IANA special-purpose registry). */
const BLOCKED_IPV4: readonly (readonly [string, number])[] = [
  ["0.0.0.0", 8], // "this network"
  ["10.0.0.0", 8], // private
  ["100.64.0.0", 10], // carrier-grade NAT
  ["127.0.0.0", 8], // loopback
  ["169.254.0.0", 16], // link-local, with the cloud metadata address 169.254.169.254
  ["172.16.0.0", 12], // private
  ["192.0.0.0", 24], // IETF protocol assignments
  ["192.0.2.0", 24], // documentation
  ["192.88.99.0", 24], // old 6to4 relays
  ["192.168.0.0", 16], // private
  ["198.18.0.0", 15], // benchmarking
  ["198.51.100.0", 24], // documentation
  ["203.0.113.0", 24], // documentation
  ["224.0.0.0", 4], // multicast
  ["240.0.0.0", 4], // reserved, with the broadcast address 255.255.255.255
];

/**
 * IPv6 ranges inside global unicast (2000::/3) that are still never fetched. Everything outside
 * 2000::/3 is refused anyway: `::`, `::1`, IPv4 written inside IPv6 (`::ffff:0:0/96`), NAT64
 * (`64:ff9b::/96`), unique local (`fc00::/7`), link-local (`fe80::/10`) and multicast (`ff00::/8`).
 */
const BLOCKED_IPV6_GLOBAL: readonly (readonly [string, number])[] = [
  ["2001::", 23], // IETF protocol assignments, with Teredo (2001::/32), which carries an IPv4 address
  ["2001:db8::", 32], // documentation
  ["2002::", 16], // 6to4, which carries an IPv4 address
  ["3fff::", 20], // documentation
];

const blockedIpv4 = new BlockList();
for (const [network, prefix] of BLOCKED_IPV4) blockedIpv4.addSubnet(network, prefix, "ipv4");
const globalIpv6 = new BlockList();
globalIpv6.addSubnet("2000::", 3, "ipv6");
const blockedIpv6 = new BlockList();
for (const [network, prefix] of BLOCKED_IPV6_GLOBAL) blockedIpv6.addSubnet(network, prefix, "ipv6");

/** True when `address` is an IP address on the public internet. Anything else, a zone ID included, is false. */
export function isPublicAddress(address: string): boolean {
  if (address.includes("%")) return false;
  switch (isIP(address)) {
    case 4:
      return !blockedIpv4.check(address, "ipv4");
    case 6:
      return globalIpv6.check(address, "ipv6") && !blockedIpv6.check(address, "ipv6");
    default:
      return false;
  }
}

// ---------------------------------------------------------------------------------------------
// robots.txt (RFC 9309)
// ---------------------------------------------------------------------------------------------

/** One `Allow` or `Disallow` line. */
export type RobotsRule = { allow: boolean; pattern: string };

/**
 * The rules of a `robots.txt` that apply to `agent`: every group naming it (any case, any
 * version after `/`), or else every `*` group, or else none (everything allowed).
 */
export function robotsRulesFor(text: string, agent: string): RobotsRule[] {
  const groups: { agents: string[]; rules: RobotsRule[] }[] = [];
  let current: (typeof groups)[number] | null = null;
  let readingAgents = false;
  for (const rawLine of text.split(/\r\n|\r|\n/)) {
    const line = rawLine.replace(/#.*/, "").trim();
    const colon = line.indexOf(":");
    if (colon < 0) continue;
    const key = line.slice(0, colon).trim().toLowerCase();
    const value = line.slice(colon + 1).trim();
    if (key === "user-agent") {
      if (current === null || !readingAgents) {
        current = { agents: [], rules: [] };
        groups.push(current);
      }
      current.agents.push(value.split("/")[0].trim().toLowerCase());
      readingAgents = true;
    } else if (key === "allow" || key === "disallow") {
      readingAgents = false;
      // An empty `Disallow:` allows everything: it adds no rule.
      if (current !== null && value !== "") current.rules.push({ allow: key === "allow", pattern: value });
    }
  }
  const name = agent.toLowerCase();
  const named = groups.filter((group) => group.agents.includes(name));
  const chosen = named.length > 0 ? named : groups.filter((group) => group.agents.includes("*"));
  return chosen.flatMap((group) => group.rules);
}

/**
 * True when `path` (path and query) matches a robots pattern: a prefix match, where `*` is any
 * run of characters and a final `$` ends the path. A loop, not a regular expression, so a
 * pattern full of `*` can't make it slow.
 */
function matchesRobotsPattern(path: string, pattern: string): boolean {
  const glob = pattern.endsWith("$") ? pattern.slice(0, -1) : `${pattern}*`;
  let p = 0;
  let g = 0;
  let star = -1;
  let resumeAt = 0;
  while (p < path.length) {
    if (g < glob.length && glob[g] === "*") {
      star = g++;
      resumeAt = p;
    } else if (g < glob.length && glob[g] === path[p]) {
      p++;
      g++;
    } else if (star >= 0) {
      g = star + 1;
      p = ++resumeAt;
    } else {
      return false;
    }
  }
  while (g < glob.length && glob[g] === "*") g++;
  return g === glob.length;
}

/** True when `rules` allow `path`: the longest matching rule wins, and `Allow` wins a tie. `/robots.txt` is always allowed. */
export function robotsAllows(rules: readonly RobotsRule[], path: string): boolean {
  if (path === "/robots.txt") return true;
  let best: RobotsRule | null = null;
  for (const rule of rules) {
    if (!matchesRobotsPattern(path, rule.pattern)) continue;
    const longer = best === null || rule.pattern.length > best.pattern.length;
    const tieAllows = best !== null && rule.pattern.length === best.pattern.length && rule.allow;
    if (longer || tieAllows) best = rule;
  }
  return best === null || best.allow;
}

// ---------------------------------------------------------------------------------------------
// Dependencies
// ---------------------------------------------------------------------------------------------

/** One address DNS gave for a host. */
export type ResolvedAddress = { address: string; family: 4 | 6 };

/** Every address of `host`. Throws or returns none when the host doesn't exist. */
export type DnsLookup = (host: string) => Promise<readonly ResolvedAddress[]>;

/** A response as the fetcher reads it. */
export type RawResponse = {
  status: number;
  /** A header by its lowercase name, or null. */
  header: (name: string) => string | null;
  /** The body in chunks, already unpacked from gzip, deflate or brotli. */
  body: AsyncIterable<Uint8Array>;
  /** Stops reading and closes the connection. */
  close: () => void;
};

/**
 * One GET of `url` that connects to `address` and nowhere else, sends exactly `headers`, never
 * follows a redirect and stops when `signal` aborts. Throws when the site can't be reached.
 */
export type PinnedRequest = (request: {
  url: URL;
  address: ResolvedAddress;
  headers: Readonly<Record<string, string>>;
  signal: AbortSignal;
}) => Promise<RawResponse>;

export type PageFetcherDeps = {
  lookup: DnsLookup;
  request: PinnedRequest;
  /** Turns a PDF into text (`pdf-text.ts`). */
  readPdf: PdfReader;
  /** The clock for `fetchedAt`. */
  now: () => Date;
};

/** The real DNS: every address of the host, as the system resolves it. */
const systemLookup: DnsLookup = async (host) =>
  (await systemDnsLookup(host, { all: true })).map(({ address, family }) => ({ address, family: family === 6 ? 6 : 4 }));

/**
 * A DNS lookup for one connection that answers with `pinned` only, whatever the host: how the
 * real request connects to the checked address and nowhere else. Handles both forms Node uses
 * (`all` for Happy Eyeballs, or one address). TLS still checks the certificate against the host name.
 */
export function pinnedLookup(pinned: ResolvedAddress): LookupFunction {
  return (_hostname, options, callback) => {
    if (options.all) callback(null, [{ address: pinned.address, family: pinned.family }]);
    else callback(null, pinned.address, pinned.family);
  };
}

/** Unpackers for the content encodings we accept. */
const UNPACKERS: Readonly<Record<string, () => Transform>> = {
  gzip: createGunzip,
  "x-gzip": createGunzip,
  deflate: createInflate,
  br: createBrotliDecompress,
};

/**
 * The real request: Node's `http` or `https`, with `pinnedLookup()`. A fresh connection each
 * time (`agent: false`), so nothing is shared between requests; Node keeps no cookies.
 */
const nodeRequest: PinnedRequest = ({ url, address, headers, signal }) =>
  new Promise((resolve, reject) => {
    const transport = url.protocol === "https:" ? https : http;
    const outgoing = transport.request(
      url,
      { method: "GET", headers: { ...headers }, signal, agent: false, lookup: pinnedLookup(address) },
      (incoming) => {
        // Errors reach whoever reads the body; this listener only stops an unread one crashing the process.
        incoming.on("error", () => {});
        const header = (name: string) => {
          const value = incoming.headers[name];
          return Array.isArray(value) ? value.join(", ") : (value ?? null);
        };
        const encoding = (header("content-encoding") ?? "").trim().toLowerCase();
        let body: AsyncIterable<Uint8Array> = incoming;
        let unpacker: Transform | null = null;
        if (encoding !== "" && encoding !== "identity") {
          const make = UNPACKERS[encoding];
          if (make === undefined) {
            incoming.destroy();
            reject(new Error("unsupported encoding"));
            return;
          }
          unpacker = make();
          body = pipeline(incoming, unpacker, () => {});
        }
        resolve({
          status: incoming.statusCode ?? 0,
          header,
          body,
          close: () => {
            unpacker?.destroy();
            incoming.destroy();
          },
        });
      },
    );
    outgoing.on("error", reject);
    outgoing.end();
  });

// ---------------------------------------------------------------------------------------------
// The fetcher
// ---------------------------------------------------------------------------------------------

type Refused = { ok: false; code: PageFetchCode };
const refuse = (code: PageFetchCode): Refused => ({ ok: false, code });

/**
 * Sites never read, on any subdomain (`www.`, `uk.`): LinkedIn, whose terms forbid automated
 * reading (TR-57 question 7). The web search already blocks it (`ai/client.ts`), but a page the AI
 * reports, a business's own website or a redirect can still lead there, so the fetcher refuses it too.
 */
export const NEVER_READ_SITES: readonly string[] = ["linkedin.com"];

/** True when `hostname` is one of `NEVER_READ_SITES` or a subdomain of one; any case, a trailing dot ignored. */
export function isNeverReadSite(hostname: string): boolean {
  const host = hostname.toLowerCase().replace(/\.$/, "");
  return NEVER_READ_SITES.some((site) => host === site || host.endsWith(`.${site}`));
}

/** Statuses that mean a login, a payment or a "prove you're human" check: never gone past. */
const LOGIN_OR_PAYWALL_STATUSES = new Set([401, 402, 403]);
/** Redirect statuses, followed only when they carry a `Location`. */
const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);
/** PDFs: read as text by `pdf-text.ts`. */
const PDF_TYPE = /^\s*application\/pdf\s*(;|$)/i;
/** Content types that are read as they are: HTML and plain text. */
const READABLE_TYPE = /^\s*text\/(html|plain)\s*(;|$)/i;
const ROBOTS_TYPE = /^\s*text\/plain\s*(;|$)/i;
/** The charset named in a content type. */
const CHARSET = /;\s*charset\s*=\s*["']?([^;"'\s]+)/i;

const isSuccess = (status: number) => status >= 200 && status < 300;

/** A host written as an IP address, IPv6 in brackets included. */
const isIpHost = (hostname: string) => isIP(hostname.replace(/^\[|\]$/g, "")) !== 0;

/** The body as text, in its declared charset when the runtime knows it, else UTF-8. */
function decodeBody(bytes: Uint8Array, contentType: string): string {
  const label = CHARSET.exec(contentType)?.[1];
  try {
    return new TextDecoder(label ?? "utf-8").decode(bytes);
  } catch {
    return new TextDecoder("utf-8").decode(bytes);
  }
}

/** The whole body, or `too_big` as soon as it passes `maxBytes` (declared or read). */
async function readBody(response: RawResponse, maxBytes: number = fetching.maxPageBytes): Promise<{ ok: true; bytes: Uint8Array } | Refused> {
  const declared = Number(response.header("content-length"));
  if (Number.isFinite(declared) && declared > maxBytes) {
    response.close();
    return refuse("too_big");
  }
  const chunks: Uint8Array[] = [];
  let total = 0;
  for await (const chunk of response.body) {
    total += chunk.byteLength;
    if (total > maxBytes) {
      response.close();
      return refuse("too_big");
    }
    chunks.push(chunk);
  }
  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return { ok: true, bytes };
}

/**
 * The real `PageFetcher`. Pass `deps` only in tests: the real DNS, request and clock are the
 * defaults. Never throws and never logs: every failure is `{ ok: false, code }`.
 */
export function createPageFetcher(deps: Partial<PageFetcherDeps> = {}): PageFetcher {
  const lookup = deps.lookup ?? systemLookup;
  const request = deps.request ?? nodeRequest;
  const toText = deps.readPdf ?? readPdf;
  const now = deps.now ?? (() => new Date());
  /** Each site's `robots.txt` rules, read once; null when it couldn't be read (the page is allowed). */
  const robotsBySite = new Map<string, Promise<RobotsRule[] | null>>();

  /** Rules 1 and 2: a well-formed public address, and the checked IP address to connect to. */
  async function checkAddress(raw: string): Promise<{ ok: true; url: URL; address: ResolvedAddress } | Refused> {
    if (raw.length > sizes.urlChars || !URL.canParse(raw)) return refuse("bad_url");
    const url = new URL(raw);
    if (url.protocol !== "http:" && url.protocol !== "https:") return refuse("bad_url");
    if (url.username !== "" || url.password !== "") return refuse("bad_url");
    if (url.port !== "" && url.port !== "80" && url.port !== "443") return refuse("bad_url");
    if (isIpHost(url.hostname) || parsePublicUrl(url.href) === null) return refuse("blocked_address");
    if (isNeverReadSite(url.hostname)) return refuse("blocked_site");
    const addresses = await lookup(url.hostname);
    if (addresses.length === 0) return refuse("unreachable");
    if (!addresses.every(({ address }) => isPublicAddress(address))) return refuse("blocked_address");
    // Every address is public; IPv4 first, as not every host can reach IPv6.
    const address = addresses.find(({ family }) => family === 4) ?? addresses[0];
    return { ok: true, url, address };
  }

  /** Rule 3: whether the site's `robots.txt` allows `url`. */
  async function robotsAllow(url: URL, signal: AbortSignal): Promise<boolean> {
    let rules = robotsBySite.get(url.origin);
    if (rules === undefined) {
      rules = readRobots(url.origin, signal);
      robotsBySite.set(url.origin, rules);
    }
    const found = await rules;
    // A read cut short by this page's time limit is tried again for the next page.
    if (signal.aborted) robotsBySite.delete(url.origin);
    return found === null || robotsAllows(found, url.pathname + url.search);
  }

  /** The site's `robots.txt` rules for our agent, through the same safe path; null when it can't be read. */
  async function readRobots(origin: string, signal: AbortSignal): Promise<RobotsRule[] | null> {
    try {
      const loaded = await follow(`${origin}/robots.txt`, signal, false);
      if (!loaded.ok) return null;
      const { response } = loaded;
      const contentType = response.header("content-type") ?? "";
      if (!isSuccess(response.status) || !ROBOTS_TYPE.test(contentType)) {
        response.close();
        return null;
      }
      const body = await readBody(response);
      return body.ok ? robotsRulesFor(decodeBody(body.bytes, contentType), ROBOTS_AGENT) : null;
    } catch {
      return null;
    }
  }

  /**
   * Rules 1 to 4 for `raw` and every redirect after it: the response that isn't a redirect, and
   * the address it came from. `checkRobots` is false only for `robots.txt` itself.
   */
  async function follow(
    raw: string,
    signal: AbortSignal,
    checkRobots: boolean,
  ): Promise<{ ok: true; url: URL; response: RawResponse } | Refused> {
    let next = raw;
    for (let redirects = 0; ; redirects++) {
      const checked = await checkAddress(next);
      if (!checked.ok) return checked;
      const { url, address } = checked;
      if (checkRobots && !(await robotsAllow(url, signal))) return refuse("robots");
      const headers = checkRobots ? PAGE_HEADERS : ROBOTS_HEADERS;
      const response = await request({ url, address, headers, signal });
      const location = response.header("location");
      if (!REDIRECT_STATUSES.has(response.status) || location === null) return { ok: true, url, response };
      response.close();
      if (redirects >= fetching.maxRedirects) return refuse("too_many_redirects");
      if (!URL.canParse(location, url)) return refuse("bad_url");
      next = new URL(location, url).href;
    }
  }

  /** One page, through every rule. Never throws. */
  async function readPage(raw: unknown, signal: AbortSignal): Promise<PageFetchResult> {
    if (typeof raw !== "string") return refuse("bad_url");
    try {
      const loaded = await follow(raw, signal, true);
      if (!loaded.ok) return loaded;
      const { url, response } = loaded;
      const { status } = response;
      if (LOGIN_OR_PAYWALL_STATUSES.has(status)) {
        response.close();
        return refuse("login_or_paywall");
      }
      if (!isSuccess(status)) {
        response.close();
        return refuse("http_error");
      }
      const contentType = response.header("content-type") ?? "";
      const isPdf = PDF_TYPE.test(contentType);
      if (!isPdf && !READABLE_TYPE.test(contentType)) {
        response.close();
        return refuse("wrong_type");
      }
      const body = await readBody(response, isPdf ? fetching.maxPdfBytes : fetching.maxPageBytes);
      if (!body.ok) return body;
      if (isPdf) {
        const html = await toText(body.bytes, () => signal.aborted);
        return html === null ? refuse("no_text") : { ok: true, finalUrl: url.href, status, html, fetchedAt: now().toISOString() };
      }
      return { ok: true, finalUrl: url.href, status, html: decodeBody(body.bytes, contentType), fetchedAt: now().toISOString() };
    } catch {
      return refuse(signal.aborted ? "timeout" : "unreachable");
    }
  }

  return (url) => {
    const controller = new AbortController();
    return withTimeout(readPage(url, controller.signal), time.pageFetchTimeoutMs, () => {
      controller.abort();
      return refuse("timeout");
    });
  };
}
