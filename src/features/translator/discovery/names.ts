/**
 * Capability: read the names in a row the way people write them, so searches and page checks use
 * the person's and the company's real names.
 * - `splitContact(name, title)`: "Dana Ruiz, Managing Partner (founder)" in the name column is a
 *   name and a title. Searched as one quoted phrase it matches no page, and no page's text ever
 *   counts as showing it.
 * - `firstPerson(name)`: "Dana Ruiz and Omar Webb" is two people. A search is for one, so the first.
 * - `personNames(name)`: the name as written, without middle initials or a suffix, and with the usual
 *   short form of the first name ("Michael A. Ortiz" is also "Michael Ortiz" and "Mike Ortiz"). The last
 *   name always has to match.
 * - `searchName(name)`: the one form a search uses.
 * - `companyNames(company)`: each name in "Nick's Bakery Co / Sunrise Bread, Inc.", with and without
 *   its legal ending.
 * - `titleParts(title)`: "CEO / President" is two titles; a page that shows one of them agrees.
 * - `domainFitsCompany(domain, company)` and `domainStartsLikeCompany(domain, company)`: whether a
 *   domain spells the company's name. A hint about what to check, never proof: `evidence-check.ts`
 *   accepts nothing on it, and `research-session.ts` reads the domain's website to prove it.
 * It only splits and compares what the row says: it never writes an email address or a domain.
 * This module is pure (no React, no I/O).
 */
import { ROLE_WORDS } from "./role-words";

/** Lowercase, accents dropped. */
export const fold = (text: string) => text.normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
/** The words of `text`: runs of letters and digits. */
export const wordsOf = (text: string) => fold(text).split(/[^a-z0-9]+/).filter((word) => word !== "");

const tidy = (text: string) => text.replace(/\s+/g, " ").trim();
const holdsRole = (text: string) => wordsOf(text).some((word) => ROLE_WORDS.includes(word));

/** What sets a title apart from a name in one cell: a comma, a dash with spaces, a bar, or a bracket. */
const TITLE_SEPARATOR = /\s*(?:,|\s[-\u2013\u2014]\s|\||\()\s*/;

/** A bracket right after the first name, with more of the name after it. */
const NAME_IN_BRACKETS = /^\s*([^\s,()]+)\s+\(([^()]*)\)\s+(?=\p{L})/u;

/** Short forms in a title whose full stop doesn't end the sentence: "Sr. Manager". */
const TITLE_SHORT_FORMS = new Set(["sr", "jr", "exec", "asst", "assoc", "dir", "mgr", "gen", "vp", "v", "p", "dept", "mktg", "dr", "st", "no"]);

/** The title without the notes after it: "Owner. Runs it day to day since May" is "Owner". A semicolon ends it too. */
function withoutNotes(title: string): string {
  for (const end of title.matchAll(/\s*(?:;|\.\s+(?=\p{Lu}))/gu)) {
    const before = title.slice(0, end.index);
    if (end[0].includes(";") || !TITLE_SHORT_FORMS.has(wordsOf(before).at(-1) ?? "")) return before;
  }
  return title;
}

/**
 * A row's contact name and title, apart. The name column's text after its first separator is the
 * title when it holds a job word, up to the first sentence's end; the title column wins when it has a value. Anything else
 * ("Ruiz, Dana", "Dana Ruiz, Jr.") is left as written.
 */
export function splitContact(written: string | null, title: string | null): { name: string | null; title: string | null } {
  if (written === null) return { name: null, title };
  // "Dana (Day) Ruiz": the bracket is another first or family name, not the start of a title.
  const inner = NAME_IN_BRACKETS.exec(written);
  const name = inner === null || holdsRole(inner[2]) ? written : `${inner[1]} ${written.slice(inner[0].length)}`;
  const at = TITLE_SEPARATOR.exec(name);
  if (at === null || at.index === 0) return { name, title };
  const first = tidy(name.slice(0, at.index));
  const rest = name.slice(at.index + at[0].length);
  // The part before must read as a name on its own: "Owner, Dana Ruiz" and "Ruiz (Owner)" stay as they are.
  if (wordsOf(first).length < 2 || holdsRole(first) || !holdsRole(rest)) return { name, title };
  const found = tidy(withoutNotes(rest.replace(/\([^)]*\)?/g, " ").replace(/\)/g, " "))).replace(/[,;|\s-]+$/, "");
  return { name: first, title: title ?? (found === "" ? null : found) };
}

/**
 * The first of two or more people in one cell. Only when each part is a whole name: "Dana and Omar
 * Ruiz" is left as written.
 */
export function firstPerson(name: string): string {
  const people = name.split(/\s+(?:and|&)\s+|\s*[/;]\s*/i).map(tidy);
  return people.length > 1 && people.every((person) => wordsOf(person).length >= 2) ? people[0] : name;
}

const NAME_SUFFIXES = new Set(["jr", "sr", "ii", "iii", "iv"]);
const NAME_PREFIXES = new Set(["mr", "mrs", "ms", "dr"]);

