/**
 * Capability: the app's own words that the AI's instructions name.
 * The prompt tells the AI where to point the patron ("Your search", "Confirm and rank"), and the
 * screen shows the same words, so both read them from here: a label changed on screen changes in
 * the prompt too. (Prompt 2.0 still said "Your criteria" after the box was renamed "Your search".)
 * Privacy: fixed text only. This module is pure (no React, no I/O).
 */

// Plain language, no em-dashes.
export const APP_LABELS = {
  /** The button that ranks the list with the AI's search (the search dock and the proposal card). */
  confirm: "Confirm and rank",
  /** The box under the chat on the Criteria step that shows the search as it builds (`ui/chat/search-dock.tsx`). */
  search: "Your search",
  /** The card on the Results step that shows a proposed change (`ui/chat/proposal-card.tsx`). */
  changeCard: "Here's what I understood",
  /** The Results step chat's first message (sent, so the AI knows the patron already has a ranked list). */
  revisionOpening: "Want to change something? Tell me.",
  /** The link that opens the proposal in the form. */
  editInForm: "Edit in form",
  /** The button on each result that opens the intro draft (TR-49). */
  draftIntro: "Draft intro",
  /** The button on the Results step that looks up contact details for the ticked businesses (TR-66). */
  findContacts: "Find contacts",
} as const;
