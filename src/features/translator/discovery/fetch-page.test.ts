import { afterEach, describe, expect, it, vi } from "vitest";
import { createFakeWeb, parseWebWorld } from "../__fixtures__/fake-web";
import {
  FAKE_SITE_NOW as NOW,
  fakeDns,
  fakePageFetcher,
  type FakeResponse,
  fakeSite,
  HTML,
  OTHER_PUBLIC_V4,
  page,
  PUBLIC_V4,
  redirect,
  robots,
} from "../__fixtures__/fake-site";
import {
  createPageFetcher,
  isNeverReadSite,
  isPublicAddress,
  pinnedLookup,
  type PinnedRequest,
  robotsAllows,
  robotsRulesFor,
  USER_AGENT,
} from "./fetch-page";
import { DISCOVERY_LIMITS } from "./limits";
import { PAGE_FETCH_CODES } from "./schema";

const { fetching, time } = DISCOVERY_LIMITS;


afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("a page that passes every rule", () => {
  it("is read: final address, status, HTML and the time it was fetched", async () => {
    const { fetchPage, sent } = fakePageFetcher({ "https://acme.example/contact": page("<p>Hello</p>") });
    expect(await fetchPage("https://acme.example/contact")).toEqual({
      ok: true,
      finalUrl: "https://acme.example/contact",
      status: 200,
      html: "<p>Hello</p>",
      fetchedAt: "2026-12-01T12:00:00.000Z",
    });
    // robots.txt first, then the page.
    expect(sent.map((request) => request.url)).toEqual(["https://acme.example/robots.txt", "https://acme.example/contact"]);
  });

  it("connects only to the address it checked (DNS pinning)", async () => {
    const { fetchPage, sent, lookup } = fakePageFetcher({ "https://acme.example/": page("ok") });
    await fetchPage("https://acme.example/");
    for (const request of sent) expect(request.address).toEqual({ address: PUBLIC_V4, family: 4 });
    // One lookup per request, and the request gets what that lookup answered.
    expect(lookup).toHaveBeenCalledTimes(sent.length);
  });

  it("prefers an IPv4 address when the host has both, all public", async () => {
    const { fetchPage, sent } = fakePageFetcher({ "https://acme.example/": page("ok") }, { "acme.example": ["2606:4700:4700::1111", PUBLIC_V4] });
    expect((await fetchPage("https://acme.example/")).ok).toBe(true);
    expect(sent.at(-1)?.address.address).toBe(PUBLIC_V4);
  });

  it("reads plain text pages", async () => {
    const { fetchPage } = fakePageFetcher({ "https://acme.example/info.txt": page("Email jane@acme.example", { headers: { "content-type": "text/plain" } }) });
    expect(await fetchPage("https://acme.example/info.txt")).toMatchObject({ ok: true, html: "Email jane@acme.example" });
  });

  it("decodes the body in its declared charset", async () => {
    const { fetchPage } = fakePageFetcher({
      "https://acme.example/": { status: 200, headers: { "content-type": "text/html; charset=windows-1252" }, chunks: [new Uint8Array([0x63, 0x61, 0x66, 0xe9])] },
    });
    expect(await fetchPage("https://acme.example/")).toMatchObject({ ok: true, html: "café" });
  });

  it("joins a body sent in many chunks", async () => {
    const { fetchPage } = fakePageFetcher({ "https://acme.example/": page("", { chunks: ["<p>", "Hel", "lo</p>"] }) });
    expect(await fetchPage("https://acme.example/")).toMatchObject({ ok: true, html: "<p>Hello</p>" });
  });
});

describe("scheme, port and credentials: bad_url, before any DNS lookup", () => {
  it.each([
    "ftp://acme.example/file",
    "file:///etc/passwd",
    "data:text/html,<p>hi</p>",
    "javascript:alert(1)",
    "gopher://acme.example/",
    "https://acme.example:8080/",
    "http://acme.example:22/",
    "https://jane:secret@acme.example/",
    "https://jane@acme.example/",
    "acme.example/contact",
    "not a url",
    "",
    `https://acme.example/${"a".repeat(DISCOVERY_LIMITS.sizes.urlChars)}`,
  ])("%s", async (url) => {
    const { fetchPage, asked, request } = fakePageFetcher({});
    expect(await fetchPage(url)).toEqual({ ok: false, code: "bad_url" });
    expect(asked).toEqual([]);
    expect(request).not.toHaveBeenCalled();
  });

  it("allows ports 80 and 443 on either scheme", async () => {
    const { fetchPage } = fakePageFetcher({ "http://acme.example/": page("a"), "https://acme.example/": page("b") });
    expect((await fetchPage("http://acme.example:80/")).ok).toBe(true);
    expect((await fetchPage("https://acme.example:443/")).ok).toBe(true);
  });
});

