# Phase 3 code guide

How to write the Translator's Phase 3 code (contact discovery). Every Phase 3 ticket follows this guide.

- **Status:** written in TR-56, before any Phase 3 code. Nothing in `discovery/` or `ui/discovery/` exists yet. Each ticket that builds a file brings its line in [Folder layout](#1-folder-layout) in line with the code.
- **The map:** the roadmap, issue #134 ("Phase 3 roadmap: contact discovery (start here)"). It holds the journey, the research loop, the stop rules, the exact words for labels and statuses, and the ticket order. Where this guide and the roadmap differ, the roadmap wins, except for the additions in [Additions to the roadmap](#additions-to-the-roadmap).
- **Rules:** the hard rules are in [../../CLAUDE.md](../../CLAUDE.md) and in the roadmap's section 7. What Phase 3 is and what it sends: [README.md](README.md#phase-3).
- **Shared patterns come from Phase 2.** One capability per file, pure logic, the thin route, the fake AI, the safety suite: [PHASE2-CODE-GUIDE.md](PHASE2-CODE-GUIDE.md). This guide says only what is new or different. When the two seem to disagree, ask before you build.

## 1. Folder layout

The tree from the roadmap's section 6, with what each file does and the ticket that builds it. Files marked "(existing)" are already there.

```
src/
  app/
    api/translator/discover/
      route.ts                # Thin route: builds the real dependencies, calls handleDiscoverRequest() (TR-65)
  features/translator/
    discovery/                # NEW. Pure logic, no React, one capability per file
      schema.ts               # The shapes, as zod schemas: the request, the evidence the AI returns,
                              # the result envelope, the labels and statuses as constants (TR-58)
      types.ts                # Types inferred from schema.ts, and the WebSearch and FetchPage
                              # dependency types. Never written out by hand (TR-58)
      fields.ts               # pickDiscoveryFields(): the 6 fields that may leave the browser,
                              # and discoveryFieldsSchema, strict (TR-58)
      limits.ts               # Every limit and price in one place: per run, per business, per step,
                              # timeouts, cost caps (TR-58)
      fetch-page.ts           # Server only: safe page fetching. The only file in discovery/ that does
                              # network I/O. First line: import "server-only" (TR-60)
      page-text.ts            # HTML to visible text, and the email addresses in that text (TR-60)
      evidence-check.ts       # Accept or reject an email against its fetched page, and set its
                              # evidence label (TR-61)
      steps.ts                # The 6 research steps, in order, and the exact query for each (TR-62)
      instructions.ts         # The research prompt, PROMPT_VERSION for discovery (TR-62)
      run-step.ts             # One research step: query, web search, evidence JSON, page check (TR-62)
      research.ts             # The loop and the stop rules (TR-63)
      cost.ts                 # The cost of one business, from the searches and tokens used (TR-63)
      next-best-option.ts     # The fallback when no email was accepted, with its own small budget (TR-64)
      result.ts               # The result envelope: target status, pathway status, routes, evidence,
                              # sources, cost (TR-64)
      handle-discover-request.ts  # The route's work: every check in order, then research, streamed (TR-65)
      discovery-session.ts    # The screen's rules: ticked businesses, the confirm box, progress,
                              # results by record ID (TR-66)
      post-discover.ts        # The one request to the route, read line by line and classified (TR-66)
      index.ts                # What the UI may import: types and pure helpers, never fetch-page.ts (TR-58 on)
    ai/
      client.ts               # (existing) Still the ONLY file that imports openai or reads process.env.
                              # TR-62 adds the web search call and the discovery on/off switch
    ui/discovery/             # NEW. React only: tick boxes, Find contacts button, confirm box,
                              # progress, result cards (TR-66)
    export/                   # (existing) TR-67 adds the contact columns and the contacts sheet
    __fixtures__/             # (existing) TR-59 adds the fake web: a fake web search and fake pages
    __tests__/
      phase2-safety/          # (existing) Never skipped or loosened (roadmap rule 10)
      phase3-safety/          # NEW. The Phase 3 safety evidence suite (TR-68)
```

- **Next to every new file, its test file:** `fields.ts` and `fields.test.ts`.
- **A ticket may split a file** that grows too big, as long as each file still holds one capability. Say so in the PR and update this tree.
- **The real test contacts file is never in the repo.** Only its SHA-256 hash goes in `import/allowlist.ts` (TR-69).

## 2. Layers and who may import whom

Same idea as [Phase 2's layers](PHASE2-CODE-GUIDE.md#2-layers-and-who-may-call-whom), with one new kind of file: `fetch-page.ts`, which talks to the network.

| Layer | Files | May import | Must NOT import |
|---|---|---|---|
| UI | `ui/discovery/*` | `discovery/index.ts` only for discovery code; Phase 1 types and helpers as the rest of `ui/` does | Any other `discovery/` file, `ai/client.ts`, `openai`, `process.env` |
| Admin page (Server Component) | `app/admin/(protected)/translator/page.tsx` | As today, plus the discovery on/off function from `ai/client.ts` (TR-62) | `openai`, `process.env` |
| Route | `app/api/translator/discover/route.ts` | `discovery/handle-discover-request.ts`, `discovery/fetch-page.ts`, `ai/client.ts`, `lib/auth.ts`, `lib/rate-limit.ts` | React, UI files, `openai`, `process.env` |
| Route handler | `discovery/handle-discover-request.ts` | `discovery/*` (except `fetch-page.ts`), `ai/guardrails.ts` | React, `next/*`, `openai`, `process.env`, `lib/auth.ts`, `fetch-page.ts` (all passed in) |
| Capabilities | `discovery/*.ts` (except `fetch-page.ts`) | Other `discovery/` files (except `fetch-page.ts`), `normalize/*`, pure helpers in `ai/` such as `ai/guardrails.ts`, zod | React, `next/*`, `openai`, `process.env`, `fetch`, `ai/client.ts` |
| Page fetcher | `discovery/fetch-page.ts` | `server-only`, `discovery/limits.ts`, `discovery/types.ts` | React, UI files, `openai`, `process.env` |
| OpenAI client | `ai/client.ts` | `server-only`, `openai`, `process.env` | Anything UI |

Rules:

- **`ui/discovery/*` imports discovery code only from `discovery/index.ts`,** never from a single `discovery/` file, the same way `ui/chat/` uses `ai/index.ts`. `index.ts` never exports `fetch-page.ts`.
- **`discovery/*` is pure,** except `fetch-page.ts`. Same input, same output: no network, no clock, no randomness, no `process.env`, no React. Anything that needs the outside world is passed in.
- **`fetch-page.ts` does network I/O, and starts with `import "server-only";`,** like `ai/client.ts`, so the build fails if UI code ever imports it. It reads no environment variables: its limits come from `limits.ts`.
- **Only `ai/client.ts` imports `openai` or reads `process.env`.** Phase 3 adds to it (the web search call, the discovery switch); it does not get a second client file. The existing static test `guardrail: key stays on the server` already checks this for every new file.
- **The route stays thin** (under about 100 lines): it builds the real dependencies and calls `handleDiscoverRequest()`. Logic grows in `discovery/`, never in the route.
- **Reuse, never copy.** `withTimeout()`, `cleanAiText()` and `looksLikeContactData()` from `ai/guardrails.ts`; `matchKey()` from `normalize/`; `setTextCell()` and `assertNoFormulas()` from `export/` (TR-27); `isCrossOrigin()`-style checks from the Phase 2 handler (move a shared helper to one place rather than copying it). If a Phase 2 helper is almost right, change it with its tests, don't fork it.
- **Ranking does not change** (roadmap rule 9). Nothing in `discovery/` imports from `ranking/` to change, filter or re-sort a result. Discovery results sit next to the shortlist, keyed by record ID in the browser.

## 3. The three privacy boundaries

Only three things may leave the browser. Each goes through one function, and each function picks its fields one by one. Never spread a record, and never add a field.

| Boundary | Function | Sends | Goes to | Built in |
|---|---|---|---|---|
| File summary | `buildFileSummary()` (`ai/summary.ts`) | The file's lists and counts: no row data ([details](README.md#the-file-summary)) | `/api/translator/ai`, interview | TR-40 |
| Intro fields | `pickIntroFields()` (`ai/intro.ts`) | Six fields of one chosen business: company, industry, city, state, contact name, contact title ([details](README.md#the-intro-draft)) | `/api/translator/ai`, intro | TR-48 |
| Discovery fields | `pickDiscoveryFields()` (`discovery/fields.ts`) | Six fields of each business the user ticks: **company, city, state, website, contact name, contact title** | `/api/translator/discover` | TR-58 |

- **Exactly six, and not the same six as the intro.** Discovery adds `website` (it is where the research starts) and drops `industry`. Never the record ID, phone, email, address, ZIP, employees, NAICS, other executives or any other column.
- **Nothing for businesses the user did not tick.** One request per ticked business, sent only after the user confirms in the box that shows exactly what will be sent (TR-66).
- **No record ID.** The browser keeps it and matches each result to its row itself (roadmap section 11). The server never sees it.
- **Defined once, strict on both sides.** `DiscoveryFields` is `z.infer<typeof discoveryFieldsSchema>`. The route checks every request with the same strict schema, so an extra key such as `phone` or `recordId` gets a `400`, as the Phase 2 schemas do.
- **The website needs its own check.** The five text fields can reuse `looksLikeContactData()`, but a website would always fail it (`http`, `www.`). TR-58 gives `website` its own rule (a plain public web address, or empty) and never lets an email or a phone number through in it.
- **Adding or changing a field changes what leaves the browser.** Don't, without the project lead. If it is ever agreed, update the README's [What is sent for contact discovery](README.md#what-is-sent-for-contact-discovery) table, the privacy note ([AI-PRIVACY.md](AI-PRIVACY.md#finding-contacts-draft-until-tr-69)) and the privacy tests in the same PR.

**What our server sends onward.** The route sends nothing from the row as it is. Our code writes each search query (TR-62) from the six fields, so the company name, the place and the person's name and title reach OpenAI's web search. Pages are fetched by `fetch-page.ts` by address only: a site sees a visit from our server, never anything from the file.

## 4. Dependency injection

The research code never reaches the outside world itself. It takes what it needs as parameters:

```ts
// The shape, not the final code: TR-58 defines the types, TR-62 and TR-63 the functions.
export async function researchBusiness(
  fields: DiscoveryFields,
  deps: {
    webSearch: WebSearch;   // real: from ai/client.ts (TR-62). Tests: the fake web (TR-59)
    fetchPage: FetchPage;   // real: fetch-page.ts (TR-60). Tests: the fake web's pages (TR-59)
    onProgress: (step: StepProgress) => void;  // the route streams it; tests record it
  },
): Promise<DiscoveryResult> { ... }
```

- **The route passes the real ones,** built once per request: `webSearch` from `ai/client.ts`, `fetchPage` from `fetch-page.ts`. Nothing else builds them.
- **Tests pass the fake web** (TR-59): a fake web search that answers by the exact query and a set of fake pages. Like `createScriptedAi()`, it throws on a query or address it has no answer for, so a test can't pass by accident.
- **`fetch-page.ts` takes `fetch` as a parameter too,** so its own tests run without the network.
- **No module mocks** for these. If a test needs `vi.mock` to change what research does, the dependency should be a parameter.
- **Time is a dependency too.** Limits are counted (searches, pages, steps), not timed inside the pure code. Timeouts wrap the calls with `withTimeout()` from `ai/guardrails.ts`, which tests can drive with fake timers.

## 5. Results

- **Every capability returns `{ ok: true, ... } | { ok: false, code }`.** Never throw to the UI. A blocked page, a timeout or a refused search is a result with a code, not an exception.
- **A blocked or unreachable page is not "not found".** `fetchPage()` returns a code such as an access limit, and the research records it and carries on (roadmap section 4).
- **Hitting a limit is not proof.** The result says "stopped at the limit", never "not found" (`unresolved at the limit`).
- **The words are defined once.** The evidence labels, target statuses and pathway statuses from the roadmap's section 5 are constants in `schema.ts` (TR-58), spelled exactly as the roadmap spells them. The result cards, the intro and the export use those constants; never retype them. No High/Medium/Low and no percentages.
- **Our code sets every label and status.** The AI's evidence JSON is checked by `schema.ts` and `evidence-check.ts`; nothing the AI writes becomes a label, a status or an accepted email on its own say.
- **The result envelope** (`result.ts`, TR-64) is the one shape the route sends back for a business. The browser adds the record ID it kept.

## 6. User-facing text

- **One `..._TEXT` object at the top of each file** that shows words to a user, the same as `INTERVIEW_TEXT` and `CHAT_TEXT` in Phase 2 ([section 3](PHASE2-CODE-GUIDE.md#3-shape-of-a-capability-file-follow-this-pattern)): for example `DISCOVERY_TEXT` in `discovery-session.ts`, `RESULT_TEXT` in `result.ts`, `DISCOVER_ROUTE_TEXT` in `handle-discover-request.ts`. There is no shared text file.
- **Plain language** that says what happened and what to do next: "We couldn't open this company's website (it blocked our visit). We kept looking elsewhere."
- **Labels and statuses are not free text.** They come from the constants in `schema.ts` (section 5).
- **No em-dashes** in user text, prompts or tests' expected text, as in Phase 2.

## 7. The route

Same pattern as [Phase 2's route](PHASE2-CODE-GUIDE.md#4-the-route-pattern): thin `route.ts`, all the work in `handleDiscoverRequest(request, deps)`, dependencies passed in.

- **Checks in order:** admin (`getAdmin()`, `401` JSON, never `requireAdmin()`'s redirect), same origin (`403`), discovery switched on (`503`), JSON only and a body size limit, the strict request schema (`400`), the rate limit (`429`). Then research.
- **Its own switch.** `TRANSLATOR_DISCOVERY=off` turns contact discovery off without turning off the chat (roadmap section 11). The function that reads it lives in `ai/client.ts` (TR-62), like `aiEnabled()`. With no OpenAI key, discovery is off too.
- **One request per business, streamed.** The route answers with progress lines ("step n of 6") while it works, then one result line, so a long request stays open and the user sees it move. The line format is set in TR-58 and TR-65; the browser reads it in `post-discover.ts`.
- **Nothing kept on the server.** No database, no files, no cache, no in-memory store of results between requests. OpenAI calls use `store: false`.
- **Add `/api/translator/discover` to the `proxy.ts` matcher** (TR-65), as TR-39 did for `/api/translator/ai`, so the admin session stays fresh.
- **Limits are named constants in `limits.ts`:** businesses per run (at most 10), steps, searches and pages per business, the Next Best Option's budget, the cost caps per business and per run, timeouts, and `maxDuration`. The values are set in TR-58, informed by TR-57's web search check.

## 8. Logging

- **Only `console.error("translator_ai_discover_<code>")`,** with a fixed code, from the handler. Nothing else is ever logged: no names, emails, rows, page text, queries, search results, AI replies or error messages (roadmap rule 4).
- **One string literal per code, in a `switch`,** exactly like the Phase 2 log helpers. A template string such as `` `translator_ai_discover_${code}` `` would stop the static test from proving nothing else is logged.
- **Codes use only lowercase letters and `_`.** Then each line matches the existing pattern `/^translator_ai_[a-z_]+$/` in `__tests__/phase2-safety/guardrails.test.ts`, and that test needs no change. If a line fails it, fix the code, never the test.
- **`console.log` is an ESLint error** in `src/features/translator/` and `src/app/api/translator/` already (`no-console`, only `error` allowed). The new folders are inside both, so nothing to add.

## 9. Tests

Every test runs with `npm run test`, offline, with no key. No committed test calls OpenAI or fetches a real page.

- **The fake web** (TR-59, `__fixtures__/`): a fake `webSearch` that answers by the exact query our code writes, and fake pages for `fetchPage`, including blocked pages, pages without the email, conflicting pages and a general inbox. Strict: an unscripted query or address throws. Use it for every research test; never create a second fake.
- **The scenario tests T01 to T14** (TR-68): whole runs on the fake web, from the six fields to the result envelope, each checking the statuses, labels, routes, sources and cost.
- **The Phase 3 safety evidence suite,** `__tests__/phase3-safety/` (TR-68): one file per kind of promise, every test name starting with its promise, a row for each in the README's Phase 3 promise table. Run it with `npm run test -- phase3-safety`.
- **When to add a promise test** to `phase3-safety/` (and a row in the README):
  - something new is sent to `/api/translator/discover`, to OpenAI or to a web page: a privacy test;
  - a new way for research to fail or stop: a failure test;
  - a new place where page text or search results reach the AI, or a new field in the evidence JSON: an injection test;
  - a new rule that accepts an email or sets a label or status: an evidence test;
  - a new limit or cap: a guardrail test.
- **The existing static tests already cover the new folders:** `guardrail: no content logging`, `guardrail: no storage` and `guardrail: key stays on the server` read every file in `src/features/translator/` and `src/app/api/translator/`. Don't add exceptions for Phase 3 files.
- **`__tests__/phase2-safety/` stays as it is** (roadmap rule 10). Never skip, move or loosen a Phase 2 test to make a Phase 3 change pass.
- **No test imports the OpenAI SDK.** `vitest.setup.ts` makes that fail, as in Phase 2.

## 10. Never do

The roadmap's section 7 and 10, as rules for the code:

- Never use real Data Axle or Reference Solutions records. The only real data is the 3 to 4 consented test contacts approved by Paul, never committed; only the file's hash goes in `allowlist.ts`.
- Never send anything but the six discovery fields of a ticked business to `/api/translator/discover`. Never the record ID, phone, email, address or any other column, and nothing for businesses the user did not tick.
- Never store anything: no Supabase, localStorage, sessionStorage, cookies, files or server memory between requests. Results live in React state and the Excel download. OpenAI calls use `store: false`.
- Never log content. Only `console.error("translator_ai_discover_<code>")`.
- Never guess an email: no pattern-built addresses (first.last@), no mailbox or SMTP checks. An email is accepted only when our code finds the exact string on its source page.
- Never bypass a login, a paywall or a verification. Never read LinkedIn or anything behind a login. Respect `robots.txt`.
- Never send anything to a business. The user copies and sends from their own email.
- Never import `openai` or read `process.env` outside `ai/client.ts`. Never put the key in client code or a `NEXT_PUBLIC_` variable.
- Never let discovery re-rank, filter or score the shortlist.
- Never let the AI write the query, choose the step, decide when to stop, accept an email, or set a label or a status. It only returns evidence JSON.
- Never skip or weaken anything in `__tests__/phase2-safety/` or `__tests__/phase3-safety/`.
- Never build what the roadmap's section 10 rules out: High/Medium/Low confidence, paid lookup APIs, a database or job queue, a daily usage counter, finding emails through the chat, bulk or CLI mode, sending emails.

## Additions to the roadmap

Points this guide adds that the roadmap doesn't spell out. Each is for Jeel to confirm in TR-56's review.

| # | The roadmap says | This guide adds | Why |
|---|---|---|---|
| 1 | The route is `/api/translator/discover` | Add it to the `proxy.ts` matcher (section 7) | Without it, a call with an expired access token fails, as TR-39 found for the AI route |
| 2 | `ui/discovery/*` imports only `discovery/index.ts` | Only for discovery code; Phase 1 types and helpers as the rest of `ui/` uses them (section 2) | The result cards sit on the ranked list and need its row types |
| 3 | The six fields include the website | The website gets its own check, not `looksLikeContactData()` (section 3) | That check refuses anything with `http` or `www.`, so it would refuse every website |
| 4 | `fetch-page.ts` fetches web pages safely | It also takes `fetch` as a parameter (section 4); TR-60 decides the safety rules (only public `http`/`https` addresses, no private or local network addresses, a capped number of redirects each checked again, size and time limits) | Our server fetching any address it is given is a well-known way to reach internal services; tests must not touch the network |
