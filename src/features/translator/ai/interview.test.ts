import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createFakeAi } from "../__fixtures__/fake-ai";
import { EXAMPLE_SUMMARY } from "../__fixtures__/summary";
import { BUSINESS_OWNER_BRIEF } from "../criteria/examples";
import { AI_ATTEMPT_TIMEOUT_MS, AI_REQUEST_TIMEOUT_MS } from "./guardrails";
import { buildInterviewInstructions } from "./instructions";
import { APP_LABELS } from "./app-labels";
import { INTERVIEW_TEXT, instructionsMode, runInterviewTurn } from "./interview";
import { interviewReplyJsonSchema } from "./schema";
import type { AiCall, AiCallResult } from "./types";

const MESSAGES = [{ role: "user" as const, content: "I sell welding supplies." }];
const INPUT = { summary: EXAMPLE_SUMMARY, messages: MESSAGES };

const ok = (value: unknown): AiCallResult => ({ ok: true, value: typeof value === "string" ? value : JSON.stringify(value) });
const QUESTION = ok({ message: "Where are your customers?", proposal: null });
const BAD_SHAPE = ok("Where are your customers?"); // plain text, not the format

/** A fake AiCall that gives these results in order (the shared fake AI, TR-51). */
const scripted = (...results: AiCallResult[]) => createFakeAi(results);

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("runInterviewTurn", () => {
  it("sends the chat with the instructions and the structured format, and returns the checked reply", async () => {
    const callAi = scripted(QUESTION);
    const result = await runInterviewTurn(INPUT, callAi);

    expect(result).toEqual({ ok: true, kind: "interview", reply: "Where are your customers?", proposal: null, note: null });
    expect(callAi).toHaveBeenCalledTimes(1);
    expect(callAi).toHaveBeenCalledWith({
      instructions: buildInterviewInstructions(EXAMPLE_SUMMARY),
      messages: MESSAGES,
      format: { name: "interview_reply", schema: interviewReplyJsonSchema },
    });
  });

  it("returns a valid proposal", async () => {
    const result = await runInterviewTurn(INPUT, scripted(ok({ message: "Does this look right?", proposal: { ...BUSINESS_OWNER_BRIEF, priorityOrder: null } })));
    expect(result).toEqual({ ok: true, kind: "interview", reply: "Does this look right?", proposal: BUSINESS_OWNER_BRIEF, note: null });
  });

  it("uses the Results step's instructions when the chat opened with its line", async () => {
    const revise = [{ role: "assistant" as const, content: APP_LABELS.revisionOpening }, ...MESSAGES];
    expect(instructionsMode(revise)).toBe("revise");
    expect(instructionsMode(MESSAGES)).toBe("criteria");
    expect(instructionsMode([{ role: "assistant", content: "Hello!" }, ...MESSAGES])).toBe("criteria");

    const callAi = scripted(QUESTION);
    await runInterviewTurn({ ...INPUT, messages: revise, currentBrief: BUSINESS_OWNER_BRIEF }, callAi);
    expect(callAi.mock.calls[0][0].instructions).toBe(buildInterviewInstructions(EXAMPLE_SUMMARY, BUSINESS_OWNER_BRIEF, "revise"));
  });

  it("tells the AI about Find contacts only when it is on", async () => {
    const callAi = scripted(QUESTION, QUESTION);
    await runInterviewTurn({ ...INPUT, findContacts: true }, callAi);
    await runInterviewTurn({ ...INPUT, findContacts: false }, callAi);
    const [on, off] = callAi.mock.calls.map(([{ instructions }]) => instructions);
    expect(on).toBe(buildInterviewInstructions(EXAMPLE_SUMMARY, undefined, "criteria", true));
    expect(on).toContain(`"${APP_LABELS.findContacts}"`);
    expect(off).not.toContain(APP_LABELS.findContacts);
  });

  it("builds the instructions with the current brief when there is one", async () => {
    const callAi = scripted(QUESTION);
    await runInterviewTurn({ ...INPUT, currentBrief: BUSINESS_OWNER_BRIEF }, callAi);
    const { instructions } = callAi.mock.calls[0][0];
    expect(instructions).toBe(buildInterviewInstructions(EXAMPLE_SUMMARY, BUSINESS_OWNER_BRIEF));
    expect(instructions).toContain(JSON.stringify(BUSINESS_OWNER_BRIEF));
  });

  it("retries once after a reply in the wrong format, adding only the retry line", async () => {
    const callAi = scripted(BAD_SHAPE, QUESTION);
    const result = await runInterviewTurn(INPUT, callAi);

    expect(result).toEqual({ ok: true, kind: "interview", reply: "Where are your customers?", proposal: null, note: null });
    expect(callAi).toHaveBeenCalledTimes(2);
    const retry = callAi.mock.calls[1][0];
    expect(retry.messages).toEqual([...MESSAGES, { role: "user", content: INTERVIEW_TEXT.retry }]);
    expect(retry.messages.at(-1)?.content).toBe("Your last reply didn't match the required format. Reply again using the format.");
    expect(retry.instructions).toBe(callAi.mock.calls[0][0].instructions);
    expect(retry.format).toEqual(callAi.mock.calls[0][0].format);
    expect(MESSAGES).toHaveLength(1); // the caller's chat is not changed
  });

  it("doesn't retry when a valid reply's proposal was dropped: the note is shown instead", async () => {
    const proposal = { ...BUSINESS_OWNER_BRIEF, priorityOrder: null, mustHaves: [{ field: "city", operator: "equals", value: "Flagstaff" }] };
    const callAi = scripted(ok({ message: "Here is a brief.", proposal }));
    expect(await runInterviewTurn(INPUT, callAi)).toEqual({
      ok: true,
      kind: "interview",
      reply: "Here is a brief.",
      proposal: null,
      note: `I couldn't use "Flagstaff" because it's not in this file.`,
    });
    expect(callAi).toHaveBeenCalledTimes(1);
  });

  it.each(["timeout", "upstream"] as const)("doesn't retry after a failed call (%s)", async (code) => {
    const callAi = scripted({ ok: false, code });
    expect(await runInterviewTurn(INPUT, callAi)).toEqual({ ok: false, code });
    expect(callAi).toHaveBeenCalledTimes(1);
  });

  it("retries once, with the same chat, after an empty reply (gpt-4.1-mini put its reply in the refusal field now and then)", async () => {
    const callAi = scripted({ ok: false, code: "empty" }, QUESTION);
    const result = await runInterviewTurn(INPUT, callAi);
    expect(result).toEqual({ ok: true, kind: "interview", reply: "Where are your customers?", proposal: null, note: null });
    expect(callAi).toHaveBeenCalledTimes(2);
    expect(callAi.mock.calls[1][0].messages).toEqual(MESSAGES);
  });

  it("retries an empty reply only once, and never twice in all", async () => {
    const twiceEmpty = scripted({ ok: false, code: "empty" }, { ok: false, code: "empty" });
    expect(await runInterviewTurn(INPUT, twiceEmpty)).toEqual({ ok: false, code: "empty" });
    expect(twiceEmpty).toHaveBeenCalledTimes(2);

    const emptyThenBadShape = scripted({ ok: false, code: "empty" }, BAD_SHAPE);
    expect(await runInterviewTurn(INPUT, emptyThenBadShape)).toEqual({ ok: false, code: "unusable" });
    expect(emptyThenBadShape).toHaveBeenCalledTimes(2);
  });

  it("carries over the current brief's importance order, never the AI's", async () => {
    const ordered = { ...BUSINESS_OWNER_BRIEF, priorityOrder: ["title", "industry", "employees"] as const };
    const reply = ok({ message: "Owners stay first.", proposal: { ...BUSINESS_OWNER_BRIEF, priorityOrder: null } });
    const result = await runInterviewTurn({ ...INPUT, currentBrief: { ...ordered, priorityOrder: [...ordered.priorityOrder] } }, scripted(reply));
    expect(result.ok && result.kind === "interview" && result.proposal?.priorityOrder).toEqual(["title", "industry", "employees"]);
  });

  it("passes on a failed retry's code", async () => {
    const callAi = scripted(BAD_SHAPE, { ok: false, code: "upstream" });
    expect(await runInterviewTurn(INPUT, callAi)).toEqual({ ok: false, code: "upstream" });
  });
});