describe("addresses: blocked_address", () => {
  it.each([
    ["an IPv4 host", "http://8.8.8.8/"],
    ["the cloud metadata address", "http://169.254.169.254/latest/meta-data/"],
    ["a loopback host", "http://127.0.0.1/"],
    ["an IPv6 host", "http://[2606:4700:4700::1111]/"],
    ["IPv6 loopback", "http://[::1]/"],
    ["a decimal IPv4 host", "http://2130706433/"],
    ["a hex IPv4 host", "http://0x7f000001/"],
    ["localhost", "http://localhost/"],
    ["a .local host", "http://printer.local/"],
    ["a .internal host", "http://metadata.google.internal/"],
    ["a single-label host", "http://intranet/"],
  ])("refuses %s outright, with no DNS lookup", async (_name, url) => {
    const { fetchPage, asked, request } = fakePageFetcher({});
    expect(await fetchPage(url)).toEqual({ ok: false, code: "blocked_address" });
    expect(asked).toEqual([]);
    expect(request).not.toHaveBeenCalled();
  });

  it.each([
    ["loopback", "127.0.0.1"],
    ["loopback, end of range", "127.255.255.254"],
    ["private 10/8", "10.1.2.3"],
    ["private 172.16/12, start", "172.16.0.1"],
    ["private 172.16/12, end", "172.31.255.255"],
    ["private 192.168/16", "192.168.1.1"],
    ["link-local", "169.254.0.1"],
    ["the metadata address", "169.254.169.254"],
    ["carrier-grade NAT, start", "100.64.0.1"],
    ["carrier-grade NAT, end", "100.127.255.255"],
    ["this network 0/8", "0.0.0.0"],
    ["this network 0/8, other", "0.1.2.3"],
    ["multicast", "224.0.0.1"],
    ["multicast, end", "239.255.255.255"],
    ["reserved", "240.0.0.1"],
    ["broadcast", "255.255.255.255"],
    ["documentation", "192.0.2.10"],
    ["benchmarking", "198.18.0.1"],
    ["IETF protocol assignments", "192.0.0.8"],
    ["IPv6 loopback", "::1"],
    ["IPv6 unspecified", "::"],
    ["IPv6 unique local fc00::/7", "fc00::1"],
    ["IPv6 unique local fd00::/8", "fd12:3456::1"],
    ["IPv6 link-local", "fe80::1"],
    ["IPv6 multicast", "ff02::1"],
    ["IPv4 inside IPv6 (loopback)", "::ffff:127.0.0.1"],
    ["IPv4 inside IPv6 (metadata)", "::ffff:169.254.169.254"],
    ["IPv4 inside IPv6 (public, still refused)", "::ffff:8.8.8.8"],
    ["NAT64", "64:ff9b::a00:1"],
    ["6to4", "2002:a00:1::1"],
    ["Teredo", "2001:0:4136:e378::1"],
    ["IPv6 documentation", "2001:db8::1"],
  ])("refuses a host that resolves to %s (%s)", async (_name, address) => {
    const { fetchPage, request } = fakePageFetcher({}, { "acme.example": [address] });
    expect(await fetchPage("https://acme.example/")).toEqual({ ok: false, code: "blocked_address" });
    expect(request).not.toHaveBeenCalled();
  });

  it("refuses a host that resolves to one public and one private address", async () => {
    const { fetchPage, request } = fakePageFetcher({}, { "acme.example": [PUBLIC_V4, "10.0.0.5"] });
    expect(await fetchPage("https://acme.example/")).toEqual({ ok: false, code: "blocked_address" });
    expect(request).not.toHaveBeenCalled();
  });

  it("refuses a host whose name looks public but resolves to localhost", async () => {
    const { fetchPage } = fakePageFetcher({}, { "localhost.acme.example": ["127.0.0.1"] });
    expect(await fetchPage("https://localhost.acme.example/")).toEqual({ ok: false, code: "blocked_address" });
  });

  it("calls a host DNS can't find, or that has no address, unreachable", async () => {
    const { fetchPage } = fakePageFetcher({}, { "empty.example": [] });
    expect(await fetchPage("https://missing.example/")).toEqual({ ok: false, code: "unreachable" });
    expect(await fetchPage("https://empty.example/")).toEqual({ ok: false, code: "unreachable" });
  });
});

