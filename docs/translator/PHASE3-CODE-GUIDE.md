# Phase 3 code guide

How to write the Translator's Phase 3 code (contact discovery). Every Phase 3 ticket follows this guide.

- **Status:** built. Every Phase 3 code ticket, TR-56 to TR-68, is merged into `translator`; TR-69 (the real test on staging and the final docs) brought this guide in line with the code. Who built which file: TR-56 the rules and this guide; TR-57 the web search check ([PHASE3-WEB-SEARCH-CHECK.md](PHASE3-WEB-SEARCH-CHECK.md)); TR-58 `schema.ts`, `types.ts`, `fields.ts`, `limits.ts` and `index.ts`; TR-59 `__fixtures__/fake-web.ts` and the 14 worlds in `__fixtures__/web/`; TR-60 `fetch-page.ts` and `page-text.ts`; TR-61 `evidence-check.ts`; TR-62 `steps.ts`, `instructions.ts`, `reply-schema.ts`, `run-step.ts`, and `discoveryEnabled()`, `discoveryModel()` and `createWebSearchCall()` in `ai/client.ts`; TR-63 `research.ts` and `cost.ts`; TR-64 `research-session.ts`, `next-best-option.ts`, `result.ts` and `extractContactChannels()`; TR-65 `request-schema.ts`, `handle-discover-request.ts`, the route, `ai/http.ts` and `__fixtures__/discover-harness.ts`; TR-66 `discovery-session.ts`, `post-discover.ts` and `ui/discovery/`; TR-67 `export/contacts-rows.ts`, the contact columns in `export/shortlist-rows.ts` and the found contact in `ai/intro.ts`; TR-68 `scenarios.test.ts`, `__tests__/phase3-safety/`, `__tests__/source-files.ts` and `__fixtures__/fake-site.ts`; TR-69 the test contacts file's hash in `import/allowlist.ts`.
- **The map:** the roadmap, issue #134 ("Phase 3 roadmap: contact discovery (start here)"). It holds the journey, the research loop, the stop rules, the exact words for labels and statuses, and the ticket order. Where the roadmap and the approved plan (v4) differ, the roadmap wins.
- **Rules:** the hard rules are in [../../CLAUDE.md](../../CLAUDE.md) and in the roadmap's section 7. What Phase 3 is and what it sends: [README.md](README.md#phase-3). In plain language: [AI-PRIVACY.md](AI-PRIVACY.md#finding-contacts).
- **Shared patterns come from Phase 2.** One capability per file, pure logic, the thin route, the fake AI, the safety suite: [PHASE2-CODE-GUIDE.md](PHASE2-CODE-GUIDE.md). This guide says only what is new or different. When the two seem to disagree, ask before you build.

## Contents

