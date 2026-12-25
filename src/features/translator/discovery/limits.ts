/**
 * Every limit and price of contact discovery, in one place (TR-58).
 *
 * Capability: the numbers the research code (TR-60 to TR-66) and the schemas (`schema.ts`) use.
 * Nothing else in the code may hard-code one of these numbers: import it from here.
 * Where the numbers come from: the plan (v4), the roadmap (#134) and the web search check
 * (TR-57, docs/translator/PHASE3-WEB-SEARCH-CHECK.md, measured on gpt-5.4-mini on 2026-12-14 and
 * 2026-12-15). Every number has a one-line reason; a number that is a first guess, not a
 * measurement, says "Unverified first guess".
 * This module is pure (no React, no I/O).
 */

/** Freezes `value` and every object inside it, so no caller can change a limit at run time. */
function deepFreeze<T>(value: T): T {
  if (typeof value === "object" && value !== null) {
    for (const child of Object.values(value)) deepFreeze(child);
    Object.freeze(value);
  }
  return value;
}

/** The research budget of one business. The sizes below are worked out from it. */
const RESEARCH = {
  /**
   * Named research (the person in the row): searches. The plan said 10, but a business with every
   * field has exactly 10 base queries (TR-62), so one observed mail domain (T04) or one format retry
   * would leave the last step unsent. 12 left room for two; 14 also covers one retry of a failed
   * search in two steps (measured on five real businesses, 2026-12-25: 8 to 12 searches used).
   */
  namedSearches: 14,
  /**
   * Named research: pages our fetcher reads. The plan's 15 was used up after 8 searches (measured
   * 2026-12-25), so the last steps never ran. At most `pagesPerStep` a search, and pages cost nothing.
   */
  namedPages: 40,
  /** Next Best Option: extra searches on top of named research. TR-57's figure was 15 per business; 12 + 5 = 17 since TR-63. */
  nextBestSearches: 5,
  /** Next Best Option: extra pages. The plan's figure: a general inbox may need its site's contact pages read. */
  nextBestPages: 15,
  /** Searches per research step. One call runs exactly one search with `max_tool_calls: 1` (TR-57 Q2). */
  searchesPerStep: 1,
  /** Pages our fetcher reads per step. Most useful search results named 1 to 5 pages (TR-57 starting numbers). */
  pagesPerStep: 3,
} as const;

/** Where the prices were read, by TR-57. */
const OPENAI_PRICING_PAGE = "https://developers.openai.com/api/docs/pricing";
/** The day TR-57 read the prices (Standard tier). */
const PRICES_CHECKED_ON = "2026-12-14";