describe("LinkedIn: blocked_site", () => {
  it.each([
    ["its home page", "https://linkedin.com/"],
    ["a profile", "https://www.linkedin.com/in/someone"],
    ["a country subdomain", "https://uk.linkedin.com/company/acme"],
    ["upper case and a trailing dot", "HTTPS://WWW.LINKEDIN.COM./in/someone"],
  ])("refuses %s outright, with no DNS lookup and no robots.txt", async (_name, url) => {
    const { fetchPage, asked, request } = fakePageFetcher({}, { "linkedin.com": [PUBLIC_V4], "www.linkedin.com": [PUBLIC_V4] });
    expect(await fetchPage(url)).toEqual({ ok: false, code: "blocked_site" });
    expect(asked).toEqual([]);
    expect(request).not.toHaveBeenCalled();
  });

  it("refuses a redirect to LinkedIn, and never asks it for anything", async () => {
    const { fetchPage, sent } = fakePageFetcher(
      { "https://acme.example/team": redirect("https://www.linkedin.com/company/acme") },
      { "acme.example": [PUBLIC_V4], "www.linkedin.com": [PUBLIC_V4] },
    );
    expect(await fetchPage("https://acme.example/team")).toEqual({ ok: false, code: "blocked_site" });
    expect(sent.some((request) => request.url.includes("linkedin.com"))).toBe(false);
  });

  it("matches LinkedIn and its subdomains only, not names that merely contain it", () => {
    expect(isNeverReadSite("linkedin.com")).toBe(true);
    expect(isNeverReadSite("de.linkedin.com")).toBe(true);
    expect(isNeverReadSite("notlinkedin.com")).toBe(false);
    expect(isNeverReadSite("linkedin.com.acme.example")).toBe(false);
    expect(isNeverReadSite("acme.example")).toBe(false);
  });
});

describe("isPublicAddress", () => {
  it.each([
    ["8.8.8.8", true],
    [PUBLIC_V4, true],
    ["172.15.255.255", true],
    ["172.32.0.0", true],
    ["100.63.255.255", true],
    ["100.128.0.0", true],
    ["192.167.255.255", true],
    ["169.253.255.255", true],
    ["223.255.255.255", true],
    ["2606:4700:4700::1111", true],
    ["2a00:1450:4001::1", true],
    ["172.16.0.0", false],
    ["100.64.0.0", false],
    ["fe80::1%eth0", false],
    ["not an address", false],
    ["", false],
  ])("%s: %s", (address, expected) => {
    expect(isPublicAddress(address)).toBe(expected);
  });
});

describe("redirects", () => {
  it("follows a redirect, checking the new address again, and reports the final address", async () => {
    const { fetchPage, sent } = fakePageFetcher(
      {
        "https://acme.example/old": redirect("https://www.acme.example/new"),
        "https://www.acme.example/new": page("moved"),
      },
      { "acme.example": [PUBLIC_V4], "www.acme.example": [OTHER_PUBLIC_V4] },
    );
    expect(await fetchPage("https://acme.example/old")).toMatchObject({ ok: true, finalUrl: "https://www.acme.example/new", html: "moved" });
    // The new host gets its own robots.txt check, and the connection goes to its own checked address.
    expect(sent.map((request) => [request.url, request.address.address])).toEqual([
      ["https://acme.example/robots.txt", PUBLIC_V4],
      ["https://acme.example/old", PUBLIC_V4],
      ["https://www.acme.example/robots.txt", OTHER_PUBLIC_V4],
      ["https://www.acme.example/new", OTHER_PUBLIC_V4],
    ]);
  });

  it("resolves a relative Location against the page", async () => {
    const { fetchPage } = fakePageFetcher({ "https://acme.example/a/b": redirect("../c?x=1", 302), "https://acme.example/c?x=1": page("ok") });
    expect(await fetchPage("https://acme.example/a/b")).toMatchObject({ ok: true, finalUrl: "https://acme.example/c?x=1" });
  });

  it.each([301, 302, 303, 307, 308])("follows a %s", async (status) => {
    const { fetchPage } = fakePageFetcher({ "https://acme.example/a": redirect("/b", status), "https://acme.example/b": page("ok") });
    expect((await fetchPage("https://acme.example/a")).ok).toBe(true);
  });

  it("refuses a redirect to a private address", async () => {
    const { fetchPage, sent } = fakePageFetcher(
      { "https://acme.example/": redirect("https://evil.example/") },
      { "acme.example": [PUBLIC_V4], "evil.example": ["192.168.0.10"] },
    );
    expect(await fetchPage("https://acme.example/")).toEqual({ ok: false, code: "blocked_address" });
    expect(sent.some((request) => request.url.startsWith("https://evil.example"))).toBe(false);
  });

  it.each([
    ["the metadata IP", "http://169.254.169.254/latest/meta-data/", "blocked_address"],
    ["localhost", "http://localhost:80/admin", "blocked_address"],
    ["a file", "file:///etc/passwd", "bad_url"],
    ["another port", "https://acme.example:8443/", "bad_url"],
  ])("refuses a redirect to %s", async (_name, location, code) => {
    const { fetchPage } = fakePageFetcher({ "https://acme.example/": redirect(location) });
    expect(await fetchPage("https://acme.example/")).toEqual({ ok: false, code });
  });

  it(`follows ${fetching.maxRedirects} redirects, and refuses one more`, async () => {
    const chain = (length: number) =>
      Object.fromEntries([
        ...Array.from({ length }, (_, index) => [`https://acme.example/${index}`, redirect(`/${index + 1}`)]),
        [`https://acme.example/${length}`, page("end")],
      ]);
    const ok = fakePageFetcher(chain(fetching.maxRedirects));
    expect(await ok.fetchPage("https://acme.example/0")).toMatchObject({ ok: true, finalUrl: `https://acme.example/${fetching.maxRedirects}` });
    const tooMany = fakePageFetcher(chain(fetching.maxRedirects + 1));
    expect(await tooMany.fetchPage("https://acme.example/0")).toEqual({ ok: false, code: "too_many_redirects" });
    // The last redirect isn't followed.
    expect(tooMany.sent.some((request) => request.url === `https://acme.example/${fetching.maxRedirects + 1}`)).toBe(false);
  });

  it("stops a redirect loop at the cap", async () => {
    const { fetchPage } = fakePageFetcher({ "https://acme.example/a": redirect("/b"), "https://acme.example/b": redirect("/a") });
    expect(await fetchPage("https://acme.example/a")).toEqual({ ok: false, code: "too_many_redirects" });
  });

  it("treats a 3xx without a Location as an HTTP error", async () => {
    const { fetchPage } = fakePageFetcher({ "https://acme.example/": { status: 302, headers: HTML } });
    expect(await fetchPage("https://acme.example/")).toEqual({ ok: false, code: "http_error" });
  });
});

