# Translator manual QA checklist

The hands-on check of the Data Axle Translator on staging (TR-32, [issue #32](https://github.com/JuntoHome/Junto-Community/issues/32)). A person works through it on desktop Chrome, desktop Safari and a phone, then posts the results on the issue and opens any bugs as new issues.

Use it again before each release of the Translator. The automated tests (`npm run test`) cover the logic; this list covers what only a person can see: the real site, real browsers, the downloaded files and how the screens behave.

**Fictional data only.** Use the two demo workbooks in `docs/translator/` (`JCA_Synthetic_Contacts.xlsx`, the "JCA sample", 500 fictional records, and `JCA_Synthetic_RS_Layout.xlsx`, the "Reference Solutions sample", 100 fictional rows) or the files named below. "Load the sample" means choosing that file on the Upload step with **Choose a workbook** or dropping it on the drop zone (the sample cards were removed on 2026-12-22). Never upload a real Data Axle or Reference Solutions file, even to see it refused. The one exception is section 16: the test file of the contacts who agreed to be researched (TR-69), used only there and under its rules.

## Before you start

1. **Access.** You need a Vercel team login (staging is behind Vercel Authentication) and a JCA admin account. The staging address and the login steps are in [DEMO-SCRIPT.md](DEMO-SCRIPT.md#before-the-call).
2. **Which code you are testing.** Note the latest commit on `translator` (`git log -1 origin/translator`, or the commit list on GitHub). Write it in your results.
3. **Files for the edge cases.** Save both demo workbooks from `docs/translator/` to your computer, unchanged. Then copy `docs/translator/JCA_Synthetic_Contacts.xlsx` and make:
   - `Sample_resaved.xlsx`: open the copy in Excel, change nothing, save, close.
   - `Sample_edited.xlsx`: open another copy, change one cell (for example a company name), save, close.
   - `Not_a_workbook.txt`: any small text file.
   - `Big.xlsx`: any `.xlsx` larger than 2 MB with fictional or no data (for example the sample with a large picture pasted in).
4. **Devices.** Desktop Chrome, desktop Safari (a Mac) and one phone (Safari on iPhone or Chrome on Android). Write down the browser versions and the phone model.

## How to record results

Work through each section in the browsers its **Where** line names ("All" means Chrome, Safari and the phone). Record the results in the comment template in [Posting the results](#posting-the-results): each section **Pass**, **Fail** or **Skip** per browser, and under Notes the number of any check that failed (for example "3.5") with its bug's issue number. For every Fail, open a bug (see [Reporting bugs](#reporting-bugs)).

## 1. Access and page

Where: Chrome.

| # | Do | Expected |
|---|---|---|
| 1.1 | In a private window, not logged in, open `/admin/translator` on staging (after the Vercel login) | You are sent to the admin login, not shown the Translator |
| 1.2 | Log in as an admin | The admin sidebar has "Data Axle Translator"; clicking it opens the Translator |
| 1.3 | Look at the page | A 5-step row: Upload, Preview, Criteria, Results, Export, and the drop zone with Choose a workbook. No "Synthetic demonstration" banner, no "AI search assistant" badge and no sample cards (removed on 2026-12-22). No red "Test mode" note unless `TRANSLATOR_FILE_GATE=off` is set |
| 1.4 | Open the public home page and its menu | No link to the Translator |
| 1.5 | Open `/sitemap.xml` | No `/admin/translator` entry |

## 2. Upload and file checks

Where: Chrome. Each refused file stays on the Upload step and shows the message.

| # | Do | Expected |
|---|---|---|
| 2.1 | Choose `Not_a_workbook.txt` | "Only .xlsx files are supported. If your file is .xls or .csv, open it in Excel and save it as .xlsx." |
| 2.2 | Rename `Not_a_workbook.txt` to `Fake.xlsx` and choose it | "This file isn't a valid .xlsx workbook. Open it in Excel and save it as .xlsx again." |
| 2.3 | Choose `Big.xlsx` | "This file is larger than 2 MB. Please upload a smaller .xlsx file." |
| 2.4 | Choose `Sample_edited.xlsx` (altered file) | "Only the JCA demo workbooks can be used in this prototype. Choose one of them, or ask the JCA team for an approved file." |
| 2.5 | Choose `Sample_resaved.xlsx` (no edits, saved again) | Same message as 2.4: the file gate accepts only the exact approved file |
| 2.6 | Drag `JCA_Synthetic_Contacts.xlsx` (the original) onto the drop zone | Accepted; moves to Preview |

## 3. Business owner walkthrough

Where: All.

| # | Do | Expected |
|---|---|---|
| 3.1 | Upload: choose `JCA_Synthetic_Contacts.xlsx` | Preview: Layout Synthetic, sheet Contacts. Rows read 500, Duplicates grouped 1, Unique records 499, Rows left out 0, Rows with warnings 0. "SYN-0001 also appears as SYN-0500 (row 501)". The top card says "No problems found." and there is no Issues section. One Continue to criteria, in the top card (none at the bottom) |
| 3.2 | Continue to criteria. Click Continue without choosing a goal | "Choose what you're trying to do." shown inline and in a summary at the top |
| 3.3 | Goal "Find prospective customers or partners"; City Phoenix; State AZ. Preferences: Industry Prefer Fabrication, Title Prefer Owner, Company size Prefer 10 to 99. List size 40. Continue | Results step opens with "Your criteria": Must be in Phoenix, AZ. Prefer Fabrication, Owner, 10 to 99 employees. Show 40. |
| 3.4 | Confirm and rank | No figures row, no "Top of your shortlist" cards, and no "How we got here" or "Pin a record" button. Continue to export is beside the shortlist heading only, which says "Your shortlist (40)". (The counts are checked on the export's Criteria sheet.) |
| 3.5 | Set Rows per page to 50 and read the table | SYN-0001 first at 100; then SYN-0101, SYN-0201, SYN-0301, SYN-0401 at 86. Row 40 is SYN-0441 at 36. SYN-0500 is not listed |
| 3.6 | Look at SYN-0001's Actions; hover each button, then Tab to each | Two square icon buttons in one row (Omit and, with the AI on, Draft intro), each with a tooltip naming it on hover and on keyboard focus. No Details button. Rank and Score are right-aligned |
| 3.7 | Read SYN-0001's Why | Its own values, for example "Location: Phoenix, AZ (required)", "Industry: Fabrication (preferred)" |
| 3.8 | Set Rows per page back to 10 | Under the table: "Showing 1 to 10 of 40", Rows per page 10, Previous (disabled), pages 1 to 4 with 1 marked, Next |
| 3.9 | Click Next, then 4 | "Showing 11 to 20 of 40" with rank 11 first; then "Showing 31 to 40 of 40" with Next disabled. If the shortlist heading was scrolled off the top, the page scrolls back to it |
| 3.10 | On page 2, choose Rows per page 25 | Back to page 1: "Showing 1 to 25 of 40", pages 1 and 2 |
| 3.11 | On page 2, change a criterion (Edit criteria, Save) | The table goes back to page 1 |
| 3.12 | Set List size to 10 or fewer and rank | "Showing 1 to 10 of 10" (or fewer); no page buttons |
| 3.13 | With List size 40, type `0201` in the search box, then clear it | 1 of 40 businesses match: SYN-0201, still at its own rank. Cleared: all 40 again |
| 3.14 | Filters: type part of a company, choose a score, then Clear all filters | "N of 40 businesses match" follows each change; Clear all filters brings back 40 |
| 3.15 | Search for a word that is nowhere in the file | "No businesses match your filters" with Clear all filters |
| 3.16 | Click the Company heading twice, then go to page 2 | A to Z, then Z to A, with an arrow in the heading; page 2 keeps the order. Each row keeps its own rank |
| 3.17 | Columns: tick Industry, move Score left, untick Why; drag the line beside Contact; then Reset table | Each change shows at once. Reset table puts the first columns, sorting and 10 rows back |
| 3.18 | Select 3 rows, then Copy emails | "3 selected"; "Copied 3 emails."; the clipboard has the 3 addresses |
| 3.19 | With 3 selected, set a filter that hides one, then Export in the bar | The bar says 1 more is selected but hidden. The file ends in `_selected.xlsx`, has 2 businesses with their own ranks, and its Criteria sheet has "In this file" |
| 3.20 | Set a filter, then Export above the table, Filtered businesses | The file ends in `_filtered.xlsx`; its Criteria sheet names the filter |
| 3.21 | Select 2 rows, Remove, Cancel; then Remove again and confirm | Cancel changes nothing. Confirmed: both are under "Omitted by you (2)" with Restore, and the next best two come in |
| 3.22 | Open Details on a row, then go to Export and back to Results | Details shows the file's contacts and facts, each once. Search, filters, sorting and columns are as you left them |

## 4. Role change

Where: All.

| # | Do | Expected |
|---|---|---|
| 4.1 | Click Edit criteria, then in "Your criteria" click "Change title preference", untick Owner, tick Operations Manager, Save | "Updated. Results refreshed." The criteria line reads "Prefer Fabrication, Operations Manager, 10 to 99 employees." |
| 4.2 | Read the table (Rows per page 50) | SYN-0006 first at 100. SYN-0011 is 8th with "Title unknown". Row 40 is SYN-0476 at 50 |
| 4.3 | Click Cancel in an open editor instead of Save | Nothing changes |

## 5. Omit

Where: Chrome and the phone. Start from the business owner results (section 3), with Rows per page 50 so all 40 rows show.

| # | Do | Expected |
|---|---|---|
| 5.1 | Click Omit on SYN-0001 | SYN-0001 leaves the list, SYN-0461 comes in, still 40 rows. "Omitted by you (1)" lists SYN-0001 |
| 5.2 | Click Restore on SYN-0001 | SYN-0001 is back first |

## 6. Business owner export

Where: Chrome and Safari.

| # | Do | Expected |
|---|---|---|
| 6.1 | Run section 3 again (or Restore everything), click "Continue to export" | "40 records will be exported." No synthetic note next to Download |
| 6.2 | Click "Download Excel" | A file named `JCA_Shortlist_YYYY-MM-DD.xlsx` (today's date) downloads |
| 6.3 | Open it in Excel | Opens with no repair message. Sheets Shortlist and Criteria. Shortlist header on row 1, bold and frozen, with a filter, and no synthetic note; 40 data rows from row 2, SYN-0001 first at 100. File properties: Title "JCA Data Axle Translator shortlist", no Subject |
| 6.4 | Open it in Google Sheets (upload to your Drive; it's fictional data; delete it afterwards) | Same sheets and rows as 6.3 |
| 6.5 | In the Criteria sheet | How the list was made (no synthetic note): Created, Source file, the criteria lines (Prefer Fabrication, Owner, 10 to 99 employees.), Scoring version 1.0, the counts, Overrides None, and the brief as JSON |
| 6.6 | Click a Record ID and a phone-like cell | Shown as text, not turned into numbers or dates; no cell holds a formula |

## 7. Job seeker walkthrough and export

Where: All for 7.1 to 7.3; Chrome and Safari for 7.4.

| # | Do | Expected |
|---|---|---|
| 7.1 | Start over (Clear everything), load the sample, Continue to criteria | Upload step shows "Everything was cleared." first; the criteria form is empty |
| 7.2 | Goal "Find potential employers"; City Tempe; State AZ. Prefer Logistics, Operations Manager, 10 to 99. List size 30. Continue, Confirm and rank | 100 match, 30 in your shortlist and export |
| 7.3 | Read the table (Rows per page 50) | SYN-0002 first at 100. Row 30 is SYN-0347 at 50 |
| 7.4 | Export and open the file in Excel and Google Sheets | 30 data rows, SYN-0002 first; Criteria sheet shows Prefer Logistics, Operations Manager, 10 to 99 employees. |

## 8. Unknown city and empty results

Where: Chrome.

| # | Do | Expected |
|---|---|---|
| 8.1 | On Criteria, type `Flagstaff` in the City filter | 'No values match "Flagstaff".' The pickers only offer cities in the file, so an unknown city can't be chosen |
| 8.2 | City Phoenix, and under Leave out tick all five industries. Continue, Confirm and rank | "No matches for these criteria" and "Your Leave out rule for Industry removed 100 records." with an Edit button; no Continue to export |
| 8.3 | Click that Edit button | The Leave out industries editor opens |
| 8.4 | New criteria: City Phoenix; must-haves Industry Fabrication and Title Owner (no preferences). Rank, then Omit every row (5) | "You omitted every match. Restore some below." |
| 8.5 | Set List size to 0 and Continue | "List size: Choose a whole number from 1 to 100." |

## 9. Reference Solutions layout

Where: Chrome.

| # | Do | Expected |
|---|---|---|
| 9.1 | Upload: choose `JCA_Synthetic_RS_Layout.xlsx` | Layout Reference Solutions, sheet "Synthetic Detail Export". Rows read 100, Duplicates grouped 1 (900000100 under 900000001), Unique records 99, Rows with warnings 10 |
| 9.2 | Read the Issues section (shown because there are issues) | 10 lines "IUSA Number is blank, so this row was given the ID ROW-...", rows 8, 17, 26, 35, 44, 53, 62, 71, 80, 89 |
| 9.3 | Run the business owner criteria from 3.3 | 25 match, 25 in the shortlist, 900000001 first at 100. Page controls show ("Showing 1 to 10 of 25") |
| 9.4 | Export and open in Excel | Contact shows phone and website (this layout has no email); other executives are listed; Email is empty |

## 10. Session, privacy and refresh

Where: Chrome, with developer tools open.

| # | Do | Expected |
|---|---|---|
| 10.1 | Network tab open, load the sample and run section 3 | After the sample file itself, no request sends workbook data (no uploads, no POST with rows) |
| 10.2 | Console tab during sections 2 to 9 | No errors. Any Translator message is only `[translator] <code>`, never a company, name or email |
| 10.3 | Application tab: Local Storage, Session Storage, Cookies | No Translator data (only the admin login cookies) |
| 10.4 | With results on screen, refresh the page | Back to an empty Upload step; nothing is remembered |
| 10.5 | With results on screen, click Start over | It asks first ("This clears your file, criteria and shortlist. ..."); Cancel keeps everything, Clear everything empties it |
| 10.6 | Load the sample, then choose `JCA_Synthetic_RS_Layout.xlsx` without Start over | The new file starts a fresh session: no pins or omits carry over |

## 11. Phone and accessibility

Where: the phone for 11.1 to 11.3; Chrome for 11.4 and 11.5.

| # | Do | Expected |
|---|---|---|
| 11.1 | Run section 3 on the phone | Results show as cards, not a table, 10 per page; the page doesn't scroll sideways. Under the cards: "Showing 1 to 10 of 40", Rows per page, and Previous and Next as arrows with "Page 1 of 4" between them (no page numbers) |
| 11.2 | Omit from a card; Next and Previous | They work as in sections 3 and 5. The card buttons show their words (Omit, Draft intro) beside the icon and are easy to tap |
| 11.3 | Download the export on the phone | The file downloads (opening it is optional) |
| 11.4 | Keyboard only (Tab, Shift+Tab, Space, Enter): load the sample, fill the form, rank, omit a row, export | Everything can be reached and used; the focus outline is visible |
| 11.5 | Zoom the browser to 200% on Results | Text stays readable; the table scrolls inside its own box; the page controls wrap instead of overflowing |

## 12. Phase 2: when the AI fails (demo)

Runs on staging or a branch preview, never on the live site, where `?aiFail=1` does nothing. Background: [README.md](README.md#when-the-ai-fails).

| # | Do | Expected |
|---|---|---|
| 12.1 | Open `/admin/translator?aiFail=1` | A red banner: "Test mode: AI failures are simulated. Remove ?aiFail=1 from the address to turn it off." |
| 12.2 | Load the sample, Continue to criteria (the chat opens), send "owners in Phoenix" | After about 1.5 seconds: "The AI didn't respond. Your criteria so far are kept. You can try again or use the form." with Try again and Use the form. Your message is back in the box. In DevTools, Network: no request to `/api/translator/ai` |
| 12.3 | Press Try again | After about 1.5 seconds the form opens on its own with "The AI isn't responding, so we switched to the form. Your criteria so far are filled in." above it |
| 12.4 | Press Chat with AI instead | The same chat, with your earlier messages |
| 12.5 | Without `?aiFail=1`: chat until the criteria panel says it can be confirmed (Confirm and rank is enabled), then Confirm and rank. Add `?aiFail=1` and reload, run the business owner walkthrough through the chat again, then on Results open Ask for a change and send "favor operations managers" twice | You stay on Results, the shortlist doesn't change, and the message shows with Use the form |
| 12.6 | Press Use the form | The Criteria form, filled in with the business owner criteria, with "Your current results haven't changed." above it |
| 12.7 | Open `/admin/translator` without the parameter | No banner; the chat works normally |
| 12.8 | On the live site, open `/admin/translator?aiFail=1` | No banner; nothing is simulated |
| 12.9 | Log out in another tab, then send a chat message | "Your login has expired. Log in again to keep using the AI." Log in again opens the login page in a new tab. Log in there, come back, press Try again: it works, and nothing on the page was lost |

## 13. Phase 2: export with AI criteria and intro drafts

Runs on staging or a branch preview with the AI on (`OPENAI_API_KEY` set). Background: [README.md](README.md#sheet-criteria) and [Sheet `Intro drafts`](README.md#sheet-intro-drafts).

| # | Do | Expected |
|---|---|---|
| 13.1 | Run section 3 with the form, Continue to export | No line about intro drafts under Download Excel |
| 13.2 | Download and open the file | Two sheets, Shortlist and Criteria. In Criteria, after the criteria lines: `Criteria set by` `Form`; no `What you asked for`, no `AI rules version` |
| 13.3 | Start over, load the sample, Continue to criteria, send "owners in Phoenix", chat until the criteria panel says it can be confirmed (Confirm and rank is enabled), Confirm and rank | The shortlist shows |
| 13.4 | Draft intro on two rows (for example ranks 1 and 2); change a few words in one draft; close the dialog | Both drafts are kept when you reopen them |
| 13.5 | Continue to export | Under Download Excel: "Your intro drafts are included on a separate sheet." |
| 13.6 | Download and open the file in Excel | No repair message. Three sheets: Shortlist, Criteria, Intro drafts. Criteria: `Criteria set by` `AI chat`, `What you asked for` `owners in Phoenix`, `AI rules version` `1.0` |
| 13.7 | In Intro drafts | Header on row 1, bold, frozen and with a filter (no synthetic note). Columns Rank, Record ID, Company, Draft. Rows in rank order; the edited draft shows your edited text; long drafts wrap |
| 13.8 | Open the same file in Google Sheets (upload to your Drive; it's fictional data; delete it afterwards) | Same three sheets; the frozen header and filter work on Intro drafts |
| 13.9 | Back on Results, click Edit criteria, change a criterion with Change in "Your criteria" and Save, then export again | `Criteria set by` `AI chat, then edited`; `What you asked for` is still `owners in Phoenix` |
| 13.10 | On Results, open Ask for a change and ask for a change that takes a drafted row out of the list (for example "only 1 row"), Confirm and rank, export again | `Criteria set by` `AI chat`, `What you asked for` still `owners in Phoenix`. The draft for the row that left is still on Intro drafts, with Rank `Not in shortlist`, after the ranked ones |
| 13.11 | Start over and export again (form) | The drafts are gone: two sheets only |

## 14. Phase 3: Find contacts screen

Runs on staging, a branch preview or your own machine with discovery on (`OPENAI_API_KEY` set; `TRANSLATOR_AI` and `TRANSLATOR_DISCOVERY` not `off`). Each business searched costs up to $0.30: tick only what a check needs. Use the Reference Solutions sample, `JCA_Synthetic_RS_Layout.xlsx` (its websites are on `.example`, so nothing real is found; that's expected). Background: [README.md](README.md#find-contacts).

| # | Do | Expected |
|---|---|---|
| 14.1 | Choose `JCA_Synthetic_RS_Layout.xlsx`, Continue, choose a goal, Continue, Confirm and rank | A tick box column first and a Status column ("Not searched yet"). Above the table a bar: "Select businesses to find their contacts, copy emails, export or remove them.", with Find contacts dimmed |
| 14.2 | With a screen reader, or in DevTools' Accessibility pane, check row 1's tick box | Its name is "Select Synthetic Co 001" |
| 14.3 | Select 12 rows | Find contacts (12) is dimmed: "One run can search up to 10 businesses. Deselect 2 to continue." Deselect 2: it can be pressed |
| 14.4 | Clear; select 3 rows; Find contacts (3) | A dialog with only "Find contacts for 3 businesses?", Cancel and Find contacts. Focus is in the dialog |
| 14.5 | Press Esc | The dialog closes; focus is on Find contacts (3); the rows stay selected |
| 14.6 | Find contacts (3), then Find contacts in the dialog. In DevTools, Network, open the requests to `/api/translator/discover` | Exactly 3 requests, each body only `{"business":{...}}` with the six fields; no record ID, phone, email or address. Each row's status moves: "Pending", "Searching" with the step, then "Completed", "Partially completed" or "Failed". The bar shows "n of 3 done" with a progress bar and Stop |
| 14.7 | When all three finish | Each row shows "Contact found", "Next best option", "Leads only", a named gap ("Web search didn't answer", "Company website couldn't be read", "Stopped at the time limit"), "Not searched" or "Not found", with how many sources were read. Details has the result. "Not found" appears only after a full search, never for a business stopped at a limit or blocked. The bar shows no "Contacts found here are lost" line (removed on 2026-12-23) and no run cost (removed on 2026-12-22) |
| 14.8 | Open each result | The card for its kind: Contact found (person, email, source address, what to do), Next best option ("Your contact, ...: not found", then the route and what it is for), Not found (the reason). In this order: a found contact, Leads (each "Lead, not verified"), Next best option, Other ways in (closed when there are more than 4: click it to open). No Why box, scope, read date or cost. The source address is a link that opens in a new tab; the website from the file is plain text. A route is marked Verified, or "Lead, not verified". Copy email puts the address on the clipboard |
| 14.9 | Reload the page | The browser asks before leaving. Cancel: everything is still there |
| 14.10 | Select 4 rows, Find contacts, confirm, and press Stop within a few seconds | Every row still running or queued shows "Couldn't search" with "You stopped the run before this business finished." (or "...was searched."); nothing else arrives later |
| 14.11 | Start over, Clear everything | Back on Upload; no warning on reload afterwards |
| 14.12 | Keyboard only: select rows with Space, open Find contacts, confirm with Enter, open Details, Copy email, a filter, the Columns menu (Esc closes it) | Everything can be reached and used; the focus outline is visible |
| 14.13 | With a screen reader on, run one business | It says "Synthetic Co 001: contact found" (or the result) when the business finishes |
| 14.14 | At 375 px wide (phone or DevTools) | Each card has a tick box at the top, the status under the contact and Details; "Select every business on this page" is above the cards; the page doesn't scroll sideways |
| 14.15 | At 1280 px wide, run the fit check from README's [Results table](README.md#results-table) with Details open | `true`: the table fits its box |
| 14.16 | After a run, use each quick filter above the table, then Clear all filters | Each shows only its businesses, and its number matches. "Search incomplete" shows the Partially completed and Failed ones |
| 14.18 | After a run with a "Couldn't search" row, or one with a named gap ("Web search didn't answer"), press Try again (or Search again) on it | "Find contacts for 1 business?", whatever else is selected. If searching again fails, the earlier result is still there |
| 14.19 | Run 3 businesses, press Stop within a few seconds, and watch the server logs | No further web search or page read for those businesses after Stop, and no `translator_ai_discover_timeout` line for them |
| 14.20 | While a business is still searching, Continue to export | The Export step says the business is still being searched and its result isn't in the file yet |
| 14.21 | Select those rows and press Retry incomplete | The confirm box counts only the Partially completed and Failed ones |
| 14.22 | With `TRANSLATOR_DISCOVERY=off` (restart the server), run section 3 | No Find contacts, no Status column and no search filters. Selecting, copying, exporting and removing still work. The chat still works |

## 15. Phase 3: intro with a found contact, and contacts in the Excel file

Runs like section 14, with the AI on too. Background: [README.md](README.md#excel-with-contacts), [Sheet `Contacts`](README.md#sheet-contacts) and [The intro panel](README.md#the-intro-panel).

| # | Do | Expected |
|---|---|---|
| 15.1 | Run Find contacts on 3 rows of the Reference Solutions sample; open each result | "Use for intro draft" shows only on a named person's route (a person in your list, or another named person), never on an inbox, a form, a phone or a lead |
| 15.2 | Click "Use for intro draft" on a found person | The intro panel opens for that business. Above the six values: "Addressed to <name> (found on the company's website: <page>)" (or "found on another website"). Contact name and Contact title show the found person's name and role |
| 15.3 | Write draft. In DevTools, Network, open the request to `/api/translator/ai` | The body is only `kind`, `intro` with exactly the six fields (the found name and role), `intent`, and `goal` if you wrote a note. No email, phone or website anywhere |
| 15.4 | Press Esc | The panel closes; focus is back on "Use for intro draft" |
| 15.5 | With the AI at its session limit (or the AI off) | At the limit the button is disabled; with the AI off it isn't shown. Find contacts still works |
| 15.6 | Continue to export | "What's in the file" lists Contacts with its row count; "The contacts found are included on the Contacts sheet." is under Download Excel |
| 15.7 | Download Excel and open it in Excel and in Google Sheets | Sheets in order: Shortlist, Criteria, Contacts, Intro drafts (if you kept a draft). Shortlist ends with Find contacts result, Contact status, Found contact, Found route type, Found email, Leads, Next Best Option, Other Ways In: filled for the searched rows (an inbox has its route type, for example General inbox; Leads and Other Ways In have one contact per line; Next Best Option is empty when the contact was found), "Couldn't search" in Find contacts result for a failed or stopped row, empty for the rest |
| 15.8 | Look at the Contacts sheet | A bold frozen header on row 1 (no synthetic note): Rank, Record ID, Company, Kind, Route type, Value, Person, Role, Scope, Evidence label, Source URL, Source title, Source date, Target status, Pathway status, Why, Searches used, Pages read. One row per route and lead in rank order; a business with nothing found has one "Nothing found" row, and one that couldn't be searched one "Couldn't search" row with the reason in Why. Rank and the two counts are numbers; no cell is a formula |
| 15.9 | Back on Results, reload the page | No "leave this page" warning, and the bar no longer says "Contacts found here are lost..." |
| 15.10 | Search one more business, then reload | The warning is back until you download again |
| 15.11 | Take a screenshot of the Shortlist sheet's contact columns and of the Contacts sheet | For the PR |

## 16. Phase 3: real test with the consented contacts

Runs on the `translator` preview only, with discovery on, by someone who has the test file (TR-69, [issue #148](https://github.com/JuntoHome/Junto-Community/issues/148)). The file holds 3 to 4 real people who agreed in writing to be researched, approved by Paul. It is not in git, and its hash was taken out of `import/allowlist.ts` on 2026-12-22, so the file gate refuses it: run this section on a preview with `TRANSLATOR_FILE_GATE=off` ([README.md](README.md#file-gate)), with the project lead's approval, and switch the gate back on afterwards. Sections 14 and 15 prove the screen with made-up businesses that can't be found; this section is the only check against the real web. Background: [README.md](README.md#staging-test).

**Rules for this section.**

- Write "Contact A" to "Contact D" everywhere. No name, company, email, website or search text in the issue, the PR, a bug report or a screenshot. Blur or crop a screenshot, or don't take one.
- Never send anything to the contacts. Whether a found email is correct is confirmed through Jeel.
- The downloaded Excel holds the contacts: keep it on your machine and delete it when the test is written up.
- A full run costs up to $0.30 per contact. Don't repeat it without a reason.

| # | Do | Expected |
|---|---|---|
| 16.1 | Upload the test file | The red "Test mode" note shows above the wizard; the file is accepted (not "Only the JCA demo workbooks can be used..."). Preview shows one row per contact, none left out |
| 16.2 | Continue, choose a goal, add no must-haves, Confirm and rank | Every contact is on the shortlist |
| 16.3 | Tick every row, Find contacts | The dialog names the six fields and the cost, and lists the businesses. It does not show "The demo file's businesses are made up..." |
| 16.4 | Open DevTools, Network, then Find contacts in the dialog. Open the requests to `/api/translator/discover` | One request per contact, each body only `{"business":{...}}` with the six fields. Note the time each request took |
| 16.5 | When all finish, open each result | For each contact, write down: the kind (Contact found, Next best option, Not found), the evidence label of the main route (on the Excel file's Contacts sheet), and the cost (`costUsd` in the reply to `/api/translator/discover`, in DevTools' Network tab). The source page shown really shows that address when you open it yourself in another tab |
| 16.6 | Ask Jeel whether each found email is correct | Correct, wrong, or can't be confirmed, per contact |
| 16.7 | On a Contact found card, Use for intro draft, Write draft. Open the request to `/api/translator/ai` | Six fields, the found name and role, no email. The draft has no email, phone or website in it |
| 16.8 | Continue to export, Download Excel, open the Contacts sheet | One row per route and lead. Write down Searches used and Pages read for each contact. Every Source URL is a page you could open in 16.5 |
| 16.9 | In Vercel, open the preview deployment's logs for the time of the run and filter on `translator` | The only Translator lines are `translator_ai_discover_<code>` and `translator_ai_<code>`. No name, email, address of a page or search text anywhere |
| 16.10 | Start over, Clear everything. Delete the downloaded Excel | Back on Upload, nothing left on the page |

Record the run like this (it goes into the README's [Staging test](README.md#staging-test), with no personal data):

```
| Contact | Outcome | Evidence label | Email correct? | Searches | Pages | Cost | Time | Notes |
|---|---|---|---|---|---|---|---|---|
| A | | | | | | | | |
| B | | | | | | | | |
| C | | | | | | | | |
| D | | | | | | | | |
```


## Reporting bugs

Open one GitHub issue per bug, in the milestone of the phase it belongs to ("Data Axle Translator Phase 1", "Phase 2" or "Phase 3"), with:

- **Title:** what is wrong, in one line.
- **Where:** staging, browser and version, or phone model; the `translator` commit.
- **Steps:** numbered, from the start (for example "Load sample, then ...").
- **Expected** and **Actual:** quote the message exactly.
- **Screenshot:** fictional data only, nothing else on screen. For a bug found in section 16, no screenshot and no details of the contact: say "Contact B".

## Posting the results

Post one comment on [issue #32](https://github.com/JuntoHome/Junto-Community/issues/32):

```
Manual QA on staging, <date>, translator commit <hash>.
Tested by <name> on Chrome <version>, Safari <version>, <phone and browser>.

| Section | Chrome | Safari | Phone | Notes |
|---|---|---|---|---|
| 1 Access and page | | n/a | n/a | |
| 2 Upload and file checks | | n/a | n/a | |
| 3 Business owner | | | | |
| 4 Role change | | | | |
| 5 Omit | | n/a | | |
| 6 Business owner export (Excel, Sheets) | | | n/a | |
| 7 Job seeker and export | | | | |
| 8 Unknown city and empty results | | n/a | n/a | |
| 9 Reference Solutions layout | | n/a | n/a | |
| 10 Session, privacy, refresh | | n/a | n/a | |
| 11 Phone and accessibility | | n/a | | |
| 12 Phase 2: when the AI fails | | n/a | n/a | |
| 13 Phase 2: export with AI criteria and intro drafts | | | n/a | |
| 14 Phase 3: Find contacts screen | | | | |
| 15 Phase 3: intro with a found contact, Excel | | | n/a | |
| 16 Phase 3: real test with the consented contacts | | n/a | n/a | |

Bugs opened: #<n>, #<n> (or "none").
Skipped and why: ...
```
