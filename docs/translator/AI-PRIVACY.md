# AI privacy note: Data Axle Translator

Status: draft for review. Reviewed by: ______ Date: ______

## What the tool does with your file

Your file is read, ranked and exported in your web browser, by ordinary code with no AI. The file never leaves your computer.

## When you chat with the AI

We send a short summary: the number of businesses, the cities, states, industries and job titles with a count for each, the range of company sizes and how many have one, the file's layout, and whether a list was cut short. **No business names, people's names, phone numbers, emails, websites, addresses, ZIP codes or record IDs from your file are sent.** Values that look like emails, phone numbers or websites are left out.

We also send what you type, as typed, the AI's replies and your criteria once there are some (only values that are in the summary): don't type personal details you don't want sent.

## When you draft an intro

For the one business you choose: its company name, industry, city, state, contact name and contact title, whether you want customers or partners, or employers, and your note if you write one. Nothing else from any row. Emails, phone numbers and websites in the draft become "[contact details]". You copy it; the tool never sends emails.

**Using a contact the search found.** On a contact search result you can click "Use for intro draft" on a named person the search found. Then the contact name and title sent are that person's name and role, instead of the ones in your file. No new details are sent: still the same six, and never the person's email or any other way to reach them. The panel says who the draft is addressed to and where they were found.

## Finding contacts

**Draft until TR-69.** This part describes contact discovery, which is being built. It stays a draft until the real test on staging (TR-69) checks every sentence.

**When.** Only after you tick the businesses you want (at most 10 at a time) and confirm in a box that asks "Find contacts for 3 businesses?". The box doesn't list what is sent; that is described here, below. Nothing is sent for the businesses you don't tick.

**What is sent.** For each business you tick: its company name, city, state, website, contact name and contact title. Nothing else from the row: no record IDs, phone numbers, emails or addresses.

**The web search.** JCA's server asks OpenAI's web search to look for the business and its contact. OpenAI receives all six details of the business, and **the searches include the company name and the person's name** (and the city, state and website), so OpenAI and the search services it uses see them.

**Public pages only.** JCA's server opens public web pages to check that an email address really appears there. It never logs in, never gets past a paywall or a "prove you're human" check, never reads LinkedIn, and skips pages a website asks robots not to read. The website sees a visit from JCA's server, not from you.

**No guessed emails.** An email is shown as found only when it appears, exactly, on the page it came from. The tool never builds addresses like first.last@ and never tests mailboxes.

**Nothing stored.** The results stay on your screen and in your Excel download (a Contacts sheet with every route and lead found, and three contact columns on the Shortlist sheet). JCA keeps no record of the businesses, searches, pages or results, and each request asks OpenAI not to store it. Start over or closing the page clears everything.

**Nothing sent to the business.** The tool never emails or contacts anyone. You copy the contact and send from your own email.

**Real people's names.** With the demo files, every name is made up. Once real data is used, the contact name is a real person's name, and it goes into the web searches. That is why the only real people used so far are 3 to 4 test contacts who agreed to it, approved by Paul. Their file is never added to JCA's code.

## Where it goes

Through JCA's own server to the AI provider, OpenAI. Only signed-in JCA admins can use it; JCA's key for OpenAI never reaches your browser.

## What JCA keeps

Nothing: no database, nothing saved in your browser, no record of what was sent; errors are recorded as a short code, never content. Start over or closing the page clears everything. Your Excel download holds your intro drafts, the contacts found if you searched for any, and, if you used the AI's criteria, your first request (up to 300 characters).

## The AI provider

OpenAI handles what it receives under its own terms; each request asks it not to store the response. **Open item:** before real (non-synthetic) records are used, review OpenAI's terms on how it uses and keeps what is sent, and record the decision here.

## Today's limits

Only JCA's two synthetic demo files can be loaded; real exports wait until the open items are closed.

A test of finding contacts with 3 to 4 real people who agreed to it is planned on JCA's test site (TR-69), approved by Paul. It is a one-off test, not real exports.

## Open items

- OpenAI: data use and retention terms (above), including what its web search keeps about the searches; approval as a paid service (**Unverified**). Must be closed before the real-contact test (TR-69).
- Finding contacts: approval of the web search cost (**Unverified**).
- Sending contact names, acceptable only while the data is synthetic.
- What JCA's hosting service records about each request (**Unverified**).
- Other languages, such as Spanish (written and tested in English only).
## For developers

The tests behind each promise: [Promise to test](README.md#promise-to-test) in the Translator developer guide.
