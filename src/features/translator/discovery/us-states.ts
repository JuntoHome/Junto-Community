/**
 * Capability: which US states a page's text puts a business in, to notice a website that belongs
 * to another company: the file says Nevada, but every address on the site is in Illinois.
 * - `stateCode(text)`: "NV" from "NV", "nv" or "Nevada", else null.
 * - `readStates(text)`: `addresses`, the states written with a ZIP code ("Phoenix, AZ 85001"), and
 *   `named`, the states written any other way an address or a sentence does (", AZ", "Arizona").
 * A long list of states is a form's drop-down or a delivery area, so it names no state in particular.
 * This module is pure (no React, no I/O).
 */
const STATES: Readonly<Record<string, string>> = Object.freeze({
  AL: "Alabama", AK: "Alaska", AZ: "Arizona", AR: "Arkansas", CA: "California", CO: "Colorado", CT: "Connecticut",
  DE: "Delaware", DC: "District of Columbia", FL: "Florida", GA: "Georgia", HI: "Hawaii", ID: "Idaho", IL: "Illinois",
  IN: "Indiana", IA: "Iowa", KS: "Kansas", KY: "Kentucky", LA: "Louisiana", ME: "Maine", MD: "Maryland",
  MA: "Massachusetts", MI: "Michigan", MN: "Minnesota", MS: "Mississippi", MO: "Missouri", MT: "Montana",
  NE: "Nebraska", NV: "Nevada", NH: "New Hampshire", NJ: "New Jersey", NM: "New Mexico", NY: "New York",
  NC: "North Carolina", ND: "North Dakota", OH: "Ohio", OK: "Oklahoma", OR: "Oregon", PA: "Pennsylvania",
  RI: "Rhode Island", SC: "South Carolina", SD: "South Dakota", TN: "Tennessee", TX: "Texas", UT: "Utah",
  VT: "Vermont", VA: "Virginia", WA: "Washington", WV: "West Virginia", WI: "Wisconsin", WY: "Wyoming",
});

const CODE_OF = new Map(Object.entries(STATES).map(([code, name]) => [name.toLowerCase(), code]));

/** More states than this in one page's text is a list to choose from, not where the business is. */
const MOST_NAMED = 8;

/** The two-letter code of a state written as a code or a name, or null when it isn't a US state. */
export function stateCode(text: string): string | null {
  const plain = text.trim().replace(/\s+/g, " ");
  const code = plain.toUpperCase();
  return Object.hasOwn(STATES, code) ? code : (CODE_OF.get(plain.toLowerCase()) ?? null);
}

/** The full name of a two-letter code. */
export const stateName = (code: string): string => STATES[code] ?? code;

// Longest first, so "West Virginia" isn't read as "Virginia".
const NAMES = Object.values(STATES).sort((a, b) => b.length - a.length).join("|");
const WITH_ZIP = new RegExp(`(?<![A-Za-z])([A-Z]{2}|${NAMES})\\.?,?\\s+\\d{5}(?:-\\d{4})?(?!\\d)`, "g");
const AFTER_COMMA = /,\s*([A-Z]{2})(?![A-Za-z])/g;
const FULL_NAME = new RegExp(`(?<![A-Za-z])(${NAMES})(?![A-Za-z])`, "gi");

const codesIn = (text: string, pattern: RegExp) =>
  [...text.matchAll(pattern)].map((match) => stateCode(match[1])).filter((code): code is string => code !== null);

export function readStates(text: string): { addresses: string[]; named: string[] } {
  const named = [...new Set([...codesIn(text, AFTER_COMMA), ...codesIn(text, FULL_NAME)])];
  return { addresses: [...new Set(codesIn(text, WITH_ZIP))], named: named.length > MOST_NAMED ? [] : named };
}
