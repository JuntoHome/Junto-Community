import { afterEach, describe, expect, it, vi } from "vitest";
import { createFakeWeb, loadWebWorld, parseWebWorld } from "../__fixtures__/fake-web";
import { buildResearchInstructions } from "./instructions";
import { DISCOVERY_LIMITS } from "./limits";
import { RUN_STEP_TEXT, runResearchStep } from "./run-step";
import type { WebSearchResult } from "./types";

/** One research step on the fake web (TR-62). */

const T01 = loadWebWorld("t01-official-email");
const T12 = loadWebWorld("t12-limits-and-failures");
const DOMAIN_QUERY = '"@saguaro-metal.example" email';

const wait = async () => {};

/** T01 with one more scripted search. */
const t01With = (search: unknown) => parseWebWorld({ ...T01, searches: [...T01.searches, search] });

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("runResearchStep: a good reply", () => {
  it("is used: the sources, the search's own source addresses, the searches and the usage", async () => {
    const web = createFakeWeb(T01);
    const result = await runResearchStep({ input: T01.business, stage: "email_trail", query: DOMAIN_QUERY }, web.webSearch);
    expect(result).toEqual({
      ok: true,
      sources: [
        {
          url: "https://saguaro-metal.example/contact",
          title: "Contact",
          publishedDate: "unknown",
          emailsSeen: ["dana@saguaro-metal.example"],
          namesSeen: ["Dana Ruiz"],
          rolesSeen: ["Owner"],
          proves: ["address", "role", "identity"],
          quote: "The company's contact page names Dana Ruiz, Owner, with this email.",
          firstParty: true,
        },
      ],
      nothingFound: false,
      sourceUrls: ["https://saguaro-metal.example/contact"],
      searchesUsed: 1,
      usage: { inputTokens: 7151, cachedInputTokens: 2432, outputTokens: 149 },
      retries: 0,
    });
  });

  it("sends the stage, the exact query and the instructions built for it, and nothing else", async () => {
    const web = createFakeWeb(T01);
    await runResearchStep({ input: T01.business, stage: "email_trail", query: DOMAIN_QUERY }, web.webSearch);
    expect(web.calls).toEqual([
      { kind: "search", request: { stage: "email_trail", query: DOMAIN_QUERY, instructions: buildResearchInstructions("email_trail", T01.business) } },
    ]);
  });

  it("keeps step 1 on the company's domain, as an extra", async () => {
    const web = createFakeWeb(T01);
    await runResearchStep({ input: T01.business, stage: "website", query: "site:saguaro-metal.example contact" }, web.webSearch);
    expect(web.calls[0]).toMatchObject({ kind: "search", request: { stage: "website", allowedDomains: ["saguaro-metal.example"] } });
  });

  it("gives a reply with nothing found as an empty list", async () => {
    const web = createFakeWeb(T01);
    const result = await runResearchStep({ input: T01.business, stage: "historical", query: '"Dana Ruiz" "Saguaro Metal Works"' }, web.webSearch);
    expect(result).toMatchObject({ ok: true, sources: [], nothingFound: true, sourceUrls: [], searchesUsed: 1, retries: 0 });
  });
});