export const DISCOVERY_LIMITS = deepFreeze({
  research: RESEARCH,

  run: {
    /** Businesses the user may tick in one run. Keeps a run's cost and the data sent small (roadmap section 11). */
    businessesPerRun: 10,
    /** Businesses researched at the same time. Faster than one by one, without bursts of searches. */
    businessesAtOnce: 3,
  },

  time: {
    /** One web search call, in ms. Slowest seen: 5.4 s on gpt-5.4-mini, 12.1 s on gpt-6.3-astra (TR-57 Q10). */
    callTimeoutMs: 20_000,
    /** Pause before a failed web search is tried again, in ms: long enough for a brief rate limit to pass. */
    retryDelayMs: 1_500,
    /**
     * One business, in ms, inside the route's 210 s maxDuration. It was 120 s: two of five real
     * businesses used 112 s and all 120 s (2026-12-25), so a slow site could cut the last steps off.
     */
    businessTimeoutMs: 180_000,
    /** One page fetch, in ms; longer is an access limit. It was 10 s: a government PDF that names the person took 6 to over 10 s (2026-12-25). */
    pageFetchTimeoutMs: 20_000,
  },

  fetching: {
    /** Redirects followed for one page. A fourth is an access limit (code guide section 7). */
    maxRedirects: 3,
    /** Bytes read from one page before we stop. Unverified first guess: well above a normal contact page, far below a download. */
    maxPageBytes: 1_000_000,
    /** Least time between two requests to the same site, in ms. Unverified first guess: polite to small business sites. */
    sameDomainDelayMs: 1_000,
    /** Requests to one site for one business. Unverified first guess: "a few per site" (code guide sections 7 and 11). */
    requestsPerDomain: 5,
    /** Requests to the business's own site: its contact, team and about pages are where a person's address is published. */
    ownSiteRequests: 12,
    /** Contact, team and about pages of the business's own site read directly, right after its homepage. */
    ownContactPages: 5,
    /** Mail domains checked for one business by reading the website behind them (`research-session.ts`). */
    domainChecks: 3,
    /** Bytes read from one PDF. A public PDF seen on 2026-12-25 was 0.5 MB; a directory can be a few. */
    maxPdfBytes: 6_000_000,
    /** Pages of a PDF turned into text. A 23-page file took 0.4 s (2026-12-25). */
    pdfPages: 60,
  },

  evidence: {
    /** Characters either side of an email in which the person's name or role must appear (TR-61). Unverified first guess: about one line or table row. */
    nearbyChars: 150,
    /** Words either side of an email two sources must share, all of them, to count as one copied listing (TR-61). Unverified first guess. */
    copyBlockWords: 8,
    /** Words right after the person's name read as their job on that page, to spot another role (TR-61, T13). Unverified first guess. */
    roleAfterNameWords: 6,
    /** Days after its published date that a source counts as historical (TR-61). Unverified first guess: two years. */
    historicalAfterDays: 730,
  },

  cost: {
    /** Most one business may cost, in USD. 15 searches at the dearest call seen ($0.018) is $0.27 (TR-57 Q9). Kept at 17 searches (TR-63): at the median call ($0.014) that is $0.24, and the cap stops the dearest. */
    businessCapUsd: 0.3,
    /** Most one run may cost, in USD. 10 businesses at the business cap (TR-57). */
    runCapUsd: 3,
  },

  prices: {
    /** OpenAI web search fee: $10.00 per 1,000 search calls, plus the search content tokens at the model's input rate (TR-57 Q9). */
    webSearch: { perThousandCallsUsd: 10, checkedOn: PRICES_CHECKED_ON, source: OPENAI_PRICING_PAGE },
    /** Token prices per 1M tokens, for the two models TR-57 recommends. The default is gpt-5.4-mini (`discoveryModel()`, TR-62); `OPENAI_DISCOVERY_MODEL` can choose the other. */
    models: {
      /** TR-57's first choice: kept the exact query 18 of 19 times with the quote line. */
      "gpt-5.4-mini": {
        inputPerMillionUsd: 0.75,
        cachedInputPerMillionUsd: 0.075,
        outputPerMillionUsd: 4.5,
        checkedOn: PRICES_CHECKED_ON,
        source: OPENAI_PRICING_PAGE,
      },
      /** TR-57's fallback: kept every query. About twice the cost: the business cap stops it at about 9 to 11 searches. */
      "gpt-6.2-sol": {
        inputPerMillionUsd: 2,
        cachedInputPerMillionUsd: 0.1,
        outputPerMillionUsd: 10,
        checkedOn: PRICES_CHECKED_ON,
        source: OPENAI_PRICING_PAGE,
      },
    },
  },

  sizes: {
    /** Each of the five text fields sent for one business (company, city, state, contact name, title). The intro's cap. */
    fieldChars: 120,
    /** The website field: "https://" (8) plus the longest host name (253). */
    websiteChars: 261,
    /** A URL in the evidence or the trace. The length most browsers and servers accept. */
    urlChars: 2_048,
    /** The title of a source page. Enough for any real page title. */
    sourceTitleChars: 200,
    /** The page excerpt kept with each piece of evidence: a few sentences around the email or role. */
    contextChars: 500,
    /** A page's visible text, as `extractPageText()` gives it (TR-60). Unverified first guess: a long contact page is under 20,000. */
    pageTextChars: 50_000,
    /** Emails `extractPageText()` gives for one page (TR-60). Unverified first guess: more is a directory, not a contact page. */
    emailsPerPage: 50,
    /** Phone numbers `extractContactChannels()` gives for one page (TR-64). Unverified first guess: a contact page lists a few. */
    phonesPerPage: 10,
    /** Contact-page links `extractContactChannels()` gives for one page (TR-64). Unverified first guess: a site menu has a few. */
    contactLinksPerPage: 10,
    /** One search query our code writes: two quoted fields of 120 and a few words. */
    queryChars: 400,
    /** Sources in one research reply (TR-62). TR-57 saw 0 to 17 source pages per search. */
    sourcesPerReply: 20,
    /** One email address as the AI reports it (TR-62). The longest address the mail standard allows (RFC 5321). */
    emailChars: 254,
    /** Names, and roles, the AI reports for one source (TR-62). Unverified first guess: a team page, not a directory. */
    seenPerSource: 20,
    /** A short note (conflict, date, next action, a trace reason). Two or three sentences. */
    noteChars: 300,
    /** The plain-text explanation of the result. A short paragraph. */
    explanationChars: 1_000,
    /** An evidence or route ID, such as "ev-12". */
    idChars: 40,
    /** A model name, such as "gpt-5.4-mini". */
    modelChars: 64,
    /** A prompt version, such as "discovery-1". */
    promptVersionChars: 32,
    /** Evidence per business: at most one piece per page our fetcher read (named plus Next Best Option pages). */
    evidencePerBusiness: RESEARCH.namedPages + RESEARCH.nextBestPages,
    /** Contact routes per business: the accepted email or a few leads and other routes. More would bury the answer. */
    routesPerBusiness: 10,
    /** Trace entries per business: one per search and one per page, named plus Next Best Option. */
    traceEntriesPerBusiness:
      RESEARCH.namedSearches + RESEARCH.nextBestSearches + RESEARCH.namedPages + RESEARCH.nextBestPages,
  },
} as const);

export type DiscoveryLimits = typeof DISCOVERY_LIMITS;
/** A model with prices here. */
export type PricedModel = keyof DiscoveryLimits["prices"]["models"];