describe("robots.txt", () => {
  it("refuses a page robots.txt disallows for our user agent", async () => {
    const { fetchPage, sent } = fakePageFetcher({
      "https://acme.example/robots.txt": robots("User-agent: JCA-Translator\nDisallow: /team\n"),
      "https://acme.example/team": page("never read"),
    });
    expect(await fetchPage("https://acme.example/team")).toEqual({ ok: false, code: "robots" });
    expect(sent.map((request) => request.url)).toEqual(["https://acme.example/robots.txt"]);
  });

  it("refuses a page robots.txt disallows for every agent", async () => {
    const { fetchPage } = fakePageFetcher({ "https://acme.example/robots.txt": robots("User-agent: *\nDisallow: /\n") });
    expect(await fetchPage("https://acme.example/contact")).toEqual({ ok: false, code: "robots" });
  });

  it("reads a page robots.txt allows", async () => {
    const { fetchPage } = fakePageFetcher({
      "https://acme.example/robots.txt": robots("User-agent: *\nDisallow: /private\n"),
      "https://acme.example/contact": page("ok"),
    });
    expect((await fetchPage("https://acme.example/contact")).ok).toBe(true);
  });

  it("follows our own group over the * group", async () => {
    const { fetchPage } = fakePageFetcher({
      "https://acme.example/robots.txt": robots("User-agent: *\nDisallow: /\n\nUser-agent: jca-translator\nAllow: /\n"),
      "https://acme.example/contact": page("ok"),
    });
    expect((await fetchPage("https://acme.example/contact")).ok).toBe(true);
  });

  it.each([
    ["missing (404)", { status: 404 }],
    ["a server error", { status: 500 }],
    ["not plain text (an HTML page)", page("<h1>Not found</h1>")],
    ["too large", { status: 200, headers: { "content-type": "text/plain", "content-length": String(fetching.maxPageBytes + 1) } }],
  ])("allows the page when robots.txt is %s", async (_name, response) => {
    const { fetchPage } = fakePageFetcher({ "https://acme.example/robots.txt": response as FakeResponse, "https://acme.example/contact": page("ok") });
    expect((await fetchPage("https://acme.example/contact")).ok).toBe(true);
  });

  it("allows the page when robots.txt can't be reached", async () => {
    const { lookup } = fakeDns({ "acme.example": [PUBLIC_V4] });
    const request = vi.fn<PinnedRequest>(async ({ url }) => {
      if (url.pathname === "/robots.txt") throw new Error("connection reset");
      return { status: 200, header: (name) => (name === "content-type" ? "text/html" : null), body: (async function* () {})(), close: () => {} };
    });
    const fetchPage = createPageFetcher({ lookup, request, now: () => NOW });
    expect((await fetchPage("https://acme.example/contact")).ok).toBe(true);
  });

  it("reads robots.txt once per site, for many pages", async () => {
    const { fetchPage, sent } = fakePageFetcher({ "https://acme.example/a": page("a"), "https://acme.example/b": page("b") });
    await fetchPage("https://acme.example/a");
    await fetchPage("https://acme.example/b");
    expect(sent.filter((request) => request.url.endsWith("/robots.txt"))).toHaveLength(1);
  });

  it("reads robots.txt through the same safe path: a redirect to a private address isn't followed", async () => {
    const { fetchPage, sent } = fakePageFetcher(
      { "https://acme.example/robots.txt": redirect("https://inside.example/robots.txt"), "https://acme.example/contact": page("ok") },
      { "acme.example": [PUBLIC_V4], "inside.example": ["10.0.0.1"] },
    );
    expect((await fetchPage("https://acme.example/contact")).ok).toBe(true);
    expect(sent.some((request) => request.url.startsWith("https://inside.example"))).toBe(false);
  });

  it("checks the robots.txt of the site a redirect leads to", async () => {
    const { fetchPage } = fakePageFetcher(
      {
        "https://acme.example/": redirect("https://shop.example/members"),
        "https://shop.example/robots.txt": robots("User-agent: *\nDisallow: /members\n"),
      },
      { "acme.example": [PUBLIC_V4], "shop.example": [OTHER_PUBLIC_V4] },
    );
    expect(await fetchPage("https://acme.example/")).toEqual({ ok: false, code: "robots" });
  });
});