describe("runResearchStep: a reply in the wrong format", () => {
  const GARBLED = '"Juniper Industrial Supply" email';

  it("is retried once with the format reminder, and a second bad reply gives unusable", async () => {
    const web = createFakeWeb(T12);
    const result = await runResearchStep({ input: T12.business, stage: "email_trail", query: GARBLED }, web.webSearch);
    expect(result).toEqual({
      ok: false,
      code: "unusable",
      searchesUsed: 2,
      usage: { inputTokens: 2 * 7151, cachedInputTokens: 2 * 2432, outputTokens: 2 * 149 },
      retries: 1,
    });
    expect(web.webSearch).toHaveBeenCalledTimes(2);
    expect(web.calls[1]).toMatchObject({ kind: "search", request: { query: GARBLED, formatReminder: RUN_STEP_TEXT.formatReminder } });
    expect(web.calls[0]).toMatchObject({ kind: "search", request: { query: GARBLED } });
    expect((web.calls[0] as { request: object }).request).not.toHaveProperty("formatReminder");
  });

  it("isn't retried with canRetry false: a bad reply gives unusable after one search (TR-63)", async () => {
    const web = createFakeWeb(T12);
    const result = await runResearchStep({ input: T12.business, stage: "email_trail", query: GARBLED, canRetry: false }, web.webSearch);
    expect(result).toEqual({
      ok: false,
      code: "unusable",
      searchesUsed: 1,
      usage: { inputTokens: 7151, cachedInputTokens: 2432, outputTokens: 149 },
      retries: 0,
    });
    expect(web.webSearch).toHaveBeenCalledTimes(1);
  });

  it("uses the retry's reply when it is in the format", async () => {
    const web = createFakeWeb(T01);
    const usage = { inputTokens: 100, cachedInputTokens: 0, outputTokens: 10 };
    web.webSearch.mockResolvedValueOnce({ ok: true, raw: '{"evidence":[]}', searchesUsed: 1, queriesRun: [DOMAIN_QUERY], sources: [], usage });
    const result = await runResearchStep({ input: T01.business, stage: "email_trail", query: DOMAIN_QUERY }, web.webSearch);
    expect(result).toMatchObject({
      ok: true,
      sources: [{ emailsSeen: ["dana@saguaro-metal.example"] }],
      searchesUsed: 2,
      usage: { inputTokens: 7151 + 100, cachedInputTokens: 2432, outputTokens: 149 + 10 },
      retries: 1,
    });
  });

  it("gives the retry's own failure code when the retry call fails", async () => {
    const web = createFakeWeb(T12);
    web.webSearch.mockImplementationOnce(async () => ({ ok: true, raw: "not json", searchesUsed: 1, queriesRun: [DOMAIN_QUERY], sources: [], usage: { inputTokens: 0, cachedInputTokens: 0, outputTokens: 0 } }));
    web.webSearch.mockResolvedValueOnce({ ok: false, code: "upstream" });
    const result = await runResearchStep({ input: T12.business, stage: "email_trail", query: DOMAIN_QUERY }, web.webSearch);
    expect(result).toEqual({ ok: false, code: "upstream", searchesUsed: 2, usage: { inputTokens: 0, cachedInputTokens: 0, outputTokens: 0 }, retries: 1 });
  });
});

