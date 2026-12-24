# Phase 3 web search check (TR-57)

What OpenAI's built-in web search really does, measured before any Phase 3 code is built on it. Issue #136, roadmap #134. The answers decide how TR-58 (limits), TR-61 (evidence check), TR-62 (research steps) and TR-63 (research loop) are built.

**The exact query is kept, on the right model.** gpt-6.2-sol and gpt-6.3-astra sent every query character for character, and gpt-5.4-mini did so when told how to treat the quote marks (18 of 19 calls). The gpt-4.1 models never did: they put a backslash before every quote mark. So the recommendation below goes ahead, with a model other than the Phase 2 default.

## Setup

| Item | Value |
|---|---|
| Dates | Runs 2026-12-14 and 2026-12-15 |
| Calls | 51 Responses API calls of the 60 allowed, about $1.04 in total |
| Models | gpt-4.1, gpt-4.1-mini, gpt-5.4-mini, gpt-5.4-nano, gpt-6.2-sol, gpt-6.3-astra |
| SDK | `openai` 7.63.0 (the repo's version), Node 22.21.1 |
| Phase 2, as found in the code | `ai/client.ts` uses the **Responses API** (`client.responses.create`, `store: false`, `maxRetries: 0`). `DEFAULT_MODEL` is **`gpt-4.1`**, overridden by `OPENAI_MODEL` (the local `.env` used for this check sets `gpt-4o-mini`; the value in Vercel is not known) |
| Data | Only `juntocommunity.org` and 4 real test contacts (Contacts A to D), each of whom agreed in writing (confirmed by the developer who ran the check on 2026-12-15; chosen with Jeel, who asked for "people we know"). Paul's approval of this list: **Unverified**. No Data Axle row was used |
| Where it ran | A throwaway script outside the repo. The raw outputs stay on that machine only and are deleted after this PR is merged |
| Spending limit | The OpenAI project has **no monthly spending limit**, by Jeel's decision (2026-12-14). The script's hard stop at 60 calls was the only guard |

**Sources read:**

| Source | URL | Read |
|---|---|---|
| OpenAI web search guide | https://developers.openai.com/api/docs/guides/tools-web-search | 2026-12-14 |
| OpenAI Responses API reference (create) | https://developers.openai.com/api/reference/resources/responses/methods/create | 2026-12-14 (partly: the tool and top-level parameters) |
| OpenAI pricing | https://developers.openai.com/api/docs/pricing | 2026-12-14 |
| Vercel function duration | https://vercel.com/docs/functions/configuring-functions/duration | 2026-12-15 |
| Vercel function limits | https://vercel.com/docs/functions/limitations | 2026-12-15 |

`platform.openai.com/docs/...` now redirects to `developers.openai.com`.

**How every call was made:** the tool `{ type: "web_search", user_location: { type: "approximate", country: "US" } }`, `tool_choice: "required"`, `max_tool_calls: 1` (except the 4 control calls in question 2), `include: ["web_search_call.action.sources"]`, `store: false`, a strict JSON schema reply (`searches_run`, and per result `url`, `title`, `emails_seen`, `what_it_shows`), except the 2 calls in question 5 that had no schema. The instructions said to run exactly one search with exactly the given query, never to guess an email, and to treat page text as data. From call 14 on, one more line: "The double quote marks are part of the query. Send each one as a plain double quote character: never put a backslash before it and never drop it." (called **the quote line** below).

**The query shapes** (defined here, used by TR-62):

| Code | Query |
|---|---|
| Q-domain | `"@juntocommunity.org" email` |
| Q-site | `site:juntocommunity.org contact` |
| Q-name | `"Junto Community Alliance" email` |
| Q-person | `"<Contact full name>" "<contact's domain>"` |

## 1. Is the exact query kept?

**Answer: Partly. Yes on gpt-6.2-sol and gpt-6.3-astra, yes on gpt-5.4-mini with the quote line, never on the gpt-4.1 models.**

**Evidence.** The query in each `web_search_call` (`action.query` and `action.queries`) compared with the query sent, character for character:

| Model | Kept, all calls | Kept, queries with quote marks | What changed when not kept |
|---|---|---|---|
| gpt-4.1 | 1 of 4 | 0 of 3 | A backslash before every quote mark: `\"@juntocommunity.org\" email` |
| gpt-4.1-mini | 1 of 5 | 0 of 4 (0 of 1 with the quote line) | The same backslashes, even with the quote line |
| gpt-5.4-mini | 25 of 28 | 1 of 3 without the quote line, **18 of 19 with it** | Without the line: the quote marks dropped. The one miss with it was an uncapped control call (question 2), which dropped the quotes around the name |
| gpt-5.4-nano | 0 of 2 | 0 of 2 | One quote mark dropped; once both joined into `<name>"<domain>` |
| gpt-6.2-sol | **8 of 8** | 8 of 8 (1 without the quote line, 7 with it) | Never changed |
| gpt-6.3-astra | **4 of 4** | 3 of 3 (no quote line) | Never changed |

`site:`, the `@` and the full domain were never changed by any model; only the quote marks were.

Whether the backslashes change the results is not clear: gpt-4.1-mini found a page for Contact A with a backslashed query, while gpt-5.4-mini and gpt-6.3-astra sent the exact query for the same person and found no source. Results differ from run to run, and 51 calls are too few to say more.

**Impact.** TR-62: use gpt-5.4-mini with the quote line, or gpt-6.2-sol (question 12), never the gpt-4.1 models. Our code should compare `action.query` with the query it wrote on every call, and treat a changed query as a failed step (record it, don't use its evidence as if our query ran).

## 2. Can we make it run only our query?

**Answer: Yes.**

**Evidence.** Every one of the 51 calls ran exactly **one** search action. With `max_tool_calls: 1` (47 calls): one search each. Without the cap, with only the instruction (4 control calls on gpt-5.4-mini): also one search each, but one of the four rewrote the query (it dropped the quotes around the name), and it was the only call of all 51 whose sources included LinkedIn.

**Impact.** TR-62: send `max_tool_calls: 1` and the "exactly this one search" instruction together. TR-58: one call is one search, so "searches per step" is simply "calls per step".

## 3. Can we count searches and pages?

**Answer: Partly. Searches yes; pages the AI opened, no.**

**Evidence.**
- **Searches:** count the `web_search_call` items whose `action.type` is `search`. That gave 1 for every call. Don't count the items themselves: one gpt-5.4-nano response held an extra `web_search_call` item with no `action` at all (status `completed`), next to the real search (status `searching`, even in the finished response).
- **Pages opened:** no `open_page` or `find_in_page` action appeared in any of the 51 calls. The guide says these appear only on reasoning models; none of the calls reported one.
- **Sources per search:** 0 to 17 URLs (`action.sources`), varying between models and runs for the same query.

**Impact.** TR-63 counts searches from `action.type === "search"`. Pages are counted by **our** page fetcher (TR-60), which reads each source page itself; the AI's own page reading can't be counted or capped.

## 4. Do we get source URLs we can fetch?

**Answer: Yes, from `action.sources` and from the URLs in our schema. Not from citations.**

**Evidence.**
- `action.sources` (with the `include` option) gave full `https://` URLs on gpt-4.1-mini, gpt-5.4-mini, gpt-5.4-nano, gpt-6.2-sol and gpt-6.3-astra. **gpt-4.1 never returned sources** (0 of 4 calls), with the same option.
- The `url` field in our strict schema was a full URL for every result reported.
- `url_citation` annotations: with the strict schema, only gpt-6.2-sol had them (2 in 5 of 7 calls); every other model had none. Without the schema (question 5), 1 each on gpt-5.4-mini and gpt-6.2-sol.
- Of the 25 email reports with a source URL, our own fetch read 20 pages (question 8).

**Impact.** TR-62's evidence schema asks for the source URL of each email itself; TR-60 fetches it. Don't rely on citations.

## 5. Structured output with `web_search` on, and `store: false`

**Answer: Yes.**

**Evidence.** All 49 calls with the strict JSON schema returned valid JSON in the schema, on all six models. All 51 calls used `store: false` with the tool, and none failed. The 2 calls without a schema returned plain text with citations.

**Impact.** TR-62 can use the same strict-schema pattern as Phase 2 (`textOption()` in `ai/client.ts`) and `store: false`.

## 6. Can a search be limited to one site?

**Answer: Not shown. The filter is accepted, but `juntocommunity.org` returned nothing either way.**

**Evidence.** `filters: { allowed_domains: ["juntocommunity.org"] }` was accepted (no error, 3 calls). But Q-site returned **0 sources and 0 results in all 9 calls**, on four models, with or without the filter. So whether the filter keeps results on one site couldn't be seen. The likely cause is that the search index has nothing for `juntocommunity.org`.

**Impact.** TR-62 step 1 (company website): don't depend on web search for it. The website is one of the six fields sent for each business, so our page fetcher (TR-60) can read that site directly. Use `allowed_domains` only as an extra, not as proof.

## 7. Can domains be excluded?

**Answer: Partly. The option works without error; the evidence that it removes LinkedIn is thin.**

**Evidence.** `filters: { blocked_domains: ["linkedin.com"] }` was accepted (3 calls on Q-person, Contacts B to D), and no LinkedIn URL came back. Without it, LinkedIn came back in 1 of the other 48 calls (the uncapped control call in question 2). The guide notes the published SDK omits `blocked_domains` from its types, so it is sent as a plain field.

**Impact.** TR-62: send `blocked_domains: ["linkedin.com"]` on every call. It doesn't replace rule 6: the page fetcher (TR-60) must still refuse LinkedIn and anything behind a login.

## 8. Are the reported emails really on the page?

**Answer: Yes, when the page could be read. But none was a person's own email, and most belonged to a different organisation.**

**Evidence.** For every email reported with a source URL, the script read `robots.txt`, fetched the page with a plain GET and an honest User-Agent naming JCA, and looked for the exact string:

| Outcome | Email reports |
|---|---|
| Found exactly on the page | 20 |
| Not found | 0 |
| Skipped: `robots.txt` disallows the page | 4 |
| Not HTML (a PDF) | 1 |
| Page unreachable | 0 |
| **Total** | **25** |

- **Forms seen** (of the 20 found): plain text in all 20, and a `mailto:` link as well in 8. No `name [at] domain`, no scrambled email and no JavaScript-only page came up; the sample is small, so this doesn't mean they don't exist.
- **Whose email:** only 7 of the 25 were on the expected domain (the contact's business, or `juntocommunity.org`), and **all 7 were general inboxes** (info@ style). **No personal email was found for any of the four contacts.** The other 18 were addresses of other sites: a site statistics aggregator, an app store page, a university PDF and a different organisation with a similar name. No address on `juntocommunity.org` was reported at all.
- **By contact** (Q-person calls): Contact A, 7 calls, a general inbox of their business once (found on the page). Contact B, 4 calls, general inboxes of their business once (found), in the uncapped control call. Contact C, 2 calls, a general inbox of their business both times, on another site's page that `robots.txt` closes to us. Contact D, 2 calls, nothing. (Contacts A to C share one business.)
- On the first check run, all 8 page fetches failed with a network error; run again with no change, they worked. A fetch failure is an access limit, never "not found".

**Impact.** TR-61: the exact string on its page is necessary but **not enough**. 18 of 25 exact matches were someone else's email. The check also needs the email to belong to the business (for example its domain matches the business's website) before it is accepted. TR-64: on these four contacts, the usual outcome was a general inbox, the Next Best Option, not a named contact.

## 9. Cost per call

**Answer:** about 1.4 cents a call on gpt-5.4-mini, of which 1 cent is the search fee.

**Prices** (Standard tier, read 2026-12-14 on https://developers.openai.com/api/docs/pricing):
- Web search: **$10.00 per 1,000 calls**, plus the search content tokens at the model's input rate. For gpt-4.1-mini (and gpt-4o-mini) those tokens are a fixed block of 8,000 input tokens per call.
- Tokens, per 1M (input / cached input / output): gpt-4.1 $2.00 / $0.50 / $8.00; gpt-4.1-mini $0.40 / $0.10 / $1.60; gpt-5.4-mini $0.75 / $0.075 / $4.50; gpt-5.4-nano $0.20 / $0.02 / $1.25; gpt-6.2-sol $2.00 / $0.10 / $10.00; gpt-6.3-astra $8.00 / $0.40 / $40.00.
- The docs say search actions are billed; whether `open_page` is billed is not stated (none happened here).

**Evidence** (per call: min / median / max):

| Model | Calls | Input tokens | Output tokens | Cost per call | 15 searches (one business) |
|---|---|---|---|---|---|
| gpt-4.1 | 4 | 2,607 / 9,907 / 31,865 | 80 / 108 / 137 | $0.012 / $0.027 / $0.049 | $0.41 (up to $0.74) |
| gpt-4.1-mini | 5 | 8,685 / 8,690 / 8,722 | 30 / 100 / 148 | $0.014 / $0.014 / $0.014 | $0.20 |
| gpt-5.4-mini | 28 | 4,690 / 7,151 / 8,795 | 68 / 149 / 465 | $0.011 / $0.014 / $0.018 | **$0.21 (up to $0.27)** |
| gpt-5.4-nano | 2 | 4,818 / 6,820 / 8,823 | 93 / 176 / 260 | $0.011 / $0.012 / $0.012 | $0.17 |
| gpt-6.2-sol | 8 | 4,774 / 10,585 / 10,829 | 85 / 263 / 271 | $0.012 / $0.026 / $0.034 | **$0.38 (up to $0.51)** |
| gpt-6.3-astra | 4 | 4,692 / 7,543 / 10,594 | 66 / 206 / 518 | $0.017 / $0.062 / $0.116 | $0.92 (up to $1.73) |

Cost = uncached input × input price + cached input × cached price + output × output price + $0.01 per search. Every call had exactly one search. gpt-4.1's input grows with the search content (up to 31,865 tokens), billed at its full rate.

**Cost per email found:** can't be given yet. No personal email was found in these runs (question 8), so the cost per accepted contact is still unknown; TR-69's real test should measure it.

**Impact.** TR-58 starting prices and caps (below). The search fee is most of the cost on the cheaper models, so the number of searches matters more than the model.

## 10. Time per call

**Answer:** 2 to 5 seconds on gpt-5.4-mini; up to 12 seconds on gpt-6.3-astra.

**Evidence** (wall time per call, min / median / max):

| Model | Seconds |
|---|---|
| gpt-4.1 | 2.4 / 4.9 / 7.2 |
| gpt-4.1-mini | 1.8 / 2.4 / 3.6 |
| gpt-5.4-mini | 2.1 / 2.9 / 5.4 |
| gpt-5.4-nano | 3.5 / 4.0 / 4.5 |
| gpt-6.2-sol | 3.6 / 5.8 / 6.3 |
| gpt-6.3-astra | 4.2 / 8.2 / 12.1 |

**Impact.** TR-58: a timeout per call well above the slowest seen (see the starting numbers). Phase 2's 12-second `AI_ATTEMPT_TIMEOUT_MS` is too tight for gpt-6.3-astra and close for the others; discovery needs its own.

## 11. Time per business

**Answer:** one business takes under a minute of OpenAI time at 15 searches on gpt-5.4-mini, well inside Vercel's documented limit. The project's own Vercel settings are **Unverified**.

**Evidence.**
- **6 calls in a row** for Contact A (Q-site, Q-domain, Q-name, Q-person, Q-site, Q-domain) on gpt-5.4-mini: **18.6 seconds** in all. Six calls in a row on gpt-6.2-sol (the repeat runs): **31.3 seconds**.
- **At 15 searches:** about 45 seconds on gpt-5.4-mini (median), up to about 80; about 90 seconds on gpt-6.2-sol. Our own page fetches (TR-60) come on top.
- **Vercel** (read 2026-12-15): with Fluid Compute, which is on by default for new projects, the function duration is by default 300 s on every plan; the maximum is 300 s on Hobby and 800 s on Pro and Enterprise. "This includes time spent processing the request and sending the response, including streamed responses", so streaming doesn't extend it. A timeout returns `504`.
- **This project:** no `maxDuration` in `vercel.json`; only `/api/translator/ai` sets one (`30`). The plan (Hobby or Pro) and whether Fluid Compute is on: **Unverified** (the project settings couldn't be seen).

**Impact.** TR-65: the discovery route needs its own `maxDuration` (for example 300), since the browser sends one business per request. TR-58: a time budget per business below that.

## 12. Which model?

**Answer: gpt-5.4-mini with the quote line. gpt-6.2-sol if Jeel prefers the model that kept every query without help.**

| | gpt-5.4-mini | gpt-6.2-sol | gpt-4.1 (Phase 2 default) |
|---|---|---|---|
| Exact query (Q1) | 18 of 19 with the quote line | 8 of 8 | 0 of 3 with quote marks |
| Only our search (Q2) | Yes, with the cap | Yes | Yes |
| Sources (Q4) | Yes | Yes, plus citations | **None** |
| Emails on the page (Q8) | Every reported email that could be read was there | Same | Same (1 report) |
| Cost per call, median | $0.014 | $0.026 | $0.027 |
| Time per call, median | 2.9 s | 5.8 s | 4.9 s |

The rest: gpt-4.1-mini adds backslashes even when told not to; gpt-5.4-nano breaks quote marks; gpt-6.3-astra kept every query but costs about 2.4 times gpt-6.2-sol and is the slowest. None found a personal email for the four contacts, so quality couldn't be compared on that.

**Impact.** The discovery model is not Phase 2's `OPENAI_MODEL` (gpt-4.1 by default, gpt-4o-mini in the local `.env`). TR-62 needs its own model setting for discovery.

## Recommendation

**Keep OpenAI web search,** with these settings:

- **Model:** gpt-5.4-mini, with the quote line in the instructions (fallback: gpt-6.2-sol). Its own setting, separate from `OPENAI_MODEL`.
- **Tool:** `{ type: "web_search", user_location: { type: "approximate", country: "US" }, filters: { blocked_domains: ["linkedin.com"] } }`. No `allowed_domains` for step 1: read the business's website directly instead.
- **Request:** `tool_choice: "required"`, `max_tool_calls: 1`, `include: ["web_search_call.action.sources"]`, a strict JSON schema, `store: false`, no retries.
- **Checks in our code:** the query actually run (`action.query`) equals the query we wrote, or the step counts as failed; searches counted from `action.type === "search"`; every email checked on its page by our fetcher **and** checked to belong to the business.

**Starting numbers for TR-58** (prices read 2026-12-14, times measured 2026-12-14 and 15, gpt-5.4-mini):

| Limit | Starting value | Why |
|---|---|---|
| Searches per step | 1 call = 1 search | Question 2 |
| Searches per business | 15 (the plan's figure) | About 45 s and $0.21 |
| Pages fetched per step | 3 (our fetcher) | Most useful results named 1 to 5 pages; the AI's own page reads can't be counted |
| Timeout per call | 20 s | Slowest seen: 5.4 s (gpt-5.4-mini), 12.1 s (gpt-6.3-astra) |
| Time per business | 120 s | 15 calls at the median is about 45 s; leaves room for page fetches and slow calls, inside a 300 s `maxDuration` |
| Cost per call | $0.014 median, $0.018 max | Question 9 |
| Cost cap per business | $0.30 | 15 calls at the max is $0.27 |
| Cost cap per run (10 businesses) | $3.00 | 10 × $0.30 |

## Decisions needed from Jeel

1. **The model:** gpt-5.4-mini with the quote line (cheapest that keeps the query), or gpt-6.2-sol (kept every query with no help, about twice the cost and time)? Either way it's a separate setting from Phase 2's `OPENAI_MODEL`.
2. **Email forms that count (before TR-61):** only plain text and `mailto:` were seen. Suggest accepting those two for now and leaving `[at]` forms, scrambled emails and JavaScript-only pages as "not found on the page" until we see them.
3. **Whose email it is (TR-61):** an exact string on the page isn't enough (18 of 25 belonged to someone else). Accept only an email on the business's own domain? Or also one on another domain when the page names the business?
4. **Time limit:** which Vercel plan the project is on and whether Fluid Compute is on (Unverified). With Hobby, 300 s is the ceiling for one business.
5. **Cost:** about $0.21 per business on gpt-5.4-mini ($0.38 on gpt-6.2-sol), with no spending limit on the OpenAI project. This is the cost approval in [PHASE3-CODE-GUIDE.md](PHASE3-CODE-GUIDE.md#17-open-decisions) (decision 2).
6. **What to expect:** for the four real contacts, no personal email was found, only general inboxes. The Next Best Option may be the common result, not "contact found". Worth knowing before the screen's wording (TR-66).
7. **The contact list:** Paul's approval of these four contacts is not recorded (**Unverified**).