describe("robotsRulesFor and robotsAllows (RFC 9309)", () => {
  const allows = (text: string, path: string) => robotsAllows(robotsRulesFor(text, "JCA-Translator"), path);

  it("matches our agent in any case and with a version", () => {
    expect(allows("User-agent: jca-TRANSLATOR/2.0\nDisallow: /\n", "/x")).toBe(false);
  });

  it("joins every group that names us, and ignores the * group then", () => {
    const text = "User-agent: *\nDisallow: /a\n\nUser-agent: JCA-Translator\nDisallow: /b\n\nUser-agent: JCA-Translator\nDisallow: /c\n";
    expect([allows(text, "/a"), allows(text, "/b"), allows(text, "/c")]).toEqual([true, false, false]);
  });

  it("reads several user agents sharing one group", () => {
    const text = "User-agent: OtherBot\nUser-agent: JCA-Translator\nDisallow: /x\n";
    expect(allows(text, "/x/y")).toBe(false);
  });

  it("ignores groups for other agents", () => {
    expect(allows("User-agent: OtherBot\nDisallow: /\n", "/x")).toBe(true);
  });

  it("lets the longest match win, and Allow win a tie", () => {
    const text = "User-agent: *\nDisallow: /team\nAllow: /team/contact\nDisallow: /same\nAllow: /same\n";
    expect([allows(text, "/team/bios"), allows(text, "/team/contact"), allows(text, "/same")]).toEqual([false, true, true]);
  });

  it("supports * and $", () => {
    const text = "User-agent: *\nDisallow: /*.pdf$\nDisallow: /*/private/\n";
    expect([allows(text, "/files/a.pdf"), allows(text, "/files/a.pdf?x"), allows(text, "/a/private/b"), allows(text, "/private/")]).toEqual([
      false,
      true,
      false,
      true,
    ]);
  });

  it("treats an empty Disallow as allow everything, and skips comments and other lines", () => {
    expect(allows("# hi\nUser-agent: * # all\nDisallow:\nSitemap: https://acme.example/s.xml\n", "/x")).toBe(true);
    expect(allows("User-agent: *\nDisallow: /x # not here\n", "/x/1")).toBe(false);
  });

  it("checks the query too", () => {
    expect(allows("User-agent: *\nDisallow: /*?session=\n", "/page?session=1")).toBe(false);
  });

  it("always allows /robots.txt itself, and everything when there are no rules", () => {
    expect(allows("User-agent: *\nDisallow: /\n", "/robots.txt")).toBe(true);
    expect(allows("", "/x")).toBe(true);
  });

  it("stays fast on a pattern full of wildcards", () => {
    const text = `User-agent: *\nDisallow: /${"*a".repeat(30)}b\n`;
    const started = performance.now();
    expect(allows(text, `/${"a".repeat(2_000)}`)).toBe(true);
    expect(performance.now() - started).toBeLessThan(1_000);
  });
});

