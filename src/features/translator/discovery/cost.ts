/**
 * Capability: what web search calls cost, in USD (TR-63).
 * Input: the tokens the calls used and the searches they ran; the prices from `limits.ts`.
 * Output: the cost, by TR-57's formula (docs/translator/PHASE3-WEB-SEARCH-CHECK.md, question 9):
 *   uncached input tokens × the input price
 *   + cached input tokens × the cached input price
 *   + output tokens × the output price        (all per 1M tokens)
 *   + searches × the web search fee            (per 1,000 calls)
 * The search content tokens are already in the input tokens, so they are priced at the model's
 * input rate, as OpenAI bills them.
 * `pricesFor(model)` gives a model's prices. A model `limits.ts` has no prices for is priced at the
 * dearest listed price of each kind, so the cost cap still holds when `OPENAI_DISCOVERY_MODEL`
 * names a model nobody priced.
 * This module is pure (no React, no I/O).
 */
import { DISCOVERY_LIMITS } from "./limits";
import type { WebSearchUsage } from "./types";

const { prices } = DISCOVERY_LIMITS;

const PER_MILLION = 1_000_000;
const PER_THOUSAND = 1_000;

/** Token prices per 1M tokens, and the web search fee per 1,000 calls, in USD. */
export type CostPrices = {
  inputPerMillionUsd: number;
  cachedInputPerMillionUsd: number;
  outputPerMillionUsd: number;
  searchPerThousandUsd: number;
};

/** What the calls used: their tokens and the searches they ran (failed calls included). */
export type CostUsage = WebSearchUsage & { searches: number };

const MODEL_PRICES = Object.values(prices.models);

/** The dearest listed price of each kind: the prices of a model `limits.ts` doesn't list. */
const DEAREST: Omit<CostPrices, "searchPerThousandUsd"> = Object.freeze({
  inputPerMillionUsd: Math.max(...MODEL_PRICES.map((model) => model.inputPerMillionUsd)),
  cachedInputPerMillionUsd: Math.max(...MODEL_PRICES.map((model) => model.cachedInputPerMillionUsd)),
  outputPerMillionUsd: Math.max(...MODEL_PRICES.map((model) => model.outputPerMillionUsd)),
});

const isPricedModel = (model: string): model is keyof typeof prices.models => Object.hasOwn(prices.models, model);

/** The prices for `model`: its own when `limits.ts` lists it, else the dearest of each kind. */
export function pricesFor(model: string): CostPrices {
  const listed = isPricedModel(model) ? prices.models[model] : DEAREST;
  return Object.freeze({
    inputPerMillionUsd: listed.inputPerMillionUsd,
    cachedInputPerMillionUsd: listed.cachedInputPerMillionUsd,
    outputPerMillionUsd: listed.outputPerMillionUsd,
    searchPerThousandUsd: prices.webSearch.perThousandCallsUsd,
  });
}

/** The cost of `usage` at `prices`, in USD. Zero usage costs zero. Cached tokens are never counted twice. */
export function costOf(usage: CostUsage, costPrices: CostPrices): number {
  const cached = Math.min(usage.cachedInputTokens, usage.inputTokens);
  const uncached = usage.inputTokens - cached;
  const tokens =
    (uncached * costPrices.inputPerMillionUsd +
      cached * costPrices.cachedInputPerMillionUsd +
      usage.outputTokens * costPrices.outputPerMillionUsd) /
    PER_MILLION;
  return tokens + (usage.searches * costPrices.searchPerThousandUsd) / PER_THOUSAND;
}