describe("runInterviewTurn: time limits", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
  });

  it(`stops an attempt after ${AI_ATTEMPT_TIMEOUT_MS / 1000} seconds with a timeout, and doesn't retry`, async () => {
    const callAi = vi.fn<AiCall>(() => new Promise(() => {}));
    let result: unknown;
    void runInterviewTurn(INPUT, callAi).then((r) => (result = r));

    await vi.advanceTimersByTimeAsync(AI_ATTEMPT_TIMEOUT_MS - 1);
    expect(result).toBeUndefined();
    await vi.advanceTimersByTimeAsync(1);
    expect(result).toEqual({ ok: false, code: "timeout" });
    expect(callAi).toHaveBeenCalledTimes(1);
  });

  it(`two slow attempts end with a timeout in under ${AI_REQUEST_TIMEOUT_MS / 1000} seconds`, async () => {
    // First: a reply in the wrong format just inside the limit. Second: no answer at all.
    const slowBadShape = () => new Promise<AiCallResult>((resolve) => setTimeout(() => resolve(BAD_SHAPE), AI_ATTEMPT_TIMEOUT_MS - 100));
    const callAi = vi.fn<AiCall>().mockImplementationOnce(slowBadShape).mockImplementationOnce(() => new Promise(() => {}));
    let result: unknown;
    let elapsed = 0;
    const started = Date.now();
    void runInterviewTurn(INPUT, callAi).then((r) => {
      result = r;
      elapsed = Date.now() - started;
    });

    await vi.advanceTimersByTimeAsync(AI_REQUEST_TIMEOUT_MS);
    expect(result).toEqual({ ok: false, code: "timeout" });
    expect(callAi).toHaveBeenCalledTimes(2);
    expect(elapsed).toBeLessThan(AI_REQUEST_TIMEOUT_MS);
    expect(elapsed).toBe(2 * AI_ATTEMPT_TIMEOUT_MS - 100);
  });
});