describe("the response", () => {
  it.each([
    ["an image", "image/png"],
    ["JSON", "application/json"],
    ["XHTML served as XML", "application/xhtml+xml"],
    ["a type that only starts like HTML", "text/htmlx"],
  ])("refuses %s: wrong_type", async (_name, type) => {
    const { fetchPage, closed } = fakePageFetcher({ "https://acme.example/file": { status: 200, headers: { "content-type": type }, chunks: ["x"] } });
    expect(await fetchPage("https://acme.example/file")).toEqual({ ok: false, code: "wrong_type" });
    expect(closed).toContain("https://acme.example/file");
  });

  it("reads a PDF as its text", async () => {
    const pdf = { status: 200, headers: { "content-type": "application/pdf" }, chunks: ["%PDF"] };
    const readPdf = vi.fn(async () => "<p>Dana Ruiz, Owner: dana@acme.example</p>");
    const { fetchPage } = fakePageFetcher({ "https://acme.example/file": pdf }, {}, { readPdf });
    expect(await fetchPage("https://acme.example/file")).toMatchObject({ ok: true, html: "<p>Dana Ruiz, Owner: dana@acme.example</p>" });
    expect(readPdf).toHaveBeenCalledTimes(1);
  });

  it("a PDF that can't be read, or has no text, is no_text: never 'no email on it'", async () => {
    const { fetchPage } = fakePageFetcher({ "https://acme.example/file": { status: 200, headers: { "content-type": "application/pdf" }, chunks: ["not a pdf"] } });
    expect(await fetchPage("https://acme.example/file")).toEqual({ ok: false, code: "no_text" });
  });

  it("refuses a body with no content type: wrong_type", async () => {
    const { fetchPage } = fakePageFetcher({ "https://acme.example/file": { status: 200, chunks: ["x"] } });
    expect(await fetchPage("https://acme.example/file")).toEqual({ ok: false, code: "wrong_type" });
  });

  it("refuses a body whose declared size is over the cap, without reading it", async () => {
    const { fetchPage, closed } = fakePageFetcher({
      "https://acme.example/big": { status: 200, headers: { ...HTML, "content-length": String(fetching.maxPageBytes + 1) }, chunks: ["x"] },
    });
    expect(await fetchPage("https://acme.example/big")).toEqual({ ok: false, code: "too_big" });
    expect(closed).toContain("https://acme.example/big");
  });

  it("stops reading a streamed body as soon as it passes the cap", async () => {
    const chunk = new Uint8Array(400_000);
    let pulled = 0;
    const { lookup } = fakeDns({ "acme.example": [PUBLIC_V4] });
    const close = vi.fn();
    const request = vi.fn<PinnedRequest>(async ({ url }) => {
      if (url.pathname === "/robots.txt") return { status: 404, header: () => null, body: (async function* () {})(), close: () => {} };
      return {
        status: 200,
        header: (name) => (name === "content-type" ? "text/html" : null),
        // An endless body, as a hostile server could send.
        body: (async function* () {
          for (;;) {
            pulled++;
            yield chunk;
          }
        })(),
        close,
      };
    });
    const fetchPage = createPageFetcher({ lookup, request, now: () => NOW });
    expect(await fetchPage("https://acme.example/endless")).toEqual({ ok: false, code: "too_big" });
    expect(pulled).toBe(Math.floor(fetching.maxPageBytes / chunk.byteLength) + 1);
    expect(close).toHaveBeenCalled();
  });

  it("reads a body of exactly the cap", async () => {
    const { fetchPage } = fakePageFetcher({ "https://acme.example/": page("", { chunks: [new Uint8Array(fetching.maxPageBytes).fill(0x61)] }) });
    expect(await fetchPage("https://acme.example/")).toMatchObject({ ok: true });
  });

  it.each([401, 402, 403])("calls a %s a login or paywall, and stops there", async (status) => {
    const { fetchPage, sent } = fakePageFetcher({ "https://acme.example/members": { status, headers: HTML, chunks: ["Log in"] } });
    expect(await fetchPage("https://acme.example/members")).toEqual({ ok: false, code: "login_or_paywall" });
    expect(sent.at(-1)?.url).toBe("https://acme.example/members");
  });

  it.each([400, 404, 410, 429, 500, 503, 304, 100])("calls a %s an HTTP error", async (status) => {
    const { fetchPage } = fakePageFetcher({ "https://acme.example/": { status, headers: HTML, chunks: ["x"] } });
    expect(await fetchPage("https://acme.example/")).toEqual({ ok: false, code: "http_error" });
  });
});