describe("runResearchStep: failures", () => {
  it.each([
    ['"Kevin Walsh" "juniper-supply.example"', "timeout"],
    ['"@juniper-supply.example" email', "upstream"],
  ])("a failed call (%s) gives %s, is retried once, and counts both as searches", async (query, code) => {
    const web = createFakeWeb(T12);
    const pause = vi.fn(async () => {});
    const result = await runResearchStep({ input: T12.business, stage: "email_trail", query, wait: pause }, web.webSearch);
    expect(result).toEqual({ ok: false, code, searchesUsed: 2, usage: { inputTokens: 0, cachedInputTokens: 0, outputTokens: 0 }, retries: 1 });
    expect(web.webSearch).toHaveBeenCalledTimes(2);
    // A brief outage gets a moment to pass.
    expect(pause.mock.calls).toEqual([[DISCOVERY_LIMITS.time.retryDelayMs]]);
  });

  it("isn't retried when the budget has no search left", async () => {
    const web = createFakeWeb(T12);
    const result = await runResearchStep({ input: T12.business, stage: "email_trail", query: '"@juniper-supply.example" email', canRetry: false, wait }, web.webSearch);
    expect(result).toMatchObject({ ok: false, code: "upstream", searchesUsed: 1, retries: 0 });
    expect(web.webSearch).toHaveBeenCalledTimes(1);
  });

  it("a retry that works gives the answer: the failure isn't the result", async () => {
    const web = createFakeWeb(T01);
    web.webSearch.mockResolvedValueOnce({ ok: false, code: "timeout" });
    const result = await runResearchStep({ input: T01.business, stage: "email_trail", query: DOMAIN_QUERY, wait }, web.webSearch);
    expect(result).toMatchObject({ ok: true, searchesUsed: 2, retries: 1 });
  });

  it("an empty reply gives empty after its retry, both counted as searches", async () => {
    const web = createFakeWeb(t01With({ query: "silent", result: { fails: "empty" } }));
    const result = await runResearchStep({ input: T01.business, stage: "email_trail", query: "silent" }, web.webSearch);
    expect(result).toMatchObject({ ok: false, code: "empty", searchesUsed: 2 });
  });

  it("a call that takes too long gives timeout after the call limit, counted as a search", async () => {
    vi.useFakeTimers();
    const never = vi.fn(() => new Promise<WebSearchResult>(() => {}));
    const pending = runResearchStep({ input: T01.business, stage: "email_trail", query: DOMAIN_QUERY, canRetry: false }, never);
    await vi.advanceTimersByTimeAsync(DISCOVERY_LIMITS.time.callTimeoutMs - 1);
    let settled = false;
    void pending.then(() => (settled = true));
    await vi.advanceTimersByTimeAsync(0);
    expect(settled).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    await expect(pending).resolves.toEqual({ ok: false, code: "timeout", searchesUsed: 1, usage: { inputTokens: 0, cachedInputTokens: 0, outputTokens: 0 }, retries: 0 });
    expect(never).toHaveBeenCalledTimes(1);
  });

  it("a query the search changed gives query_changed, counts its searches, and its evidence is never used", async () => {
    const changed = t01With({
      query: '"Saguaro Metal Works" email',
      result: {
        reply: { sources: [], nothingFound: true },
        queriesRun: ["Saguaro Metal Works email"],
        usage: { inputTokens: 5000, cachedInputTokens: 0, outputTokens: 50 },
      },
    });
    const web = createFakeWeb(changed);
    const result = await runResearchStep({ input: T01.business, stage: "email_trail", query: '"Saguaro Metal Works" email' }, web.webSearch);
    expect(result).toEqual({ ok: false, code: "query_changed", searchesUsed: 2, usage: { inputTokens: 10_000, cachedInputTokens: 0, outputTokens: 100 }, retries: 1 });
    expect(web.webSearch).toHaveBeenCalledTimes(2);
  });

  it("a search that ran our query and another one also gives query_changed", async () => {
    const web = createFakeWeb(t01With({ query: "q", result: { reply: { sources: [], nothingFound: true }, queriesRun: ["q", "q more"], usage: { inputTokens: 1, cachedInputTokens: 0, outputTokens: 1 } } }));
    expect(await runResearchStep({ input: T01.business, stage: "email_trail", query: "q" }, web.webSearch)).toMatchObject({ ok: false, code: "query_changed" });
  });

  it("a search that ran nothing gives query_changed", async () => {
    const web = createFakeWeb(T01);
    web.webSearch.mockResolvedValueOnce({ ok: true, raw: '{"sources":[],"nothingFound":true}', searchesUsed: 0, queriesRun: [], sources: [], usage: { inputTokens: 10, cachedInputTokens: 0, outputTokens: 1 } });
    expect(await runResearchStep({ input: T01.business, stage: "email_trail", query: DOMAIN_QUERY, canRetry: false }, web.webSearch)).toMatchObject({ ok: false, code: "query_changed", searchesUsed: 0 });
  });

  it("never throws: a webSearch that throws gives upstream", async () => {
    const web = createFakeWeb(parseWebWorld({ ...T01, otherSearches: undefined }));
    const result = await runResearchStep({ input: T01.business, stage: "email_trail", query: "not scripted", wait }, web.webSearch);
    expect(result).toEqual({ ok: false, code: "upstream", searchesUsed: 2, usage: { inputTokens: 0, cachedInputTokens: 0, outputTokens: 0 }, retries: 1 });
  });

  it("never logs", async () => {
    const spies = (["log", "info", "warn", "error", "debug"] as const).map((name) => vi.spyOn(console, name).mockImplementation(() => {}));
    const web = createFakeWeb(T12);
    for (const query of ['"Kevin Walsh" "juniper-supply.example"', '"Juniper Industrial Supply" email', '"Kevin Walsh" "Juniper Industrial Supply"', "unscripted"]) {
      await runResearchStep({ input: T12.business, stage: "email_trail", query, wait }, web.webSearch);
    }
    for (const spy of spies) expect(spy).not.toHaveBeenCalled();
  });
});
