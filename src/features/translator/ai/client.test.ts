import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// A stand-in for the OpenAI SDK: tests never reach OpenAI.
const sdk = vi.hoisted(() => {
  class APIConnectionTimeoutError extends Error {}
  const create = vi.fn();
  const options: unknown[] = [];
  class OpenAI {
    responses = { create };
    constructor(opts: unknown) {
      options.push(opts);
    }
  }
  return { APIConnectionTimeoutError, OpenAI, create, options };
});

vi.mock("openai", () => ({
  default: sdk.OpenAI,
  OpenAI: sdk.OpenAI,
  APIConnectionTimeoutError: sdk.APIConnectionTimeoutError,
}));

import { DISCOVERY_LIMITS } from "../discovery/limits";
import { RESEARCH_REPLY_FORMAT_NAME, researchReplyJsonSchema } from "../discovery/reply-schema";
import type { WebSearchRequest } from "../discovery/types";
import {
  aiEnabled,
  aiFailureSimulationAllowed,
  aiModel,
  createOpenAiCall,
  createWebSearchCall,
  discoveryEnabled,
  discoveryModel,
  fileGateEnabled,
} from "./client";

const CALL = { instructions: "Reply briefly.", messages: [{ role: "user" as const, content: "Hello" }], format: "text" as const };