/** First names and their usual short forms. Each group is one name. Only common, unambiguous ones. */
const SHORT_FORMS: readonly (readonly string[])[] = [
  ["andrew", "andy"], ["anthony", "tony"], ["benjamin", "ben"], ["charles", "charlie", "chuck"], ["christopher", "chris"],
  ["daniel", "dan", "danny"], ["david", "dave"], ["deborah", "debra", "deb", "debbie"], ["donald", "don"], ["douglas", "doug"],
  ["edward", "ed", "eddie"], ["elizabeth", "liz", "beth"], ["frederick", "fred"], ["gerald", "jerry"], ["gregory", "greg"],
  ["james", "jim", "jimmy"], ["jeffrey", "jeff"], ["jennifer", "jen", "jenny"], ["jonathan", "jon"], ["joseph", "joe"],
  ["joshua", "josh"], ["katherine", "kathy", "kate"], ["kenneth", "ken"], ["lawrence", "larry"], ["matthew", "matt"],
  ["michael", "mike"], ["nicholas", "nick"], ["pamela", "pam"], ["patricia", "pat", "patty"], ["peter", "pete"],
  ["philip", "phillip", "phil"], ["raymond", "ray"], ["rebecca", "becky"], ["richard", "rick", "rich", "dick"],
  ["robert", "rob", "bob"], ["ronald", "ron"], ["samuel", "sam"], ["stephen", "steven", "steve"], ["susan", "sue"],
  ["theodore", "ted"], ["thomas", "tom"], ["timothy", "tim"], ["william", "bill", "will"], ["zachary", "zach"],
];

const capital = (word: string) => word.charAt(0).toUpperCase() + word.slice(1);

/** The name as written, then its plain form and its short forms when they differ. Never fewer than two words. */
export function personNames(name: string): string[] {
  const plain = plainName(name);
  const [first, ...rest] = plain.split(" ");
  const group = rest.length === 0 ? undefined : SHORT_FORMS.find((forms) => forms.includes(fold(first)));
  const others = (group ?? []).filter((form) => form !== fold(first)).map((form) => [capital(form), ...rest].join(" "));
  return [...new Set([tidy(name), plain, ...others])];
}

/** The name a search uses: as written, without a prefix, middle initials or a suffix. */
export const searchName = (name: string): string => plainName(name);

function plainName(name: string): string {
  const written = tidy(name);
  const words = written.split(" ");
  const kept = words.filter((word, index) => {
    const [plain] = wordsOf(word);
    if (plain === undefined) return false;
    if (index === 0) return !NAME_PREFIXES.has(plain);
    if (index === words.length - 1) return !NAME_SUFFIXES.has(plain);
    return plain.length > 1;
  });
  const short = kept.join(" ").replace(/,$/, "");
  return kept.length < 2 ? written : short;
}

/** The parts of a title: "CEO / President", "Owner & Founder". */
export function titleParts(title: string): string[] {
  const parts = title.split(/\s*(?:[/,;&|]|\band\b)\s*/i).map(tidy).filter((part) => part !== "");
  return [...new Set([tidy(title), ...parts])];
}

/** Legal endings, dropped from the end of a company name. */
const LEGAL_ENDINGS = new Set(["inc", "incorporated", "llc", "llp", "lp", "ltd", "limited", "corp", "corporation", "pllc", "pc"]);
const LEGAL_ENDING = /[\s,]+(?:inc|incorporated|l\.?l\.?c|l\.?l\.?p|l\.?p|ltd|limited|corp|corporation|p\.?l\.?l\.?c|p\.?c)\.?$/i;

function withoutLegalEnding(company: string): string {
  const short = tidy(company.replace(LEGAL_ENDING, "").replace(/[,\s]+$/, ""));
  return short === "" ? company : short;
}

/**
 * The names a company goes by in the row: each side of a " / ", without its legal ending. The
 * first is the main one. A side of one word ("Acme / Ruiz") isn't a name on its own, so such a
 * company is kept whole.
 */
export function companyNames(company: string): string[] {
  const written = tidy(company);
  const sides = written.split(/\s+\/\s+/).map(withoutLegalEnding).filter((side) => side !== "");
  const names = sides.length > 1 && sides.every((side) => wordsOf(side).length >= 2) ? sides : [withoutLegalEnding(written)];
  return [...new Set(names)];
}

/** A company name's words for comparing: no "and", no legal ending. */
export const companyWords = (name: string) => wordsOf(name).filter((word) => word !== "and" && word !== "the" && !LEGAL_ENDINGS.has(word));

/** "desertgrainfoods" from "desertgrainfoods.example". */
const nameLabel = (domain: string) => domain.toLowerCase().split(".")[0].replace(/[^a-z0-9]/g, "");

/** Shortest domain name compared: "abc.com" says nothing about who owns it. */
const MIN_LABEL_CHARS = 6;

/**
 * True when `domain` (a registrable domain) spells the start of one of the company's names: at
 * least two of its words in a row from the first, or its only word. "desertgrainfoods.example" fits
 * "Desert Grain & Foods, LLC"; "desert.example" doesn't.
 */
export function domainFitsCompany(domain: string, company: string): boolean {
  const label = nameLabel(domain);
  if (label.length < MIN_LABEL_CHARS) return false;
  return companyNames(company).some((name) => {
    const words = companyWords(name);
    const least = Math.min(2, words.length);
    // "and" is written out in some domains ("desertgrainandfoods.example"), so both forms are compared.
    const written = wordsOf(name).filter((word) => !LEGAL_ENDINGS.has(word));
    return [words, written, wordsOf(name.replace(/&/g, " and "))].some((list) => {
      for (let count = least; count >= 1 && count <= list.length; count++) if (list.slice(0, count).join("") === label) return true;
      return false;
    });
  });
}

/** True when `domain` starts with the first word of one of the company's names ("acmemfg.example", "Acme Manufacturing"): worth one look at its website. */
export function domainStartsLikeCompany(domain: string, company: string): boolean {
  const label = nameLabel(domain);
  return companyNames(company).some((name) => {
    const [first] = companyWords(name);
    return first !== undefined && first.length >= 4 && label.startsWith(first);
  });
}
