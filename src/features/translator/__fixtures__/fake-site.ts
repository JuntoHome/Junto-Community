import type { PdfReader } from "../discovery/pdf-text";
import { vi } from "vitest";
import { createPageFetcher, type DnsLookup, type PinnedRequest, type RawResponse, type ResolvedAddress } from "../discovery/fetch-page";

/**
 * A fake DNS and a fake site for the real page fetcher (`discovery/fetch-page.ts`, TR-60), so its
 * safety rules run as they do in production with nothing reaching the network. Moved here from
 * `discovery/fetch-page.test.ts` in TR-68, so the Phase 3 guardrail tests use the same fakes.
 *
 * - `fakeDns(table)`: each host's addresses; an unknown host fails as a real lookup does.
 * - `fakeSite(pages)`: answers by the exact address and records every request; an unlisted
 *   `robots.txt` is a 404, any other unlisted address throws.
 * - `fakePageFetcher(pages, dns)`: the real fetcher over both.
 *
 * Test-only. App code must never import anything from __fixtures__.
 */

/** The fixed clock of every fake fetcher. */
export const FAKE_SITE_NOW = new Date("2026-12-01T12:00:00.000Z");
/** Public addresses the fake DNS gives. Nothing ever connects to them. */
export const PUBLIC_V4 = "93.184.215.14";
export const OTHER_PUBLIC_V4 = "93.184.215.15";

/** A fake DNS: each host's addresses. An unknown host fails as a real lookup does. */
export function fakeDns(table: Record<string, string[]>) {
  const asked: string[] = [];
  const lookup = vi.fn<DnsLookup>(async (host) => {
    asked.push(host);
    const addresses = table[host];
    if (addresses === undefined) throw Object.assign(new Error(`getaddrinfo ENOTFOUND ${host}`), { code: "ENOTFOUND" });
    return addresses.map((address): ResolvedAddress => ({ address, family: address.includes(":") ? 6 : 4 }));
  });
  return { lookup, asked };
}

export type FakeResponse = {
  status?: number;
  headers?: Record<string, string>;
  /** The body, as chunks. */
  chunks?: (string | Uint8Array)[];
};

export type SentRequest = { url: string; address: ResolvedAddress; headers: Record<string, string>; signal: AbortSignal };

/**
 * A fake site, answered by the exact address. A `robots.txt` that isn't listed is a 404, as on
 * most sites; any other unlisted address fails the test.
 */
export function fakeSite(pages: Record<string, FakeResponse>) {
  const sent: SentRequest[] = [];
  const closed: string[] = [];
  const request = vi.fn<PinnedRequest>(async ({ url, address, headers, signal }) => {
    sent.push({ url: url.href, address, headers: { ...headers }, signal });
    const page = pages[url.href] ?? (url.pathname === "/robots.txt" ? { status: 404 } : undefined);
    if (page === undefined) throw new Error(`fake site: no page for ${url.href}`);
    const lowerHeaders = Object.fromEntries(Object.entries(page.headers ?? {}).map(([key, value]) => [key.toLowerCase(), value]));
    const response: RawResponse = {
      status: page.status ?? 200,
      header: (name) => lowerHeaders[name] ?? null,
      body: (async function* () {
        for (const chunk of page.chunks ?? []) yield typeof chunk === "string" ? new TextEncoder().encode(chunk) : chunk;
      })(),
      close: () => closed.push(url.href),
    };
    return response;
  });
  return { request, sent, closed };
}

export const HTML = { "content-type": "text/html; charset=utf-8" };
export const page = (html: string, extra: FakeResponse = {}): FakeResponse => ({ status: 200, headers: HTML, chunks: [html], ...extra });
export const redirect = (location: string, status = 301): FakeResponse => ({ status, headers: { location } });
export const robots = (text: string): FakeResponse => ({ status: 200, headers: { "content-type": "text/plain" }, chunks: [text] });

/** The real `createPageFetcher()` over a fake DNS and a fake site, with the fixed clock. */
export function fakePageFetcher(pages: Record<string, FakeResponse>, dns: Record<string, string[]> = {}, deps: { readPdf?: PdfReader } = {}) {
  const { lookup, asked } = fakeDns({ "acme.example": [PUBLIC_V4], ...dns });
  const site = fakeSite(pages);
  const fetchPage = createPageFetcher({ lookup, request: site.request, now: () => FAKE_SITE_NOW, ...deps });
  return { fetchPage, lookup, asked, ...site };
}