beforeEach(() => {
  sdk.create.mockReset();
  sdk.options.length = 0;
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("aiEnabled", () => {
  it.each([
    [undefined, undefined, false],
    ["", undefined, false],
    ["   ", undefined, false],
    [undefined, "on", false],
    ["sk-test", undefined, true],
    ["sk-test", "", true],
    ["sk-test", "on", true],
    ["sk-test", "off", false],
    ["sk-test", " OFF ", false],
    ["", "off", false],
  ])("key %j, TRANSLATOR_AI %j: %s", (key, flag, expected) => {
    vi.stubEnv("OPENAI_API_KEY", key);
    vi.stubEnv("TRANSLATOR_AI", flag);
    expect(aiEnabled()).toBe(expected);
  });
});

describe("fileGateEnabled", () => {
  it.each([
    [undefined, true],
    ["", true],
    ["on", true],
    ["off", false],
    [" OFF ", false],
  ])("TRANSLATOR_FILE_GATE %j: %s", (flag, expected) => {
    vi.stubEnv("TRANSLATOR_FILE_GATE", flag);
    expect(fileGateEnabled()).toBe(expected);
  });
});

describe("aiFailureSimulationAllowed (TR-50)", () => {
  it.each([
    ["production", "production", false],
    ["production", "development", false],
    ["preview", "production", true],
    ["development", "production", true],
    [undefined, "development", true],
    [undefined, "test", true],
    [undefined, "production", false],
    ["something-else", "development", false],
  ])("VERCEL_ENV %s with NODE_ENV %s gives %s", (vercelEnv, nodeEnv, expected) => {
    vi.stubEnv("VERCEL_ENV", vercelEnv);
    vi.stubEnv("NODE_ENV", nodeEnv);
    expect(aiFailureSimulationAllowed()).toBe(expected);
  });
});

describe("aiModel", () => {
  it("uses OPENAI_MODEL, or gpt-6-luna when it is empty", () => {
    vi.stubEnv("OPENAI_MODEL", undefined);
    expect(aiModel()).toBe("gpt-6-luna");
    vi.stubEnv("OPENAI_MODEL", " ");
    expect(aiModel()).toBe("gpt-6-luna");
    vi.stubEnv("OPENAI_MODEL", "gpt-test");
    expect(aiModel()).toBe("gpt-test");
  });
});

describe("createOpenAiCall", () => {
  beforeEach(() => {
    vi.stubEnv("OPENAI_API_KEY", "sk-test");
    vi.stubEnv("OPENAI_MODEL", "gpt-test");
  });

  it("sends one request with a 12-second timeout, no retries and store: false", async () => {
    sdk.create.mockResolvedValue({ output_text: "  Hi there.  " });
    await expect(createOpenAiCall()(CALL)).resolves.toEqual({ ok: true, value: "Hi there." });
    expect(sdk.options).toEqual([{ apiKey: "sk-test", timeout: 12_000, maxRetries: 0 }]);
    expect(sdk.create).toHaveBeenCalledWith({
      model: "gpt-test",
      instructions: "Reply briefly.",
      input: [{ role: "user", content: "Hello" }],
      store: false,
    });
  });

  it("turns reasoning off for the default model only", async () => {
    sdk.create.mockResolvedValue({ output_text: "Hi." });
    vi.stubEnv("OPENAI_MODEL", "");
    await createOpenAiCall()(CALL);
    expect(sdk.create).toHaveBeenLastCalledWith(expect.objectContaining({ model: "gpt-6-luna", reasoning: { effort: "none" } }));
    vi.stubEnv("OPENAI_MODEL", "gpt-test");
    await createOpenAiCall()(CALL);
    expect(sdk.create.mock.lastCall?.[0]).not.toHaveProperty("reasoning");
  });

  it("asks for strict structured output with the given schema", async () => {
    sdk.create.mockResolvedValue({ output_text: '{"message":"Hi","proposal":null}' });
    const schema = { type: "object", properties: {}, required: [], additionalProperties: false };
    const result = await createOpenAiCall()({ ...CALL, format: { name: "interview_reply", schema } });
    expect(result).toEqual({ ok: true, value: '{"message":"Hi","proposal":null}' });
    expect(sdk.create).toHaveBeenCalledWith({
      model: "gpt-test",
      instructions: "Reply briefly.",
      input: [{ role: "user", content: "Hello" }],
      store: false,
      text: { format: { type: "json_schema", name: "interview_reply", schema, strict: true } },
    });
  });

  it("maps a refusal to empty", async () => {
    sdk.create.mockResolvedValue({
      output_text: "",
      output: [{ type: "message", content: [{ type: "refusal", refusal: "I can't help with that." }] }],
    });
    await expect(createOpenAiCall()({ ...CALL, format: { name: "interview_reply", schema: {} } })).resolves.toEqual({
      ok: false,
      code: "empty",
    });
  });

  it("maps an SDK timeout to timeout", async () => {
    sdk.create.mockRejectedValue(new sdk.APIConnectionTimeoutError("Request timed out."));
    await expect(createOpenAiCall()(CALL)).resolves.toEqual({ ok: false, code: "timeout" });
  });

  it("maps used-up credits to no_credits, without the message", async () => {
    sdk.create.mockRejectedValue(Object.assign(new Error("429 You have no credits remaining."), { status: 429, code: "credit_balance_exhausted" }));
    await expect(createOpenAiCall()(CALL)).resolves.toEqual({ ok: false, code: "no_credits" });
  });

  it.each(["rate_limit_exceeded", "organization_spend_limit_exceeded", null])("doesn't take another 429 for used-up credits (%s)", async (code) => {
    sdk.create.mockRejectedValue(Object.assign(new Error("429"), { status: 429, code }));
    await expect(createOpenAiCall()(CALL)).resolves.toEqual({ ok: false, code: "upstream" });
  });

  it("maps any other error to upstream, without its message", async () => {
    sdk.create.mockRejectedValue(new Error("429 Rate limit reached. Your prompt was: Hello"));
    const result = await createOpenAiCall()(CALL);
    expect(result).toEqual({ ok: false, code: "upstream" });
    expect(JSON.stringify(result)).not.toContain("Hello");
  });

  it("maps an empty reply to empty", async () => {
    sdk.create.mockResolvedValue({ output_text: "   " });
    await expect(createOpenAiCall()(CALL)).resolves.toEqual({ ok: false, code: "empty" });
    sdk.create.mockResolvedValue({});
    await expect(createOpenAiCall()(CALL)).resolves.toEqual({ ok: false, code: "empty" });
  });

  it("never logs", async () => {
    const spies = (["log", "info", "warn", "error"] as const).map((name) => vi.spyOn(console, name).mockImplementation(() => {}));
    sdk.create.mockRejectedValue(new Error("boom"));
    await createOpenAiCall()(CALL);
    for (const spy of spies) expect(spy).not.toHaveBeenCalled();
    vi.restoreAllMocks();
  });
});

describe("discoveryEnabled (TR-62)", () => {
  it.each([
    [undefined, undefined, undefined, false],
    ["", undefined, undefined, false],
    ["sk-test", undefined, undefined, true],
    ["sk-test", undefined, "", true],
    ["sk-test", undefined, "on", true],
    ["sk-test", undefined, "off", false],
    ["sk-test", undefined, " Off ", false],
    ["sk-test", "off", undefined, false],
    ["sk-test", "off", "on", false],
    ["", undefined, "on", false],
  ])("key %j, TRANSLATOR_AI %j, TRANSLATOR_DISCOVERY %j: %s", (key, ai, discovery, expected) => {
    vi.stubEnv("OPENAI_API_KEY", key);
    vi.stubEnv("TRANSLATOR_AI", ai);
    vi.stubEnv("TRANSLATOR_DISCOVERY", discovery);
    expect(discoveryEnabled()).toBe(expected);
  });

  it("turning discovery off never turns off the chat", () => {
    vi.stubEnv("OPENAI_API_KEY", "sk-test");
    vi.stubEnv("TRANSLATOR_AI", undefined);
    vi.stubEnv("TRANSLATOR_DISCOVERY", "off");
    expect(aiEnabled()).toBe(true);
    expect(discoveryEnabled()).toBe(false);
  });
});

describe("discoveryModel (TR-62)", () => {
  it("uses OPENAI_DISCOVERY_MODEL, or gpt-5.4-mini when it is empty, never Phase 2's model", () => {
    vi.stubEnv("OPENAI_MODEL", "gpt-4.1");
    vi.stubEnv("OPENAI_DISCOVERY_MODEL", undefined);
    expect(discoveryModel()).toBe("gpt-5.4-mini");
    vi.stubEnv("OPENAI_DISCOVERY_MODEL", " ");
    expect(discoveryModel()).toBe("gpt-5.4-mini");
    vi.stubEnv("OPENAI_DISCOVERY_MODEL", " gpt-6.2-sol ");
    expect(discoveryModel()).toBe("gpt-6.2-sol");
  });

  it("has prices for its default model", () => {
    vi.stubEnv("OPENAI_DISCOVERY_MODEL", undefined);
    expect(Object.keys(DISCOVERY_LIMITS.prices.models)).toContain(discoveryModel());
  });
});

describe("createWebSearchCall (TR-62)", () => {
  const QUERY = '"@saguaro-metal.example" email';
  const REQUEST: WebSearchRequest = { stage: "email_trail", query: QUERY, instructions: "Research instructions." };
  const REPLY = '{"sources":[],"nothingFound":true}';

  /** A response as the Responses API gives it with one search (TR-57). */
  const response = (extra: Record<string, unknown> = {}) => ({
    output_text: `  ${REPLY}  `,
    output: [
      {
        type: "web_search_call",
        status: "completed",
        action: {
          type: "search",
          query: QUERY,
          sources: [
            { type: "url", url: "https://saguaro-metal.example/contact" },
            { type: "url", url: "https://directory.example/saguaro" },
          ],
        },
      },
      { type: "message", content: [{ type: "output_text", text: REPLY }] },
    ],
    usage: { input_tokens: 7151, input_tokens_details: { cached_tokens: 2432 }, output_tokens: 149 },
    ...extra,
  });

  beforeEach(() => {
    vi.stubEnv("OPENAI_API_KEY", "sk-test");
    vi.stubEnv("OPENAI_DISCOVERY_MODEL", "gpt-test-search");
  });

  it("sends the web search tool, the schema and store: false, with one search, no retries and the call limit", async () => {
    sdk.create.mockResolvedValue(response());
    await createWebSearchCall()(REQUEST);
    expect(sdk.options).toEqual([{ apiKey: "sk-test", timeout: DISCOVERY_LIMITS.time.callTimeoutMs, maxRetries: 0 }]);
    expect(sdk.create).toHaveBeenCalledWith({
      model: "gpt-test-search",
      instructions: "Research instructions.",
      input: [{ role: "user", content: QUERY }],
      tools: [{ type: "web_search", user_location: { type: "approximate", country: "US" }, filters: { blocked_domains: ["linkedin.com"] } }],
      tool_choice: "required",
      max_tool_calls: 1,
      include: ["web_search_call.action.sources"],
      store: false,
      text: { format: { type: "json_schema", name: RESEARCH_REPLY_FORMAT_NAME, schema: researchReplyJsonSchema, strict: true } },
    });
  });

  it("adds the allowed domains as an extra, and the format reminder as a second user line", async () => {
    sdk.create.mockResolvedValue(response());
    await createWebSearchCall()({ ...REQUEST, allowedDomains: ["saguaro-metal.example"], formatReminder: "Use the format." });
    expect(sdk.create).toHaveBeenCalledWith(
      expect.objectContaining({
        input: [
          { role: "user", content: QUERY },
          { role: "user", content: "Use the format." },
        ],
        tools: [
          {
            type: "web_search",
            user_location: { type: "approximate", country: "US" },
            filters: { blocked_domains: ["linkedin.com"], allowed_domains: ["saguaro-metal.example"] },
          },
        ],
      }),
    );
  });

  it("reads the reply, the searches, the queries run, the sources and the usage", async () => {
    sdk.create.mockResolvedValue(response());
    await expect(createWebSearchCall()(REQUEST)).resolves.toEqual({
      ok: true,
      raw: REPLY,
      searchesUsed: 1,
      queriesRun: [QUERY],
      sources: ["https://saguaro-metal.example/contact", "https://directory.example/saguaro"],
      usage: { inputTokens: 7151, cachedInputTokens: 2432, outputTokens: 149 },
    });
  });

  it("counts only search actions: an item with no action, or another action, isn't a search", async () => {
    sdk.create.mockResolvedValue(
      response({
        output: [
          { type: "web_search_call", status: "completed" },
          { type: "web_search_call", status: "searching", action: { type: "search", query: QUERY, queries: [QUERY, "another query"] } },
          { type: "web_search_call", status: "completed", action: { type: "open_page", url: "https://saguaro-metal.example/team" } },
          { type: "message", content: [] },
        ],
      }),
    );
    await expect(createWebSearchCall()(REQUEST)).resolves.toMatchObject({ ok: true, searchesUsed: 1, queriesRun: [QUERY, "another query"], sources: [] });
  });

  it("gives a changed query as the search ran it, for the step to refuse", async () => {
    sdk.create.mockResolvedValue(response({ output: [{ type: "web_search_call", action: { type: "search", query: '\\"@saguaro-metal.example\\" email' } }] }));
    const result = await createWebSearchCall()(REQUEST);
    expect(result).toMatchObject({ ok: true, queriesRun: ['\\"@saguaro-metal.example\\" email'] });
  });

  it("reads missing usage or output as nothing, and never more cached tokens than input tokens", async () => {
    sdk.create.mockResolvedValue({ output_text: REPLY });
    await expect(createWebSearchCall()(REQUEST)).resolves.toEqual({
      ok: true,
      raw: REPLY,
      searchesUsed: 0,
      queriesRun: [],
      sources: [],
      usage: { inputTokens: 0, cachedInputTokens: 0, outputTokens: 0 },
    });
    sdk.create.mockResolvedValue(response({ usage: { input_tokens: 10, input_tokens_details: { cached_tokens: 50 }, output_tokens: -1 } }));
    await expect(createWebSearchCall()(REQUEST)).resolves.toMatchObject({ usage: { inputTokens: 10, cachedInputTokens: 10, outputTokens: 0 } });
  });

  it("keeps only http and https source addresses", async () => {
    sdk.create.mockResolvedValue(
      response({
        output: [
          {
            type: "web_search_call",
            action: { type: "search", query: QUERY, sources: [{ type: "url", url: "javascript:alert(1)" }, { type: "api" }, { type: "url", url: "https://a.example" }] },
          },
        ],
      }),
    );
    await expect(createWebSearchCall()(REQUEST)).resolves.toMatchObject({ sources: ["https://a.example"] });
  });

  it("maps a refusal and an empty reply to empty", async () => {
    sdk.create.mockResolvedValue({ output_text: "", output: [{ type: "message", content: [{ type: "refusal", refusal: "No." }] }] });
    await expect(createWebSearchCall()(REQUEST)).resolves.toEqual({ ok: false, code: "empty" });
    sdk.create.mockResolvedValue(response({ output_text: "  " }));
    await expect(createWebSearchCall()(REQUEST)).resolves.toEqual({ ok: false, code: "empty" });
  });

  it("maps an SDK timeout to timeout, used-up credits to no_credits, and any other error to upstream without its message", async () => {
    sdk.create.mockRejectedValue(new sdk.APIConnectionTimeoutError("Request timed out."));
    await expect(createWebSearchCall()(REQUEST)).resolves.toEqual({ ok: false, code: "timeout" });
    sdk.create.mockRejectedValue(Object.assign(new Error("429"), { status: 429, code: "credit_balance_exhausted" }));
    await expect(createWebSearchCall()(REQUEST)).resolves.toEqual({ ok: false, code: "no_credits" });
    sdk.create.mockRejectedValue(new Error(`400 Invalid request. Your query was: ${QUERY}`));
    const result = await createWebSearchCall()(REQUEST);
    expect(result).toEqual({ ok: false, code: "upstream" });
    expect(JSON.stringify(result)).not.toContain("saguaro");
  });

  it("never logs", async () => {
    const spies = (["log", "info", "warn", "error"] as const).map((name) => vi.spyOn(console, name).mockImplementation(() => {}));
    sdk.create.mockRejectedValue(new Error("boom"));
    await createWebSearchCall()(REQUEST);
    sdk.create.mockResolvedValue(response());
    await createWebSearchCall()(REQUEST);
    for (const spy of spies) expect(spy).not.toHaveBeenCalled();
    vi.restoreAllMocks();
  });

  it("leaves the Phase 2 call unchanged", async () => {
    vi.stubEnv("OPENAI_MODEL", "gpt-test");
    sdk.create.mockResolvedValue({ output_text: "Hi." });
    await createOpenAiCall()(CALL);
    expect(sdk.create).toHaveBeenCalledWith({ model: "gpt-test", instructions: "Reply briefly.", input: [{ role: "user", content: "Hello" }], store: false });
    expect(sdk.options).toEqual([{ apiKey: "sk-test", timeout: 12_000, maxRetries: 0 }]);
  });
});