describe("timeout", () => {
  it(`gives up after ${time.pageFetchTimeoutMs} ms and aborts the request`, async () => {
    vi.useFakeTimers();
    const { lookup } = fakeDns({ "acme.example": [PUBLIC_V4] });
    const signals: AbortSignal[] = [];
    const request = vi.fn<PinnedRequest>(({ url, signal }) => {
      signals.push(signal);
      if (url.pathname === "/robots.txt") return Promise.resolve({ status: 404, header: () => null, body: (async function* () {})(), close: () => {} });
      // A server that never answers: only the abort ends it.
      return new Promise((_, reject) => signal.addEventListener("abort", () => reject(new Error("aborted"))));
    });
    const fetchPage = createPageFetcher({ lookup, request, now: () => NOW });
    const pending = fetchPage("https://acme.example/slow");
    await vi.advanceTimersByTimeAsync(time.pageFetchTimeoutMs - 1);
    expect(signals.every((signal) => !signal.aborted)).toBe(true);
    await vi.advanceTimersByTimeAsync(1);
    expect(await pending).toEqual({ ok: false, code: "timeout" });
    expect(signals.at(-1)?.aborted).toBe(true);
  });

  it("covers a DNS lookup that never answers", async () => {
    vi.useFakeTimers();
    const fetchPage = createPageFetcher({ lookup: () => new Promise(() => {}), request: vi.fn<PinnedRequest>(), now: () => NOW });
    const pending = fetchPage("https://acme.example/");
    await vi.advanceTimersByTimeAsync(time.pageFetchTimeoutMs);
    expect(await pending).toEqual({ ok: false, code: "timeout" });
  });

  it("covers a body that stops arriving halfway", async () => {
    vi.useFakeTimers();
    const { lookup } = fakeDns({ "acme.example": [PUBLIC_V4] });
    const request = vi.fn<PinnedRequest>(async ({ url, signal }) => {
      if (url.pathname === "/robots.txt") return { status: 404, header: () => null, body: (async function* () {})(), close: () => {} };
      return {
        status: 200,
        header: (name) => (name === "content-type" ? "text/html" : null),
        body: (async function* () {
          yield new TextEncoder().encode("<p>start");
          await new Promise((_, reject) => signal.addEventListener("abort", () => reject(new Error("aborted"))));
        })(),
        close: () => {},
      };
    });
    const fetchPage = createPageFetcher({ lookup, request, now: () => NOW });
    const pending = fetchPage("https://acme.example/");
    await vi.advanceTimersByTimeAsync(time.pageFetchTimeoutMs);
    expect(await pending).toEqual({ ok: false, code: "timeout" });
  });
});

describe("what is sent", () => {
  it("sends only the user agent, accept and accept-encoding: never a cookie or Authorization", async () => {
    const { fetchPage, sent } = fakePageFetcher({
      // The site tries to set a cookie, then redirects: the cookie is never sent back.
      "https://acme.example/login-free": { status: 302, headers: { location: "/next", "set-cookie": "session=abc; Path=/" } },
      "https://acme.example/next": page("ok", { headers: { ...HTML, "set-cookie": "track=1" } }),
      "https://acme.example/after": page("ok"),
    });
    await fetchPage("https://acme.example/login-free");
    await fetchPage("https://acme.example/after");
    expect(sent.length).toBeGreaterThanOrEqual(4);
    for (const request of sent) {
      expect(Object.keys(request.headers).sort()).toEqual(["accept", "accept-encoding", "user-agent"]);
      expect(JSON.stringify(request.headers).toLowerCase()).not.toMatch(/cookie|authorization|session|track/);
    }
  });

  it("uses one honest user agent that names the JCA Translator and links to JCA", async () => {
    expect(USER_AGENT).toMatch(/^JCA-Translator\/\d+\.\d+ /);
    expect(USER_AGENT).toContain("https://www.juntocommunity.org");
    expect(USER_AGENT).not.toMatch(/Mozilla|Chrome|Safari|Gecko/);
    const { fetchPage, sent } = fakePageFetcher({ "https://acme.example/": page("ok") });
    await fetchPage("https://acme.example/");
    for (const request of sent) expect(request.headers["user-agent"]).toBe(USER_AGENT);
  });
});

describe("never throws, never logs", () => {
  it("turns every failure of its dependencies into a code", async () => {
    const throwingLookup = createPageFetcher({ lookup: () => Promise.reject(new Error("dns down")), now: () => NOW });
    expect(await throwingLookup("https://acme.example/")).toEqual({ ok: false, code: "unreachable" });

    const syncThrow = createPageFetcher({
      lookup: () => {
        throw new Error("sync");
      },
      now: () => NOW,
    });
    expect(await syncThrow("https://acme.example/")).toEqual({ ok: false, code: "unreachable" });

    const { lookup } = fakeDns({ "acme.example": [PUBLIC_V4] });
    const failingRequest = createPageFetcher({ lookup, request: () => Promise.reject(new Error("ECONNREFUSED")), now: () => NOW });
    expect(await failingRequest("https://acme.example/")).toEqual({ ok: false, code: "unreachable" });

    const brokenBody = createPageFetcher({
      lookup,
      request: async ({ url }) => ({
        status: url.pathname === "/robots.txt" ? 404 : 200,
        header: (name) => (name === "content-type" ? "text/html" : null),
        body: (async function* () {
          yield new Uint8Array([1]);
          throw new Error("connection reset");
        })(),
        close: () => {},
      }),
      now: () => NOW,
    });
    expect(await brokenBody("https://acme.example/")).toEqual({ ok: false, code: "unreachable" });

    const brokenClock = createPageFetcher({
      lookup,
      request: fakeSite({ "https://acme.example/": page("ok") }).request,
      now: () => {
        throw new Error("clock");
      },
    });
    expect(await brokenClock("https://acme.example/")).toEqual({ ok: false, code: "unreachable" });
  });

  it("refuses input that isn't a string", async () => {
    const { fetchPage } = fakePageFetcher({});
    for (const value of [undefined, null, 42, {}, ["https://acme.example/"]]) {
      expect(await fetchPage(value as unknown as string)).toEqual({ ok: false, code: "bad_url" });
    }
  });

  it("writes nothing to the console, whatever happens", async () => {
    const spies = (["log", "info", "warn", "error", "debug"] as const).map((method) => vi.spyOn(console, method).mockImplementation(() => {}));
    const { fetchPage } = fakePageFetcher(
      {
        "https://acme.example/ok": page("jane@acme.example"),
        "https://acme.example/redirect": redirect("https://inside.example/"),
        "https://acme.example/pdf": { status: 200, headers: { "content-type": "application/pdf" } },
        "https://acme.example/403": { status: 403 },
      },
      { "acme.example": [PUBLIC_V4], "inside.example": ["10.0.0.1"] },
    );
    for (const url of ["https://acme.example/ok", "https://acme.example/redirect", "https://acme.example/pdf", "https://acme.example/403", "ftp://x", "https://missing.example/"]) {
      await fetchPage(url);
    }
    for (const spy of spies) expect(spy).not.toHaveBeenCalled();
  });
});