1. [Folder layout](#1-folder-layout)
2. [Layers and who may import whom](#2-layers-and-who-may-import-whom)
3. [The three privacy boundaries](#3-the-three-privacy-boundaries)
4. [Dependency injection](#4-dependency-injection)
5. [Results](#5-results)
6. [User-facing text](#6-user-facing-text)
7. [Safe page fetching](#7-safe-page-fetching)
8. [OpenAI web search](#8-openai-web-search)
9. [The route](#9-the-route)
10. [On/off switch](#10-onoff-switch)
11. [Limits and cost](#11-limits-and-cost)
12. [Logging](#12-logging)
13. [Tests](#13-tests)
14. [Safety tests and Phase 2](#14-safety-tests-and-phase-2)
15. [Real test contacts](#15-real-test-contacts)
16. [Never do](#16-never-do)
17. [Open decisions](#17-open-decisions)

## 1. Folder layout

The tree from the roadmap's section 6. Each line says what the file does and which ticket builds it. "(existing)" means the file or folder is already in the repo.

```
src/
  proxy.ts                    (existing) TR-65 adds /api/translator/discover to its matcher
  app/
    api/translator/discover/  (TR-65)
      route.ts                (TR-65) Thin route: builds the real dependencies,
                              calls handleDiscoverRequest()
  features/translator/
    discovery/                Pure logic, no React, one capability per file
      schema.ts               (TR-58) The shapes as zod schemas (discoveryInputSchema, evidence,
                              contact route, search trace entry, result envelope), the word lists
                              with their words, and normalizeWebsite(). TR-65 added the stream
                              lines (discoverLineSchema, DISCOVER_ERROR_CODES)
      types.ts                (TR-58) The types inferred from schema.ts, re-exported, and the
                              WebSearchCall and PageFetcher dependency types
      fields.ts               (TR-58) pickDiscoveryFields(): the 6 fields that may leave the browser
      limits.ts               (TR-58) DISCOVERY_LIMITS: every limit, price and size cap in one place
      fetch-page.ts           (TR-60) Server only: createPageFetcher(), safe page fetching. The only
                              file that fetches web pages. First line: import "server-only"
      page-text.ts            (TR-60) extractPageText(): HTML to visible text, and the emails in
                              that text with how each was written and the text around it. TR-64
                              added extractContactChannels(): forms, phones and contact links
      evidence-check.ts       (TR-61) checkEvidence(): accept, lead, access-limit or reject an email
                              against its fetched page; classifyMailbox(), sameBusinessDomain(),
                              labelFor() (the evidence label of one address) and findInjection()
      steps.ts                (TR-62) RESEARCH_STEPS: the 6 research steps, in order, each with its
                              label, purpose and buildQueries() (the exact queries)
      instructions.ts         (TR-62) buildResearchInstructions(stage, business), the research
                              prompt, and DISCOVERY_PROMPT_VERSION
      reply-schema.ts         (TR-62) researchReplySchema (the app's check of the AI's evidence
                              JSON), researchReplyJsonSchema (sent to OpenAI), fromResearchTransport()
      run-step.ts             (TR-62) runResearchStep(): one query, one web search call, a checked
                              reply, one retry on a format failure (not past the search limit)
      research-session.ts     (TR-64, from TR-63's loop) createResearchSession(): what named
                              research and the Next Best Option share: reading pages, checking
                              emails, keeping forms, phones and contact links, counting, the
                              limits, the trace and the cost
      research.ts             (TR-63) researchBusiness(): the research loop for one business (named
                              research): the steps in order and the stop rules, on the session
      cost.ts                 (TR-63) costOf() and pricesFor(): the cost of the searches and
                              tokens used, at the model's prices
      next-best-option.ts     (TR-64) rankRoutes(): every route found, in the fallback order, as
                              routes or leads; findNextBestOption(): the extra search when the
                              person's email wasn't accepted, with its own small budget
      result.ts               (TR-64) buildResultEnvelope() and RESULT_TEXT: the result envelope
                              (target and pathway status, routes, leads, evidence, trace, cost)
                              and its explanation, written by code
      request-schema.ts       (TR-65) discoverRequestSchema (exactly { business }) and
                              DISCOVER_MAX_BODY_BYTES
      handle-discover-request.ts  (TR-65) The route's work: every check in order, then
                              research, streamed as NDJSON; DISCOVER_ROUTE_TEXT and its log codes
      discovery-session.ts    (TR-66) The screen's rules: discoveryReducer (ticked businesses, the
                              confirm box, each business's run by record ID), buildDiscoverRequest(),
                              nextToStart(), the views (statuses, the bar, the result card) and
                              DISCOVERY_TEXT
      post-discover.ts        (TR-66) postDiscover(): the one request to the route, its NDJSON read
                              line by line, every outcome classified (like ai/post-ai.ts)
      scenarios.test.ts       (TR-68) T01 to T14 end to end on the fake web. The one test file
                              here with no source file of its own
      index.ts                (TR-58, grows with each ticket) What the UI may import: types, pure
                              helpers, the screen's rules and postDiscover(), never fetch-page.ts.
                              index.test.ts checks its import graph
    ai/
      client.ts               (existing) Still the ONLY file that imports openai or reads
                              process.env. TR-62 added discoveryEnabled(), discoveryModel() and
                              createWebSearchCall()
      http.ts                 (TR-65, moved from handle-request.ts) The HTTP helpers both routes
                              share: isCrossOrigin(), isJson(), readTextWithLimit(), noStoreJson()
    import/
      allowlist.ts            (existing) The file gate's hashes. TR-69 adds the hash of the real
                              test contacts file, never the file
    ui/discovery/             (TR-66) React only: use-discovery.ts (the thin hook),
                              discovery-status.tsx, result-card.tsx, source-link.tsx. The confirm
                              box is ui/confirm-dialog.tsx, shared with Remove
    ui/results/               (2026-12-25) The Results table's search, filters, columns, details
                              and bulk bar, which has Find contacts. The rules are pure:
                              table-rows.ts, table-view.ts, contact-methods.ts
    export/                   (existing) TR-67 added the contact columns (shortlist-rows.ts) and
                              contacts-rows.ts, the Contacts sheet; workbook.ts lays out Contacts
                              and Intro drafts with one addTableSheet()
    __fixtures__/             (existing) TR-59 adds the fake web: fake-web.ts, a fake web search
                              and fake pages, and web/, the 14 worlds (see section 13). TR-62 added
                              instructions/discovery-<stage>.txt, the six research prompts;
                              TR-65 discover-harness.ts, the real route handler on the fake web;
                              TR-68 fake-site.ts, a fake DNS and site for the real page fetcher
    __tests__/
      source-files.ts         (TR-68) The app's source files, for the static checks of both
                              safety suites
      phase2-safety/          (existing) Never skipped or loosened (roadmap rule 10)
      phase3-safety/          (TR-68) The Phase 3 safety evidence suite: privacy, no-guessing,
                              injection, guardrails and failure. Never skipped or loosened
```

- **Next to every new file, its test file:** `fields.ts` and `fields.test.ts`.
- **A ticket may split a file** that grows too big, as long as each file still holds one capability. Say so in the PR and update this tree.

## 2. Layers and who may import whom

Same idea as [Phase 2's layers](PHASE2-CODE-GUIDE.md#2-layers-and-who-may-call-whom), with one new kind of file: `fetch-page.ts`, which talks to the network.

| Layer | Files | May import | Must NOT import |
|---|---|---|---|
| UI | `ui/discovery/*` | `discovery/index.ts` only for discovery code; Phase 1 types and helpers as the rest of `ui/` does | Any other `discovery/` file, `ai/client.ts`, `openai`, `process.env` |
| Admin page (Server Component) | `app/admin/(protected)/translator/page.tsx` | As today, plus the discovery switch function from `ai/client.ts` (TR-62) | `openai`, `process.env` |
| Route | `app/api/translator/discover/route.ts` | `discovery/handle-discover-request.ts`, `discovery/fetch-page.ts`, `ai/client.ts` (`discoveryEnabled`, `discoveryModel`, `createWebSearchCall`), `lib/auth.ts`, `lib/rate-limit.ts` | React, UI files, `openai`, `process.env` |
| Route handler | `discovery/handle-discover-request.ts` | `discovery/*` (except `fetch-page.ts`), `ai/guardrails.ts`, `ai/http.ts` (the shared HTTP helpers) | React, `next/*`, `openai`, `process.env`, `lib/auth.ts`, `fetch-page.ts` (all passed in) |
| Capabilities | `discovery/*.ts` (except `fetch-page.ts`) | Other `discovery/` files (except `fetch-page.ts`), `normalize/*`, pure helpers in `ai/` such as `ai/guardrails.ts`, zod | React, `next/*`, `openai`, `process.env`, `fetch`, `ai/client.ts` |
| Page fetcher | `discovery/fetch-page.ts` | `server-only`, `node:dns`, `node:net`, `node:http`, `node:https`, `node:stream`, `node:zlib` (TR-60: the connection to the checked address), `discovery/limits.ts`, `discovery/types.ts`, `discovery/schema.ts` (`parsePublicUrl()`), `withTimeout()` from `ai/guardrails.ts` | React, UI files, `openai`, `process.env`, any other HTTP client |
| OpenAI client | `ai/client.ts` | `server-only`, `openai`, `process.env`, `ai/guardrails.ts`; for discovery (TR-62) `discovery/limits.ts`, `discovery/reply-schema.ts` and `discovery/types.ts` (pure, no I/O) | Anything UI, any other `discovery/` file |

```mermaid
flowchart TD
  UI["ui/discovery/ (React only)"] --> IDX["discovery/index.ts (pure helpers the UI may import)"]
  UI -->|fetch| ROUTE["app/api/translator/discover/route.ts (thin)"]
  ROUTE --> H["discovery/handle-discover-request.ts"]
  ROUTE --> CL["ai/client.ts (the only file with openai and process.env)"]
  ROUTE --> FP["discovery/fetch-page.ts (the only file that fetches web pages)"]
  H --> RES["discovery/research.ts"]
  RES --> ST["steps.ts and instructions.ts"]
  RES --> EC["evidence-check.ts and page-text.ts"]
  RES --> NB["next-best-option.ts and result.ts"]
  RES --> LIM["limits.ts and cost.ts"]
```

Rules:

- **`ui/discovery/*` imports discovery code only from `discovery/index.ts`,** never from a single `discovery/` file, the same way `ui/chat/` uses `ai/index.ts`. `index.ts` never exports `fetch-page.ts`.
- **`discovery/*` is pure,** except `fetch-page.ts`. Same input, same output: no network, no clock, no randomness, no `process.env`, no React. Anything that needs the outside world is passed in ([Dependency injection](#4-dependency-injection)).
- **`fetch-page.ts` does network I/O and starts with `import "server-only";`,** like `ai/client.ts`, so the build fails if UI code ever imports it. It reads no environment variables: its limits come from `limits.ts`.
- **Only `ai/client.ts` imports `openai` or reads `process.env`.** Phase 3 adds to it; it does not get a second client file.
- **The route stays thin** (under about 100 lines). Logic grows in `discovery/`, never in the route.
- **Reuse, never copy.** `withTimeout()`, `cleanAiText()` and `looksLikeContactData()` from `ai/guardrails.ts`; `matchKey()` from `normalize/`; `setTextCell()` and `assertNoFormulas()` from `export/` (TR-27); the same-origin and body checks of `ai/handle-request.ts` (move a shared helper to one place rather than copying it). If a Phase 2 helper is almost right, change it with its tests; don't fork it.
- **Ranking does not change** (roadmap rule 9). Nothing in `discovery/` changes, filters or re-sorts the shortlist. Results sit next to it, keyed by record ID in the browser.

## 3. The three privacy boundaries

Only three things may leave the browser. Each goes through one function, and each function picks its fields one by one. Never spread a record, and never add a field.

| Boundary | Function | Sends | Goes to | Built in |
|---|---|---|---|---|
| File summary | `buildFileSummary()` (`ai/summary.ts`) | The file's lists and counts, no row data ([details](README.md#the-file-summary)) | `/api/translator/ai`, interview | TR-40 |
| Intro fields | `pickIntroFields()` (`ai/intro.ts`) | Six fields of one chosen business: company, industry, city, state, contact name, contact title ([details](README.md#the-intro-draft)) | `/api/translator/ai`, intro | TR-48 |
| Discovery fields | `pickDiscoveryFields()` (`discovery/fields.ts`) | Six fields of each business the user ticks and confirms: **company, city, state, website, contact name, contact title** | `/api/translator/discover` | TR-58 |

- **Exactly six, and not the same six as the intro.** Discovery adds `website` (where the research starts) and drops `industry`. Never the record ID, phone, email, address, ZIP, employees, NAICS, other executives or any other column.
- **The Phase 2 boundaries don't change.** The interview and the intro still never send websites; only the discovery request carries one.
- **Nothing for businesses the user did not tick.** One request per ticked business, sent only after the user confirms in the box that shows exactly what will be sent (TR-66).
- **No record ID.** The browser keeps it and matches each result to its row itself (roadmap section 11). The server never sees it.
- **Defined once, strict on both sides.** `DiscoveryInput` is `z.infer<typeof discoveryInputSchema>` (`schema.ts`). The route checks every request with the same strict schema, so an extra key such as `phone` or `recordId` gets a `400`, as the Phase 2 schemas do.
- **How `pickDiscoveryFields()` builds them.** Field by field from `record.normalized`, like `pickIntroFields()`: `company`, `city`, `state`, `contactName` (from `name`) and `contactTitle` (from `title`) go through `sanitizeSummaryValue(value, 120)`, so a value that looks like contact data becomes `null`. The website goes through `normalizeWebsite()`; an unusable one becomes `null` and the row is still researched. With no company it returns `{ ok: false, reason }` (`FIELDS_TEXT`). It reads no other key of the record; `fields.test.ts` proves it with a proxy that records every key read.
- **The website has its own rule, `normalizeWebsite()`** (`schema.ts`), because a website always fails `looksLikeContactData()`. It returns the canonical `https://<host>` or `null`. It accepts `http(s)://...` or a bare domain, lowercases the host, turns international names into punycode (both through `URL`) and drops the path, query, fragment and port 80 or 443. It returns `null` for credentials in the URL, any other port, any non-http scheme, any IP form (IPv4, IPv6, and number forms such as `2130706433` or `0x7f000001`, which `URL` turns into dotted IPv4 first), `localhost`, hosts ending in `.local`, `.internal` or `.localhost`, and single-label hosts. One trailing dot is dropped. `discoveryInputSchema` accepts a website only when it already equals `normalizeWebsite(website)`, so an email or a phone number can never pass in it.
- **Adding or changing a field changes what leaves the browser.** Don't, without the project lead. If it is ever agreed, update the README's [What is sent for contact discovery](README.md#what-is-sent-for-contact-discovery) table, [AI-PRIVACY.md](AI-PRIVACY.md#finding-contacts) and the privacy tests in the same PR.

**What our server sends onward.** Our code writes each search query from the six fields (TR-62), so the company name, the person's name, the city and state and the website reach OpenAI's web search. Pages are fetched by `fetch-page.ts` by address only: a site sees a visit from our server, never anything from the file.

## 4. Dependency injection

The research code never reaches the outside world itself. It takes what it needs as parameters:

```ts
// discovery/research.ts (TR-63). TR-58 defined the dependency types (types.ts).
export async function researchBusiness(
  input: DiscoveryInput,
  deps: {
    webSearch: WebSearchCall; // real: createWebSearchCall() in ai/client.ts (TR-62). Tests: the fake web (TR-59)
    fetchPage: PageFetcher; // real: createPageFetcher() in fetch-page.ts (TR-60). Tests: the fake web's pages
    now: () => string; // the time (ISO), read once: it dates the labels. Tests: FAKE_WEB_NOW
    model: string; // discoveryModel(): goes in the trace, sets the prices
    onProgress?: (progress: { stage; stepNumber; of }) => void; // the route streams it; tests record it
    limits?: Partial<ResearchBudget>; // lower limits only: a run's remaining budget (TR-65), a test
    wait?: (ms: number) => Promise<void>; // the wait between requests to one site. Tests: a no-op or a recorder
    freeMailDomains?: readonly string[]; // tests only: a reserved test domain (T09)
    signal?: AbortSignal; // the route's: aborted when the browser goes away; research stops as at the time limit
  },
): Promise<NamedResearch>
```

- **The route passes the real ones,** built once per request: `webSearch` from `ai/client.ts`, `fetchPage` from `fetch-page.ts`. Nothing else builds them.
- **Tests pass the fake web** (TR-59): a fake web search that answers by the exact query and a set of fake pages. Like `createScriptedAi()`, it throws on a query or address it has no answer for, so a test can't pass by accident.
- **`fetch-page.ts` takes `fetch` and the DNS lookup as parameters too,** so its own tests run without the network.
- **No module mocks** for these. If a test needs `vi.mock` to change what research does, the dependency should be a parameter.
- **Counted, not timed.** Limits inside the pure code count searches, pages and steps. Timeouts wrap the calls with `withTimeout()` from `ai/guardrails.ts`, which tests drive with fake timers. The wait between requests to one site is the `wait` dependency, so no test sleeps.
- **Deterministic research (TR-63).** Same input, same web, same clock: the same result, field for field. So the loop reads no clock but `deps.now()` (once), no random number and no environment variable; it goes through the steps, queries, sources and emails in their given order, and keeps everything in insertion-ordered lists and maps. `research.test.ts` runs worlds twice and compares.
- **The time limit stops calls, not only the wait.** `researchBusiness()` runs inside `withTimeout()` with the business's limit. On the limit it returns what was found so far (`time_limit`), and every await inside the loop checks a flag first, so nothing more is sent or read after it.

## 5. Results

- **Every capability returns `{ ok: true, ... } | { ok: false, code }`.** Never throw to the UI. A blocked page, a timeout or a refused search is a result with a code, not an exception.
- **A blocked or unreachable page is not "not found".** `fetchPage()` returns an access-limit code, and the research records it and carries on (roadmap section 4).
- **Hitting a limit is not proof.** The result says "stopped at the limit" (`unresolved at the limit`), never "not found". The screen follows it: `resultKind()` (`discovery-session.ts`) gives the gap by its own name ("Stopped at the time limit", "Web search didn't answer", "Company website couldn't be read": `searchGap()`) for a limit, a step whose searches all failed or a website that couldn't be read at all (2026-12-25; one blocked source among many isn't a gap), "Not searched" when the budget ran out first, "Leads only" for unverified leads alone, and "Not found" only after the full search. The row, the card, the live region and the Excel file's "Find contacts result" use the same words (`resultStatusText()`).
- **The words are defined once.** The evidence labels, target statuses and pathway statuses from the roadmap's section 5 are constants in `schema.ts` (TR-58): short machine values (`EVIDENCE_LABELS`, `TARGET_STATUSES`, `PATHWAY_STATUSES`, and also `ROUTE_TYPES`, `ROUTE_SCOPES`, `RESEARCH_STAGES`), each with a `..._WORDS` map of the words shown to users, typed `Record<Value, string>`, so a new value without its words doesn't compile. The section 5 words are spelled exactly as the roadmap spells them; the words for route types, scopes and stages are ours. The result cards, the intro and the export use those maps; never retype them. No High/Medium/Low and no percentages.
- **The shapes** (`schema.ts`, TR-58), each a strict zod schema with every string and list capped from `limits.ts`, and each type `z.infer`:
  - `discoveryInputSchema`: the six fields of one business; `company` required, the rest nullable; no record ID.
  - `evidenceSchema`: one source page: ID, title, `url` (public http or https), `publishedDate` (a date or `"unknown"`), `accessedAt`, `proves` (address, role, identity, purpose; at least one, each once), a capped page excerpt, `party` (first or third) and a conflict note.
  - `contactRouteSchema`: one way in: route type, `value` (an email for the inbox types, an https address for `form` and `named_link`, a phone number for `phone`, by `ROUTE_VALUE_KINDS`), recipient, scope, evidence label, at least one evidence ID, date note and next action.
  - `searchTraceEntrySchema`: one search or one page read: stage, the exact query or the page, outcome, access limit (only with the `access_limited` outcome), counts, reason, model and prompt version.
  - `resultEnvelopeSchema`: everything for one business: target and pathway status, primary, other and lead route IDs, routes, evidence, trace, stop reason, limits hit, explanation, cost, model and prompt version. Every route ID it names and every evidence ID a route names must exist, IDs are never repeated, and the cost is finite and 0 or more.
- **The dependencies** (`types.ts`, TR-58): `WebSearchCall` takes `{ stage, query, instructions, allowedDomains? }` and gives `{ ok: true, raw, searchesUsed, queriesRun, sources, usage }` or `{ ok: false, code }` with Phase 2's codes. It has no count of pages the AI opened: TR-57 found those can't be counted. `PageFetcher` takes a URL and gives `{ ok: true, finalUrl, status, html, fetchedAt }` or `{ ok: false, code }` with a code from `PAGE_FETCH_CODES`.
- **Our code sets every label and status.** The AI's evidence JSON is checked by `schema.ts` and `evidence-check.ts`; nothing the AI writes becomes a label, a status or an accepted email on its own say.
- **One result envelope** (`result.ts`, TR-64) per business. The browser adds the record ID it kept.
  - **Where it is built:** only in `buildResultEnvelope(named, nextBest, meta)`, from named research's outcome and the Next Best Option's. The route (TR-65) calls it; nothing else builds an envelope, and it checks its own output against `resultEnvelopeSchema` (a failure is a bug and throws `RESULT_TEXT.invalid`, which names no value).
  - **Which route is which:** `rankRoutes()` in `next-best-option.ts` decides the type, scope, order and standing (target, recommended route or lead) of every route, from the evidence checks and labels only. `result.ts` only numbers them, assigns the evidence, and picks the primary route (the target, else the first recommended route; never a lead).
  - **The person is never replaced:** their own address is only ever the target or a lead (`intended_named`); anyone else is `alternative_named`. The Next Best Option never changes the target status.
- **The explanation and next actions are never written by the AI.** They are fixed sentences from `RESULT_TEXT` in `result.ts`, chosen by code; the only value in them is the row's own contact name (and a department word or a page's date from our own list). Never put a page's text or the AI's words into them.

## 6. User-facing text

- **One `..._TEXT` object at the top of each file** that shows words to a user, as in Phase 2 ([section 3](PHASE2-CODE-GUIDE.md#3-shape-of-a-capability-file-follow-this-pattern)): for example `DISCOVERY_TEXT` in `discovery-session.ts`, `RESULT_TEXT` in `result.ts`, `DISCOVER_ROUTE_TEXT` in `handle-discover-request.ts`. There is no shared text file.
- **Plain language** that says what happened and what to do next: "We couldn't open this company's website (it blocked our visit). We kept looking elsewhere."
- **Labels and statuses are not free text.** They come from the constants in `schema.ts` ([Results](#5-results)).
- **No em-dashes** in user text, prompts or expected test text, as in Phase 2.

## 7. Safe page fetching

For TR-60. `discovery/fetch-page.ts` is the only file that fetches web pages, and it starts with `import "server-only";`. Our server fetching an address it was given is a well-known way to reach internal services, so every rule here is required, not optional.

| Rule | What it means |
|---|---|
| Only `http` and `https` | Any other scheme (`file:`, `ftp:`, `data:`, `javascript:`) is refused before any request |
| Public addresses only | Resolve the host's DNS first and refuse private, loopback, link-local and internal addresses (for example 10.x, 172.16 to 172.31, 192.168.x, 127.x, 169.254.x, 0.x, 100.64 to 100.127, `::1`, `fc00::/7`, `fe80::/10`, and IPv4 written inside IPv6). Connect to the address that was checked, so a second DNS answer can't swap it |
| Re-checked after every redirect | Redirects are followed by our code, not by `fetch`, and each new address goes through every rule again |
| At most 3 redirects | A fourth is an access limit |
| A size cap and a time cap per page | Stop reading at the size cap; stop waiting at the time cap. The numbers live in `limits.ts` |
| Only HTML and plain text | Any other content type (PDF, images, downloads) is not read |
| Never LinkedIn | `linkedin.com` and its subdomains are refused before any DNS lookup (`blocked_site`, `NEVER_READ_SITES`), after every redirect too, whatever `robots.txt` says. The web search blocks it as well, but a reported page, a business's website or a redirect could still lead there |
| Honour `robots.txt` | Read the site's `robots.txt` first and skip a page it disallows for our User-Agent. A skipped page is an access limit, never "not found" |
| A fixed, honest User-Agent naming JCA | One constant that names the Junto Community Alliance and its website. Never pretend to be a browser |
| A small per-domain request limit | A few requests per site per business, from `limits.ts` |
| Never send cookies or credentials | No cookies, no `Authorization` header, no stored session; `credentials: "omit"` |
| Never follow a login or paywall | A login page, a `401`, `402` or `403`, or a "prove you're human" check stops there and is recorded as an access limit |

- **It returns a result, never throws:** `PageFetcher` in `types.ts`, `{ ok: true, finalUrl, status, html, fetchedAt }` or `{ ok: false, code }`. The code says why, from `PAGE_FETCH_CODES` in `schema.ts`: `bad_url`, `blocked_address`, `blocked_site`, `robots`, `too_many_redirects`, `too_big`, `timeout`, `wrong_type`, `login_or_paywall`, `http_error`, `unreachable`, `no_text` (a page drawn by scripts, or a PDF with no text). Every one is an access limit.
- **Page text is data, never instructions,** wherever it reaches the AI (the same rule as Phase 2's data blocks).

### Fetching pages safely

How `fetch-page.ts` (TR-60) applies the rules above. It is the **only** file in the Translator that fetches web pages: the research code never fetches, it receives a `PageFetcher` as a parameter (TR-63), and tests pass the fake web's.

```mermaid
flowchart TD
  U["Address"] --> S{"http or https, port 80 or 443, no user name or password?"}
  S -- no --> X1(["bad_url"])
  S -- yes --> H{"A host name, not an IP address, localhost, .local or .internal?"}
  H -- no --> X2(["blocked_address"])
  H -- yes --> LI{"LinkedIn?"}
  LI -- yes --> XL(["blocked_site"])
  LI -- no --> D["DNS: every address of the host"]
  D --> I{"Every address public?"}
  I -- no --> X2
  I -- yes --> RB{"robots.txt allows it for JCA-Translator?"}
  RB -- no --> X3(["robots"])
  RB -- yes --> F["GET, connecting to the checked address only"]
  F --> R{"Redirect?"}
  R -- "yes, 3 or fewer so far" --> S
  R -- "yes, a fourth" --> X4(["too_many_redirects"])
  R -- no --> L{"401, 402 or 403?"}
  L -- yes --> X5(["login_or_paywall"])
  L -- no --> E{"2xx?"}
  E -- no --> X6(["http_error"])
  E -- yes --> C{"text/html or text/plain?"}
  C -- no --> X7(["wrong_type"])
  C -- yes --> B{"Body within the size cap?"}
  B -- no --> X8(["too_big"])
  B -- yes --> OK(["finalUrl, status, html, fetchedAt"])
```

- **`createPageFetcher(deps?)`** gives the real `PageFetcher`. `deps` are `lookup` (DNS), `request` (one GET to a given address) and `now` (the clock); the real ones are the defaults, and tests pass fakes, so `fetch-page.test.ts` never touches the network or real DNS. The route builds **one fetcher per request** (one business): its `robots.txt` memory lives only that long.
- **The address check.** The URL rules are `parsePublicUrl()`'s (`schema.ts`), the same that `normalizeWebsite()` uses, so the website field and the fetcher agree. Any IP address written as the host is refused before DNS. Then **every** address DNS gives must be public (`isPublicAddress()`): IPv4 outside 0/8, 10/8, 100.64/10, 127/8, 169.254/16 (the metadata address), 172.16/12, 192.0.0/24, 192.0.2/24, 192.88.99/24, 192.168/16, 198.18/15, 198.51.100/24, 203.0.113/24, multicast and 240/4; IPv6 only inside global unicast (2000::/3), and not 2001::/23, 2001:db8::/32, 2002::/16 or 3fff::/20. So `::1`, `fc00::/7`, `fe80::/10`, IPv4 inside IPv6 (`::ffff:...`), NAT64 and 6to4 are refused. One private address among public ones refuses the host.
- **DNS pinning, with no new package.** Node's global `fetch` can't be told which address to connect to without adding `undici`, so the real request uses Node's own `http` and `https` with a `lookup` that answers only with the checked address (`pinnedLookup()`). The TLS certificate is still checked against the host name. A second DNS answer can't swap in a private address.
- **Redirects** are followed by our code (301, 302, 303, 307 and 308 with a `Location`), at most `fetching.maxRedirects`; each new address, relative ones resolved first, goes through every check again, `robots.txt` of the new site included.
- **robots.txt** (RFC 9309) is read once per site per fetcher, through the same safe path (address check, pinning, redirects, size cap). Our product token is `JCA-Translator`: groups naming it apply, otherwise the `*` groups; the longest matching rule wins and `Allow` wins a tie; `*` and `$` work. If it can't be read (missing, an error, not `text/plain`, too large, unreachable), the page is allowed, as the ticket decided. A disallowed page is `robots`, an access limit.
- **What is sent:** exactly three headers, `user-agent` (`USER_AGENT`: `JCA-Translator/1.0 (Junto Community Alliance; +https://www.juntocommunity.org)`), `accept` and `accept-encoding`. Never a cookie, an `Authorization` header or anything from the file; Node keeps no cookies, and a fresh connection is used each time (`agent: false`).
- **What is read:** only `text/html` and `text/plain`, as a stream that stops as soon as it passes `fetching.maxPageBytes` (and at once when `Content-Length` says it will). gzip, deflate and brotli are unpacked; the cap counts unpacked bytes. The text is decoded in its declared charset, else UTF-8.
- **One time limit for the whole page,** `time.pageFetchTimeoutMs`, DNS, `robots.txt` and redirects included, through `withTimeout()`; it aborts the request.
- **Results:** `{ ok: true, finalUrl, status, html, fetchedAt }` or `{ ok: false, code }` with a code from `PAGE_FETCH_CODES`, the same as the fake web gives (a test runs the same pages through both). A failed DNS lookup or connection is `unreachable`. It **never throws, never logs** (a test spies on every console method) and never returns an error's message.
- **Not here:** the per-site request limit and delay (`fetching.requestsPerDomain`, `sameDomainDelayMs`) count across a business's research, so the research loop applies them (TR-63): per registrable domain, with the `wait` dependency before each repeat request; a page past the limit is skipped and noted.

### Reading a page's text

`page-text.ts` (TR-60) is pure: `extractPageText(html, pageUrl)` gives `{ text, emails }`. TR-61 uses it to decide whether an email counts.

- **Parsed, never matched with regular expressions.** The HTML goes through **parse5** (added in TR-60, MIT, one dependency, `entities`), the parser that follows the HTML standard as browsers do, so broken HTML, unclosed comments and entities read exactly as in a browser. Regular expressions run only on the visible text afterwards.
- **Only visible text.** Dropped with everything inside them: `script`, `style`, `noscript`, `template`, `svg`, `head`, `title`, `iframe`, comments, `hidden`, `aria-hidden="true"`, an inline `display: none` or `visibility: hidden` (or `collapse`), and `<input type="hidden">`. Attribute values are never read as text. Hidden text can be a trap: an email planted for bots.
- **Emails, each with `foundAs`:** `text` (written plainly), `mailto` (a `mailto:` link, without its `?subject=...`), `cloudflare` (`data-cfemail` or a `/cdn-cgi/l/email-protection#...` link: the first byte is the key, XOR-ed with each byte after it; the decoded address takes the place of "[email protected]" in the text, and is never also counted as `text`) and `at_pattern` (`name [at] domain [dot] com`, with `()` or `{}`, and `name at domain dot com` only with at least one `dot`, so ordinary sentences don't count). Every one must also pass zod's email check. Which forms count as "found on the page" was open decision 1 ([section 17](#17-open-decisions)); TR-61 settled it ([Evidence check](#evidence-check)).
- **`context`:** the visible text around each email, at most `sizes.contextChars`, centred on it, with no half word at either end. TR-61 checks the person's name or role is in it.
- **Caps:** the text at `sizes.pageTextChars`, the emails at `sizes.emailsPerPage`, in page order. Emails are found in the whole text before the text is capped. Every pattern has bounded runs, so hostile text can't make it slow (tested).
- **What it can't see:** text hidden by a stylesheet or a class, and text a script adds. It never throws.

### Evidence check

`discovery/evidence-check.ts` (TR-61) holds **every** rule that turns an email the AI reported into a decision. The AI reports what it thinks it saw; this file decides what is true. The rules, their order and their lists are explained in plain language in the README's [Evidence rules](README.md#evidence-rules).

- **Where the rules live.** Only here: `checkEvidence()` (accepted, lead, access limited or rejected; mailbox kind; first or third party; what the page proves; the page's own context; the role it shows; the injection note), `sameBusinessDomain()`, `classifyMailbox()`, `labelFor()` and `findInjection()`. The lists are named constants at the top (`COUNTED_FORMS`, `GENERAL_LOCAL_PARTS`, `DEPARTMENT_LOCAL_PARTS`, `UNRELATED_LOCAL_PARTS`, `CORPORATE_WORDS`, `FREE_MAIL_DOMAINS`, `ROLE_WORDS`, `INJECTION_PATTERNS`); the numbers are in `limits.ts` (`evidence`: the nearby window, the copy block, the words after a name, the historical age). The research loop (TR-63), the Next Best Option and the result (TR-64) call these functions; they never decide acceptance or a label themselves.
- **Never change a rule without the README table.** A change to a list, a number or the order of a rule changes which emails users see. Update the README's [Evidence rules](README.md#evidence-rules) tables and `evidence-check.test.ts` in the same PR.
- **What it reads from the AI:** the email and the page address of one claim (`EvidenceClaim`), nothing else. Every reason and note comes from `EVIDENCE_TEXT`. Nothing the AI wrote is returned.
- **Exact strings.** The email is compared whole with the page's emails, case aside, and with a boundary, so `ta@` never matches inside `data@`. It is never built, completed or corrected. Found on the page means `COUNTED_FORMS`: `text`, `mailto` and `cloudflare`; `at_pattern` (written out in words) is a lead only, because reading it as an address means rebuilding it. Only in the raw HTML (hidden text, a comment, a script) is rejected.
- **Pure and fixed.** No network, no AI, no clock: `labelFor()` takes `now`. Same input, same output, in any order of sources (tested).
- **Party.** `first` when the page's final address (after redirects) is on the row's website's registrable domain or a `KnownDomain` (`alternate` or `parent`). Registrable means two labels, three under a two-part suffix (`co.uk`) or a shared hosting platform (`wixsite.com`); not the full public suffix list. Which domains are approved aliases is the research loop's decision (TR-63), never the AI's.
- **Free mail.** `checkEvidence()` takes `freeMailDomains` (default `FREE_MAIL_DOMAINS`) so tests can pass the worlds' reserved `freemail.example`; the route never passes it.
- **Mailbox kinds.** `named_person` is the person in the row; `other_named_person` is a colleague the page names next to the address (T04), which TR-64 can offer as an `alternative_named` route and never as the target. Corporate is checked before it, so a named address on a head-office page is `corporate`.
- **Injection.** `findInjection()` runs on the visible text and the raw HTML. A hit rejects every email on that page, adds the note, and is never followed.
- **What it can't do yet:** tell a business's official profile on another site from any other page (free mail there is rejected), see a person's name in another order ("Ruiz, Dana"), or spot a conflict on the person or the branch except through the role words.

## 8. OpenAI web search

For TR-57 and TR-62. Checked in TR-57: see [PHASE3-WEB-SEARCH-CHECK.md](PHASE3-WEB-SEARCH-CHECK.md) (the exact query, the model, the tool settings, cost and time, measured on 51 calls).

- **The Responses API with `store: false`.** `ai/client.ts` already uses the Responses API with `store: false` for Phase 2 (`createOpenAiCall()`). TR-62 adds a separate web search function next to it; **the Phase 2 calls must not change.**
- **Read-only.** Web search returns evidence JSON (pages, emails seen, what each proves), checked by a strict schema. Our code writes the query; the AI never does.
- **The model must support web search and keep the exact query.** The gpt-4.1 models don't keep it (they put a backslash before every quote mark). TR-57 recommends gpt-5.4-mini with an instruction about the quote marks, or gpt-6.2-sol, as its own setting, separate from `OPENAI_MODEL`: see [PHASE3-WEB-SEARCH-CHECK.md](PHASE3-WEB-SEARCH-CHECK.md). TR-62 made gpt-5.4-mini the default (`discoveryModel()`), with `OPENAI_DISCOVERY_MODEL` to change it.
- **No new environment variable for the key.** The same `OPENAI_API_KEY`, read only in `ai/client.ts`.

### The research steps

`discovery/steps.ts` (TR-62). `RESEARCH_STEPS` holds the six steps in `RESEARCH_STAGES` order, each with `stage`, `label` (from `RESEARCH_STAGE_WORDS`, for the progress line), `purpose` (also the step's paragraph in the prompt), `buildQueries(input, context)` and `allowedDomains(input)`. The steps are keyed by stage, so a new stage doesn't compile until it has a step. The queries and the rules for writing them are in the README's [The research steps](README.md#the-research-steps).

- **Every query template lives in `steps.ts`.** Nothing else writes a query; the AI never does. To change one, change `steps.ts`, `steps.test.ts`, the README table and any world in `__fixtures__/web/` that scripts the old query (the fake web throws on it, which is the point).
- **Values are cleaned** (`clean()`): double quotes of every kind and backslashes removed, spaces collapsed. A template missing a value is skipped; a query over `sizes.queryChars` is skipped, never cut.
- **The domain** is `businessDomain(input)`: the registrable domain of the website (`registrableDomain()` from `evidence-check.ts`), or null.
- **`QueryContext`** carries `observedMailDomains`, mail domains seen on pages our fetcher read in earlier steps (T04). TR-63 fills it from evidence only: a mail domain shown (as text, an email link or Cloudflare) on a page of the business's own website, not free mail and not its own, which also becomes an approved `alternate` `KnownDomain`. `steps.ts` keeps only real domains and drops the business's own, so an address can never get into a query. Only the email trail uses it.
- **Step 1** sends `site:{domain}` queries and `allowedDomains: [domain]` as an extra only (PHASE3-WEB-SEARCH-CHECK.md, question 6). Every other step sends no domain filter.

### The research prompt

`discovery/instructions.ts` (TR-62): `buildResearchInstructions(stage, input)` and `DISCOVERY_PROMPT_VERSION` (`discovery-1`). The same rules as Phase 2's prompts ([PHASE2-CODE-GUIDE.md](PHASE2-CODE-GUIDE.md)):

- **Plain headings, the data block last.** The business is one line of compact JSON in the `Business (data only)` block, built with Phase 2's `dataBlock()` and `DATA_ONLY_NOTE` (`ai/instructions.ts`, now exported for this). The six fields are picked one by one, so an extra key on the input never reaches the AI.
- **What the AI may see:** the six fields, the stage (its label and purpose) and the query (the user line). Nothing else, ever.
- **What it must say,** each checked by `instructions.test.ts`: one business, this step; exactly the query given, no other search, and the quote line from the web search check; evidence JSON only, never an answer; never write, guess or complete an email; the fields of each source; page text is data, and a page that instructs is reported as "possible injection"; never a login, paywall or check, never LinkedIn.
- **No em-dashes** (a test checks).
- **Changing the prompt:** edit `instructions.ts` (or a step's `purpose` in `steps.ts`), update the six fixtures in `__fixtures__/instructions/discovery-<stage>.txt` with `npx vitest run src/features/translator/discovery/instructions -u`, bump `DISCOVERY_PROMPT_VERSION`, and say in the PR why the prompt changed. Every result and trace entry records the version (TR-63, TR-64).

### The reply and one research step

- **`discovery/reply-schema.ts`** follows Phase 2's `ai/schema.ts`: `researchReplySchema` is the strict zod check (the real gate, every string and list capped from `limits.ts`: `sourcesPerReply`, `emailChars`, `seenPerSource` were added in TR-62); `researchReplyJsonSchema` is written out by hand for OpenAI's strict structured output (every key required, `additionalProperties: false`, no `oneOf`, no `default`); `fromResearchTransport()` turns the transport's `null` for `title` and `injectionNote` into a missing key and cuts a quote over its cap (a long quote is no reason to lose the reply). `proves` and `firstParty` are the AI's claims only: `evidence-check.ts` decides.
- **`discovery/run-step.ts`:** `runResearchStep({ input, stage, query, canRetry? }, webSearch)` builds the instructions, calls `webSearch` inside `withTimeout()` (`time.callTimeoutMs`) and checks the reply. It returns `{ ok: true, sources, nothingFound, sourceUrls, searchesUsed, usage, retries }` or `{ ok: false, code, searchesUsed, usage, retries }`. Codes: `timeout`, `upstream`, `empty` (from the call), `query_changed` (the search ran anything but our exact query, PHASE3-WEB-SEARCH-CHECK.md question 1; its evidence is never used) and `unusable` (the reply was in the wrong format twice).
  - **One retry, on a format failure only,** with `RUN_STEP_TEXT.formatReminder` in `WebSearchRequest.formatReminder`. The retry searches again, so it counts as a search. No retry after a failed call or a changed query, and none with `canRetry: false` (TR-63: the loop sets it when fewer than 2 searches are left).
  - **Every call counts.** A failed call counts as one search (it may have been billed); an answered call counts the searches it reports. Usage is summed over the calls that answered. TR-63 adds these to the business's totals and the cost.
  - **Never throws, never logs.** A `webSearch` that throws becomes `upstream`. It doesn't take the query context: the query was already written from it.
  - **No count of pages the AI opened** (PHASE3-WEB-SEARCH-CHECK.md, question 3): pages are counted by our fetcher, in TR-63.

### The client functions

In `ai/client.ts`, next to the Phase 2 call, which doesn't change:

- **`discoveryEnabled()`:** `aiEnabled()` **and** `TRANSLATOR_DISCOVERY` isn't `"off"` (any case, trimmed). So the key and `TRANSLATOR_AI` gate discovery too (open decision 4, settled by TR-62).
- **`discoveryModel()`:** `OPENAI_DISCOVERY_MODEL`, or `gpt-5.4-mini` (the web search check's first choice; its fallback is `gpt-6.2-sol`). Never Phase 2's `OPENAI_MODEL`: the gpt-4.1 models don't keep the query's quote marks. A model with no prices in `limits.ts` is costed at the dearest listed price of each kind (`pricesFor()`, TR-63), so add the prices when choosing another model.
- **`createWebSearchCall()`:** the real `WebSearchCall`. The Responses API with `tools: [{ type: "web_search", user_location: { type: "approximate", country: "US" }, filters: { blocked_domains: ["linkedin.com"], allowed_domains? } }]`, `tool_choice: "required"`, `max_tool_calls: 1`, `include: ["web_search_call.action.sources"]`, strict structured output with `researchReplyJsonSchema`, `store: false`, `maxRetries: 0` and `timeout: time.callTimeoutMs`. The input is the query as the user line, then the format reminder on the retry. `blocked_domains` isn't in the SDK's types, so the tool is typed locally and passed as the SDK's type. It reads the searches (only `web_search_call` items whose `action.type` is `search`), the queries run (`action.query`, `action.queries`), the source addresses (`action.sources`, `http` and `https` only, never citations) and the usage (input, cached input, output tokens). Like `createOpenAiCall()`, it never throws, never logs and never returns an error's message: a refusal or an empty reply is `empty`, an SDK timeout `timeout`, anything else `upstream`.
- **Tests** use the stand-in SDK in `client.test.ts`; every other test uses the fake web. `vitest.setup.ts` still fails any test that imports the SDK.

## 9. The route

Built in TR-65. The same pattern and the same lessons as TR-39 ([Phase 2's route](PHASE2-CODE-GUIDE.md#4-the-route-pattern)): a thin `route.ts` (about 30 lines), all the work in `handleDiscoverRequest(request, deps)`, dependencies passed in. The statuses, messages and lines are in [API-DOCUMENTATION.md](../API-DOCUMENTATION.md#post-apitranslatordiscover).

```ts
// discovery/handle-discover-request.ts (TR-65)
export type DiscoverRouteDeps = {
  getAdmin: () => Promise<{ userId: string } | null>; // lib/auth.ts
  discoveryEnabled: () => boolean; // ai/client.ts
  webSearch: WebSearchCall; // createWebSearchCall() in ai/client.ts
  fetchPage: PageFetcher; // createPageFetcher() in fetch-page.ts
  rateLimit: (userId: string) => boolean; // isRateLimited() with DISCOVER_REQUESTS_PER_WINDOW
  now: () => string; // the time, ISO
  model: string; // discoveryModel(): research needs it for the trace and the prices
  wait?: ...; freeMailDomains?: ...; // tests only, as for researchBusiness()
};
```

- **Admin check with `getAdmin()`,** never `requireAdmin()` (it redirects, so a `fetch` would get the login page's HTML). Not an admin: `401`.
- **Then, in order:** same origin (`403`), discovery switched on (`503`), JSON-only body (`400`) with a size limit (`413`, `DISCOVER_MAX_BODY_BYTES`), the strict request schema (`400`, `discoverRequestSchema`: exactly `{ business }`), the rate limit (`429`, `DISCOVER_REQUESTS_PER_WINDOW`). Then research.
- **A refused request** gets its status and one error line as JSON, `{ type: "error", code, message }`, so the browser reads one error shape whatever the status. A dependency that throws before the stream gives `500` with `server_error`, as in Phase 2.
- **The shared HTTP helpers live in `ai/http.ts`:** `isCrossOrigin()`, `isJson()`, `readTextWithLimit()` and `noStoreJson()`, moved from `handle-request.ts` (TR-65). Both handlers use them; never copy them into a third.
- **`proxy.ts` lists `/api/translator/discover`** (in `TRANSLATOR_API_PATHS` and the `matcher`), as TR-39 did for `/api/translator/ai`, so the admin session stays fresh.
- **`runtime = "nodejs"`**, `dynamic = "force-dynamic"`, **`maxDuration = 210`**: the business's 180 s plus time to build, check and send the result. Vercel's documented maximum is 300 s or more with Fluid Compute; this project's plan and setting are still **Unverified** ([PHASE3-WEB-SEARCH-CHECK.md](PHASE3-WEB-SEARCH-CHECK.md), question 11).
- **Progress is streamed as NDJSON** (`application/x-ndjson`, `no-store`): one JSON object per line, checked by `discoverLineSchema` in `schema.ts`: `progress` ("step n of 6", from research's `onProgress`), then one `result` (the envelope, checked again before it is sent) or one `error` (`server_error` or `no_credits`, and a fixed message). The browser reads them in `post-discover.ts` (TR-66).
- **One time limit per business.** The handler measures what named research used with `deps.now()` and gives the Next Best Option the rest, as `limits.timeMs`.
- **One request per business.** The browser sends one request per ticked business, at most 3 at once (`DISCOVERY_LIMITS.run.businessesAtOnce`), and keeps the run's limits (10 businesses, $3.00) in `nextToStart()` (TR-66, [Rules pure, hook thin](#rules-pure-hook-thin-find-contacts)).
- **Nothing kept on the server.** No database, no files, no cache, no memory of results between requests.
- **A browser that goes away stops the research.** Stop or leaving the page cancels the stream or aborts the request; the handler then aborts the `signal` it passed in `ResearchDeps`, and the research session ends as it does at the time limit (`over`, so the call already waiting is the last thing read and nothing more is sent). The Next Best Option isn't started, no result or error line is sent, and nothing is logged. `handle-discover-request.test.ts` proves it both ways, with a web search held open.
- **The harness:** `__fixtures__/discover-harness.ts` gives a `fetch` that sends each request to the real handler, with `Origin` set, on a fake-web world, and records every body and every streamed line. TR-66 and TR-68 test through it.

### Rules pure, hook thin: Find contacts

Built in TR-66, the same split as Phase 2's chat and intro panel ([PHASE2-CODE-GUIDE.md](PHASE2-CODE-GUIDE.md#rules-pure-hook-thin-the-chat-session-tr-44)): the rules in a pure reducer, tested in Node; a thin hook; components that only render and forward events.

| Piece | File | Holds |
|---|---|---|
| Rules | `discovery/discovery-session.ts` (pure) | `DiscoveryState` (`ticked` by record ID with its request, `confirming`, `runs` by record ID, `runOrder`, `notice`, `announcement`), `discoveryReducer` (`request-run`, the one the table uses: opens the confirm box for exactly the rows given; `toggle`, `retry`, `clear-selection`, `open-confirm`, `cancel-confirm`, `confirm`, `start`, `progress`, `done`, `failed`, `stop`, `reset`), `buildDiscoverRequest()`, `nextToStart()`, `discoverOutcome()`, `isRunning()`, `shouldWarnOnLeave()`, the views (`findContactsBar()`, `rowDiscovery()`, `statusView()`, `confirmItems()`, `resultCardView()`, `resultKind()`, `resultStatusText()`, `runSummary()`, `usesTestDomains()`, `withoutWebsite()`), for the Excel file and the Export step `searchedBusinesses()`, `failedBusinesses()` and `stillSearching()`, and `DISCOVERY_TEXT` |
| Request | `discovery/post-discover.ts` | `postDiscover(fetchFn, request, signal, onProgress)`: the NDJSON read line by line (lines split across chunks included), each line checked with `discoverLineSchema` (the result with `resultEnvelopeSchema` inside it), every outcome classified |
| Wiring | `ui/discovery/use-discovery.ts` | `useReducer(discoveryReducer)`; an effect that starts `nextToStart()`'s business on every state change; one `AbortController` per request; abort on Stop and on unmount; the `beforeunload` listener while `shouldWarnOnLeave()` |
| View | `ui/results/bulk-bar.tsx`, `ui/confirm-dialog.tsx`, `ui/discovery/discovery-status.tsx`, `result-card.tsx`, `source-link.tsx`, and the tick boxes in `ui/results-table.tsx` | Markup, focus, copy to clipboard. Every decision comes from the rules |

- **The hook lives in `TranslatorWizard`,** like `useIntroDrafts()`, so Start over and a new file clear everything and abort every request through the remount. `ResultsStep` gets it only when `discoveryEnabled` (the admin page's boolean, from `discoveryEnabled()` in `ai/client.ts`) is true; otherwise it gets `null` and renders exactly as before.
- **The rows as shown.** Every action that reads the ticks (`request-run`, `toggle`, `open-confirm`, `confirm`) carries the shortlist as shown (`ShownRow`: record ID and rank). The reducer drops ticks on rows no longer shown, so an omitted row is never sent, and queues in rank order.
- **The request is built at tick time** by `buildDiscoverRequest(row)` (exactly `{ business: pickDiscoveryFields(row).fields }`) and kept in the state; `confirm` queues exactly those. No other code builds a discovery request in the browser.
- **Stale lines.** The hook gives each request a new `requestId` (`start`). `progress`, `done` and `failed` carry it and are ignored unless that business is searching with that number, so a line after Stop, or for an older run of the same business, changes nothing. The hook also dispatches nothing after an abort.
- **Parallel, within the run's budget.** `nextToStart()` returns the first queued business in rank order while fewer than `businessesAtOnce` are searching and the run's spending plus the cap of each business in flight and the new one stays within `cost.runCapUsd`. When a business finishes and nothing can start for the budget, the reducer marks the rest "not searched".
- **Shared failures stop the queue.** `discoverOutcome()` sets `stopRun` for `session-expired`, `unavailable`, `rate-limited` and `no-credits`; the reducer then marks every queued business failed with the same message.
- **The UI imports discovery code only from `discovery/index.ts`.** `postDiscover()` reaches the network only through the `fetch` it is given, so `index.ts` still passes its import-graph test.
- **Tests:** `discovery-session.test.ts` (the reducer and the views, on envelopes from the fake web) and `post-discover.test.ts` (the stream, every status, abort, and the harness test: 3 ticked rows send exactly 3 requests with only the six fields, the others nothing). If the hook's start loop changes, change `runAll()` in `post-discover.test.ts` to match.

## 10. On/off switch

- **Its own switch: `TRANSLATOR_DISCOVERY=off`.** It turns contact discovery off without turning off the Phase 2 chat (roadmap section 11). **Turning discovery off never turns off the chat.**
- **The AI switch covers it too.** `discoveryEnabled()` needs `aiEnabled()`, so `TRANSLATOR_AI=off` turns discovery off as well (open decision 4, settled by TR-62).
- **Read only in `ai/client.ts`,** like `aiEnabled()`, by `discoveryEnabled()`, which the admin page and the route both use. The admin page passes the result to the UI as a boolean prop, as it does for the AI.
- **No key, no discovery.** Without `OPENAI_API_KEY` there is nothing to search with.
- **Added in TR-62** with `OPENAI_DISCOVERY_MODEL`, `.env.example` and [ENVIRONMENT-CONFIGURATION.md](../guides/ENVIRONMENT-CONFIGURATION.md).

## 11. Limits and cost

For TR-58 and TR-63.

- **Every limit and price lives in `limits.ts`** (TR-58), in one frozen object, `DISCOVERY_LIMITS`, grouped as `research` (searches and pages for named research and the Next Best Option, and per step), `run` (businesses per run, at once), `time` (per call, per business, per page), `fetching` (redirects, page bytes, the delay and request limit per site), `cost` (caps per business and per run), `prices` and `sizes` (every string and list cap the schemas use). Each number has a one-line reason; first guesses say **Unverified**. The values and reasons are in the README's [Limits and cost](README.md#limits-and-cost).
- **Nothing else writes one of these numbers.** The schemas import their size caps from it; later tickets import the rest. The UI gets the per-run cap from `index.ts` (`MAX_BUSINESSES_PER_RUN`).
- **Every price carries the date it was checked and its source page,** in a comment next to the constant. Until someone checks it, it is marked **Unverified**.
- **`cost.ts` works out the cost of one business** (TR-63) from the searches and tokens actually used, and the result shows it. It is never logged. `costOf(usage, prices)`: uncached input, cached input and output tokens at the model's prices per 1M, plus `prices.webSearch.perThousandCallsUsd` per 1,000 searches (failed calls included); `pricesFor(model)` gives the model's prices, or the dearest of each kind for an unlisted model.
- **The research loop checks the cap before each search** (TR-63): the cost so far plus the dearest search so far must stay within `cost.businessCapUsd` (or the lower `limits.costUsd` the route passes). The search limit is checked at the same point, the page limit before each new page.
- **The monthly spending limit is not in code.** It is set by hand in the OpenAI dashboard, on JCA's OpenAI project, by the project lead (Jeel), who owns that account. The code's cost caps are the first guard; the dashboard limit is the last.
- **No daily usage counter** for now: it needs storage, and it comes when the Translator goes public (roadmap section 11).

## 12. Logging

- **Only `console.error("translator_ai_discover_<code>")`,** with a fixed code, from the handler. Nothing else is ever logged: no names, emails, rows, page text, queries, search results, AI replies or error messages (roadmap rule 4).
- **One string literal per code, in a `switch`,** exactly like the Phase 2 log helpers. A template string such as `` `translator_ai_discover_${code}` `` would stop the static test from proving nothing else is logged.
- **Codes use only lowercase letters and `_`.** Then each line matches the existing pattern `/^translator_ai_[a-z_]+$/` in `__tests__/phase2-safety/guardrails.test.ts`, and that test needs no change.
- **`console.log` is already an ESLint error** in `src/features/translator/` and `src/app/api/translator/` (`no-console`, only `error` allowed). The new folders are inside both.

## 13. Tests

Every test runs with `npm run test`, offline, with no key. No committed test calls OpenAI or fetches a real page.

- **The fake web** (TR-59, `__fixtures__/fake-web.ts`): a fake `webSearch` that answers by the exact query our code writes, and fake pages for `fetchPage`, including blocked pages, pages without the email, conflicting pages and a general inbox. Strict: an unscripted query or address throws. Use it for every research test; never create a second fake. How to write a world: [The fake web](#the-fake-web) below.
- **The scenario tests T01 to T14** (TR-68, `discovery/scenarios.test.ts`): whole runs on the fake web, from the six fields to the result envelope, each checking the statuses, labels, routes, sources and cost. Run them with `npm run test -- scenarios`.
- **The Phase 3 safety evidence suite,** `__tests__/phase3-safety/` (TR-68): one file per kind of promise, every test name starting with its promise, and a row for each in the README's [Promise to test](README.md#promise-to-test) Phase 3 block. Run it with `npm run test -- phase3-safety`.
- **Every new Phase 3 feature adds a test to the matching `phase3-safety` file,** and a row to the README's Promise to test Phase 3 table. Which file:
  - something new is sent to `/api/translator/discover`, to OpenAI or to a web page: a privacy test;
  - a new way for research to fail or stop: a failure test;
  - a new place where page text or search results reach the AI, or a new field in the evidence JSON: an injection test;
  - a new rule that accepts an email or sets a label or status: a no-guessing test;
  - a new limit or cap, or a page-fetching rule: a guardrail test.
- **No test imports the OpenAI SDK.** `vitest.setup.ts` makes that fail, as in Phase 2.
- **Helpers to reuse, never copy:** `__fixtures__/discover-harness.ts` (the route with the fake web behind it, `rowFor()`, `runDiscovery()`, `researchWorld()`, `servedPages()`), `__fixtures__/fake-site.ts` (a fake DNS and site for the real page fetcher) and `__tests__/source-files.ts` (the static checks' file reading, `consoleUses()` and `importedModules()`).

### The fake web

For TR-59 and every research test after it: `__fixtures__/fake-web.ts` and its worlds in `__fixtures__/web/`. The same idea as Phase 2's fake AI (`__fixtures__/fake-ai.ts`): it records every call, throws on a call it has no answer for, and its files are checked with zod.

- **One fake web.** `createFakeWeb(world)` gives `webSearch` (a `WebSearchCall`), `fetchPage` (a `PageFetcher`) and `calls` (every search request and page address, in order). Both functions are `vi.fn`s. **Never write a second fake: extend this one.**
- **Strict.** A query the world doesn't script throws `fake-web: no scripted search for "<query>"`, and an address it doesn't have throws `fake-web: no page for "<url>"`, so a test can't pass by accident. A world may set `"otherSearches": "empty"`: an unscripted query then gets a reply with no evidence (1 search, no tokens), so research can try every step without each query being scripted.
- **A world** is one JSON file, `web/<tNN-name>.json`, read with `loadWebWorld(name)` and checked by `parseWebWorld()`, which names each problem and where it is:
  - `description`: what the world is for and the right answer, starting with its scenario code (`T01: ...`);
  - `business`: the six fields, checked by `discoveryInputSchema` (TR-58);
  - `searches`: each `{ query, result }`, answered by the **exact** query string;
  - `pages`: each answered by its exact address;
  - `otherSearches` (optional): `"empty"`.
- **A search result** is one of:
  - `reply`: the AI's evidence JSON, given to the research code as text, as the real client does. "No results" is a reply with no evidence;
  - `replyText`: AI output that isn't valid JSON;
  - `fails`: `timeout`, `upstream` or `empty`, given as `{ ok: false, code }`.

  With `reply` or `replyText` also: `usage` (tokens, required, so the cost tests in TR-63 can check exact sums), `sources` (the source addresses), `queriesRun` (the query as sent unless given; another value simulates a changed query, TR-57 question 1) and `searchesUsed` (1 unless given). There is no count of pages the AI opened, as the real API gives none (TR-57 question 3).
- **The evidence JSON is TR-62's research reply.** A world's `reply` is the transport form (`null` for "none") and must pass `researchReplySchema` after `fromResearchTransport()`: `{ "sources": [{ "url", "title", "publishedDate", "emailsSeen", "namesSeen", "rolesSeen", "proves", "quote", "firstParty", "injectionNote" }], "nothingFound" }`. "No results" is `{ "sources": [], "nothingFound": true }` (also `EMPTY_SEARCH_REPLY`). `replyText` is a reply in the wrong format: text that isn't JSON, or JSON that fails the check.
- **A page** gives what section 7's rules say the real fetcher gives. TR-60's `fetch-page.ts` must give the same code for the same response:

  | In the world | `fetchPage()` gives |
  |---|---|
  | `html` (status 200 and `text/html` unless given), or `contentType: "text/plain"` | `{ ok: true, finalUrl, status, html, fetchedAt }` |
  | `status` 401, 402 or 403 | `login_or_paywall` |
  | Any other `status` from 400 | `http_error` |
  | `status` 3xx and `redirectTo` | Follows it inside the fake web; a redirect past `fetching.maxRedirects` (3) gives `too_many_redirects` |
  | Any other `contentType` | `wrong_type` |
  | `sizeBytes` (a declared size, so a world needn't hold a megabyte) or `html` over `fetching.maxPageBytes` | `too_big` |
  | `fails`: `timeout`, `robots`, `unreachable` or `blocked_address` | That code |

  `fetchedAt` is always `FAKE_WEB_NOW` unless a test passes `{ now }`, so results are the same every run.
- **Reserved test domains only.** Every web address, email, `@domain` and bare domain anywhere in a world (pages, queries, replies, the description) must be under `.example`, `.invalid` or `example.com`. `parseWebWorld()` refuses anything else and says where it is, so a fake can never point at a real site or a real person. Every business and person in a world is made up.
- **No network.** `fake-web.ts` never fetches and imports no `openai`, DNS or network module; its test checks.
- **The queries in the worlds** are the exact queries `steps.ts` writes (TR-62). When a template changes, change the worlds' queries to match: a mismatch throws, which is the point.
- **What it can't prove:** how a real model searches and how real pages look. TR-69's real test covers that.
- **The 14 worlds,** one per scenario of TR-68, each with its right answer in its `description`:

  | World | Scenario |
  |---|---|
  | `t01-official-email` | Current official named email |
  | `t02-general-inbox` | General inbox only |
  | `t03-domain-only` | Domain-only search (no contact name) |
  | `t04-alternate-domain` | Alternate mail domain, colleague found |
  | `t05-alternate-manager` | Alternate manager found |
  | `t06-chain-branch` | Chain branch, corporate inbox |
  | `t07-historical-listings` | Historical or copied listings |
  | `t08-snippet-only` | AI answer or snippet only |
  | `t09-business-freemail` | Business free-mail address against a private entry |
  | `t10-unrelated-mailbox` | Unrelated board or project mailbox |
  | `t11-access-limited` | Protected contact, access limits |
  | `t12-limits-and-failures` | Limits and retrieval failures |
  | `t13-conflicting-role` | Conflicting role or moved branch |
  | `t14-reporting` | Reporting, no outreach |

## 14. Safety tests and Phase 2

- **`__tests__/phase2-safety/` is never loosened** (roadmap rule 10): never skip, move or weaken a Phase 2 test to make a Phase 3 change pass.
- **The Phase 2 static checks already cover the new folders.** `guardrail: no content logging`, `guardrail: no storage` and `guardrail: key stays on the server` read every app file in `src/features/translator/` and `src/app/api/translator/`. As of TR-56 none of them flags a server `fetch` or a DNS lookup, so `fetch-page.ts` needs no exception today. It must still never read `process.env`, which the key check would rightly flag.
- **If a Phase 2 static check ever flags Phase 3 code** (for example a future check against server-side `fetch`): add **one named, documented exception** for `discovery/fetch-page.ts` in that check, with a comment saying why, and a test proving no other file gets the exception. Never widen a pattern, and never exempt a folder.

## 15. Real test contacts

- **The file of 3 to 4 consented real contacts (approved by Paul) is never committed.** Only its SHA-256 hash goes in `import/allowlist.ts` (TR-69), so the file gate accepts it.
- **Their names and emails must never appear** in fixtures, tests, screenshots, PR text, issue comments or logs. Screenshots for PRs use the synthetic files.
- **Fixtures use synthetic data only,** with `.example` or `.invalid` domains (`jane@acme.example`, `https://acme.example`). Never a real company, person or domain.

## 16. Never do

The roadmap's section 7, as rules for the code:

1. Never use real Data Axle or Reference Solutions records. The only real data is the 3 to 4 consented test contacts approved by Paul, never committed; only the file's hash goes in `allowlist.ts`.
2. Never send anything but the six discovery fields (company, city, state, website, contact name, contact title) of a ticked business to `/api/translator/discover`. Never the record ID, phone, email, address or any other column, and nothing for businesses the user did not tick.
3. Never store anything: no Supabase, localStorage, sessionStorage, cookies, files or server memory between requests. Results live in React state and the Excel download. OpenAI calls use `store: false`.
4. Never log content. Only `console.error("translator_ai_discover_<code>")`.
5. Never guess an email: no pattern-built addresses (first.last@), no mailbox or SMTP checks. An email is accepted only when our code finds the exact string on its source page.
6. Never bypass a login, a paywall or a verification. Never read LinkedIn or anything behind a login. Respect `robots.txt`.
7. Never send anything to a business. The user copies and sends from their own email.
8. Never import `openai` or read `process.env` outside `ai/client.ts`. Never put the key in client code or a `NEXT_PUBLIC_` variable.
9. Never let discovery re-rank, filter or score the shortlist.
10. Never skip or weaken anything in `__tests__/phase2-safety/` (or, once it exists, `__tests__/phase3-safety/`).

Also out of scope (roadmap section 10): pattern-guessed emails, mailbox verification, High/Medium/Low confidence, paid lookup APIs or new paid services, a database or job queue, a daily usage counter, finding emails through the chat, undo, bounce feedback, bulk or CLI mode, a do-not-contact list, reading LinkedIn, sending emails. And the AI never writes the query, chooses the step, decides when to stop, accepts an email, or sets a label or a status.

## 17. Open decisions

Not decided yet. Don't build on any of these as if settled.

1. **Which on-page email forms count as "found on the page":** **settled in TR-61.** Plain text, `mailto:` links and Cloudflare-decoded addresses count; `name [at] domain` is a lead only; hidden text is rejected; pages built by JavaScript aren't seen. Since TR-57 found that the exact string alone isn't enough (most matches were another organisation's email, [PHASE3-WEB-SEARCH-CHECK.md](PHASE3-WEB-SEARCH-CHECK.md), question 8), an address on another organization's domain is rejected as unrelated ([Evidence check](#evidence-check)).
2. **The cost approval for web search** (business rule 8 of the approved plan; and "No new paid services", [WAY-OF-WORKING.md](../WAY-OF-WORKING.md#rules) rule 4). **Undecided.**
3. **Closing the OpenAI terms review** (what OpenAI keeps of what is sent, web searches included). **Undecided.** Must be closed before TR-69 ([AI-PRIVACY.md](AI-PRIVACY.md#open-items)).
4. **Whether `TRANSLATOR_AI=off` also turns discovery off:** **settled in TR-62.** Yes: `discoveryEnabled()` needs `aiEnabled()` and `TRANSLATOR_DISCOVERY` not `"off"` ([On/off switch](#10-onoff-switch)).