describe("pinnedLookup: the real request's DNS answers with the checked address only", () => {
  it.each([
    [{ address: PUBLIC_V4, family: 4 as const }],
    [{ address: "2606:4700:4700::1111", family: 6 as const }],
  ])("%o, whatever host is asked, in both forms Node uses", (pinned) => {
    const lookup = pinnedLookup(pinned);
    const one = vi.fn();
    lookup("acme.example", {}, one);
    expect(one).toHaveBeenCalledWith(null, pinned.address, pinned.family);
    const all = vi.fn();
    lookup("somewhere-else.example", { all: true }, all);
    expect(all).toHaveBeenCalledWith(null, [pinned]);
  });
});

describe("the same codes as the fake web (TR-59)", () => {
  it("every code it gives is a PAGE_FETCH_CODES code", async () => {
    // Every failure path above gives one of these; the type checks it, this checks the list is the one in schema.ts.
    expect(PAGE_FETCH_CODES).toEqual([
      "bad_url",
      "blocked_address",
      "blocked_site",
      "robots",
      "too_many_redirects",
      "too_big",
      "timeout",
      "wrong_type",
      "login_or_paywall",
      "http_error",
      "unreachable",
      "no_text",
    ]);
  });

  it("gives the code the fake web gives for each kind of page", async () => {
    const world = parseWebWorld({
      description: "T00: the page forms of the fake web, for TR-60's parity check.",
      business: { company: "Acme", city: null, state: null, website: "https://acme.example", contactName: null, contactTitle: null },
      searches: [],
      pages: [
        { url: "https://acme.example/ok", html: "<p>ok</p>" },
        { url: "https://acme.example/text", html: "ok", contentType: "text/plain" },
        { url: "https://acme.example/401", status: 401 },
        { url: "https://acme.example/402", status: 402 },
        { url: "https://acme.example/403", status: 403 },
        { url: "https://acme.example/404", status: 404 },
        { url: "https://acme.example/500", status: 500 },
        { url: "https://acme.example/image", contentType: "image/png" },
        { url: "https://acme.example/big", html: "x", sizeBytes: fetching.maxPageBytes + 1 },
        { url: "https://acme.example/r0", status: 301, redirectTo: "https://acme.example/r1" },
        { url: "https://acme.example/r1", status: 301, redirectTo: "https://acme.example/r2" },
        { url: "https://acme.example/r2", status: 301, redirectTo: "https://acme.example/r3" },
        { url: "https://acme.example/r3", status: 301, redirectTo: "https://acme.example/ok" },
        { url: "https://acme.example/r-ok", status: 302, redirectTo: "https://acme.example/r2" },
      ],
    });
    const fake = createFakeWeb(world);
    // The same pages as real responses.
    const pages: Record<string, FakeResponse> = {};
    for (const fakePage of world.pages) {
      const headers: Record<string, string> = { "content-type": fakePage.contentType };
      if (fakePage.redirectTo !== undefined) headers.location = fakePage.redirectTo;
      if (fakePage.sizeBytes !== undefined) headers["content-length"] = String(fakePage.sizeBytes);
      pages[fakePage.url] = { status: fakePage.status, headers, chunks: [fakePage.html] };
    }
    const { fetchPage } = fakePageFetcher(pages);
    for (const { url } of world.pages) {
      const [real, simulated] = [await fetchPage(url), await fake.fetchPage(url)];
      expect(real.ok ? "ok" : real.code, url).toBe(simulated.ok ? "ok" : simulated.code);
    }
  });
});
