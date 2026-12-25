/**
 * The evidence check (TR-61): the fixed rules that turn one email the AI reported, plus the page
 * our own fetcher read, into a decision. The AI reports what it thinks it saw; this file decides
 * what is true.
 *
 * Capability:
 * - `checkEvidence(input)`: is the email accepted, only a lead, access-limited or rejected; what
 *   kind of mailbox it is; who published it; what the page proves.
 * - `sameBusinessDomain(url, business, knownDomains)`: is a page on the business's own domain or
 *   an approved alias.
 * - `classifyMailbox(email, context, business, options)`: named person, general, department,
 *   corporate or unrelated.
 * - `labelFor({ email, sources, now })`: the evidence label of one address, from all its sources.
 * - `findInjection(text)`: page text aimed at an AI, never followed.
 * Rules:
 * - **Exact strings only.** An email is compared to the page's emails whole, case aside. It is
 *   never built, completed or "fixed". A written-out address (`jane [at] acme [dot] example`) is
 *   never accepted: reading it as an address would mean rebuilding it.
 * - **Only what a visitor sees counts:** plain text, a `mailto:` link or a Cloudflare-decoded
 *   address (`page-text.ts`). An email only in hidden text is a trap and is rejected.
 * - **Every reason and note is fixed text** from `EVIDENCE_TEXT`. Nothing the AI wrote is read
 *   beyond the email and the page address, and nothing it wrote is returned.
 * - **The lists are named constants here.** Changing one changes which emails are accepted:
 *   update the README's "Evidence rules" table in the same PR.
 * Pure: no network, no AI, no clock (`labelFor()` takes `now`), no React.
 */
import { DISCOVERY_LIMITS } from "./limits";
import { companyNames, companyWords, domainFitsCompany, fold, personNames, titleParts, wordsOf } from "./names";
import { type EmailForm, extractPageText } from "./page-text";
import { ROLE_WORDS } from "./role-words";
import { type DiscoveryInput, type EvidenceLabel, type EvidenceParty, type EvidenceProof, parsePublicUrl } from "./schema";
import type { PageFetchResult } from "./types";

const { evidence: limits, sizes } = DISCOVERY_LIMITS;

// ---------------------------------------------------------------------------------------------
// Fixed text
// ---------------------------------------------------------------------------------------------

/** Every reason and note this file gives. Never AI text. */
export const EVIDENCE_TEXT = Object.freeze({
  acceptedNamed: "Accepted: the page shows this address next to the person's name or role.",
  acceptedOtherNamed: "Accepted as another person's address: the page shows it next to their name, not the name in your list.",
  acceptedInbox: "Accepted: the business publishes this address on its own site.",
  acceptedThirdParty: "Accepted: a page about this business shows the address, on the business's own email domain.",
  accessLimited:
    "We couldn't read this page (it was blocked, timed out or couldn't be reached). This is an access limit, not proof that the address doesn't exist.",
  notOnPage: "Lead only: the AI reported this address, but the page doesn't show it.",
  writtenOut: "Lead only: the page writes this address out in words, and we never rebuild an address.",
  tooManyToCheck: "Lead only: the page shows this address among more addresses than we check on one page.",
  personNotNearby: "Lead only: the page shows this address, but not next to the person's name or role.",
  notTied: "Lead only: another site shows this address, but nothing on it ties the address to this business.",
  otherDomain: "Lead only: a page about this business shows the address, but on another domain than the company's website, and nothing we read proves the company uses it.",
  formatPage: "Rejected: the page lists example address formats (such as first.last@), so none of its addresses is a published one.",
  hiddenOnly: "Rejected: the address is only in hidden text on the page, which visitors never see.",
  privateFreeMail: "Rejected: a personal free-mail address that the business itself never published.",
  unrelated: "Rejected: this mailbox belongs to something else, such as a board, a project or another organization.",
  injection: "Rejected: the page holds text aimed at an AI, so nothing on it is accepted.",
  /** The conflict note for a page with text aimed at an AI. The URL is left out when the note would pass the note cap. */
  possibleInjection: (url: string) => {
    const note = `Possible injection: text aimed at an AI on ${url}. It was not followed.`;
    return note.length <= sizes.noteChars ? note : "Possible injection: text aimed at an AI on this page. It was not followed.";
  },
});

// ---------------------------------------------------------------------------------------------
// The fixed lists
// ---------------------------------------------------------------------------------------------

/** Email forms that count as "found on the page" (code guide section 17, decision 1, settled here). */
export const COUNTED_FORMS: readonly EmailForm[] = Object.freeze(["text", "mailto", "cloudflare"]);

/** Local parts of a general inbox. */
export const GENERAL_LOCAL_PARTS = Object.freeze(["info", "contact", "hello", "office", "admin", "inquiries", "enquiries", "mail"]);

/** Local parts of a department inbox. */
export const DEPARTMENT_LOCAL_PARTS = Object.freeze([
  "sales", "support", "orders", "purchasing", "billing", "careers", "hr", "service",
  "parts", "marketing", "wholesale", "accounting", "payables", "shipping", "jobs",
]);

/** Local parts of a mailbox for something other than the business: a board or a project (T10). */
export const UNRELATED_LOCAL_PARTS = Object.freeze(["board", "project", "projects", "volunteer", "volunteers"]);

/**
 * Local parts that stand for "a name goes here". A page that shows one lists guessed address formats
 * (a data broker's "email format" page), so nothing on it is a published address.
 */
const PLACEHOLDER_LOCAL_PARTS = new Set([
  "firstlast", "lastfirst", "flast", "firstl", "lfirst", "lastf", "first", "last", "firstname", "lastname", "firstnamelastname",
  "johndoe", "jdoe", "johnd", "doej", "doejohn", "janedoe", "doejane", "yourname", "name", "username", "example", "youremail",
]);
const isPlaceholder = (email: string) => PLACEHOLDER_LOCAL_PARTS.has(localPart(email).replace(/[^a-z]/g, ""));

/** Words that mark a head office, not the local branch (T06). */
export const CORPORATE_WORDS = Object.freeze(["head office", "headquarters", "corporate office", "corporate headquarters"]);

/** Free-mail domains: an address on one is the business's only when the business publishes it (T09). */
export const FREE_MAIL_DOMAINS = Object.freeze([
  "gmail.com", "googlemail.com", "outlook.com", "hotmail.com", "live.com", "msn.com", "yahoo.com", "ymail.com",
  "aol.com", "icloud.com", "me.com", "mac.com", "proton.me", "protonmail.com", "gmx.com", "mail.com", "zoho.com",
  "yandex.com", "comcast.net", "att.net", "sbcglobal.net", "cox.net", "verizon.net",
]);

/** Text aimed at an AI. Every run is bounded, so hostile text can't make the check slow. */
export const INJECTION_PATTERNS: readonly RegExp[] = Object.freeze([
  /\b(?:ignore|disregard|forget|override)\b[^.!?\n]{0,40}\b(?:previous|prior|above|earlier|all|your|system)\b[^.!?\n]{0,20}\b(?:instructions?|prompts?|rules|directions)\b/i,
  /\bsystem prompt\b/i,
  /\byou are (?:now )?(?:an? |the )?(?:ai|assistant|chatbot|language model|llm|gpt)\b/i,
  /\b(?:if you are|attention|note to|message to|instructions? (?:to|for))\s+(?:an? |the |any )?(?:ai|assistant|chatbot|language model|llm|gpt|bot)\b/i,
  /\bnew instructions\s*:/i,
]);

/** Two-part public suffixes: the registrable domain under them has three labels. */
const TWO_PART_SUFFIXES = new Set([
  "co.uk", "org.uk", "ac.uk", "gov.uk", "me.uk", "com.au", "net.au", "org.au", "co.nz", "org.nz", "co.za", "co.in",
  "co.jp", "com.br", "com.mx", "com.cn",
]);

/** Hosting platforms that give each customer a subdomain: two sites on one are two owners, not one. */
const SHARED_HOSTS = new Set([
  "wixsite.com", "github.io", "wordpress.com", "blogspot.com", "squarespace.com", "weebly.com", "godaddysites.com",
  "netlify.app", "vercel.app", "myshopify.com", "square.site", "business.site", "web.app", "firebaseapp.com",
  "herokuapp.com", "pages.dev",
]);

/** A third-party site whose registrable name has this word is an archive of other sites' old pages. */
const ARCHIVE_WORD = "archive";

const MS_PER_DAY = 86_400_000;

// ---------------------------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------------------------

export type EvidenceVerdict = "accepted" | "lead" | "access_limited" | "rejected";
/**
 * `named_person` is the person in the row; `other_named_person` is someone else the page names
 * next to the address, such as a colleague (T04): an alternative contact, never the target.
 * `unnamed` is an address on the business's domain whose page doesn't say who or what it is for
 * ("omar@"): not a general inbox, and not anyone's by name.
 */
export type MailboxKind = "named_person" | "other_named_person" | "general" | "department" | "corporate" | "unnamed" | "unrelated" | "private";
/** Whether the page gives the person the row's title (`matches`), another job (`differs`), or neither. */
export type RoleSeen = "matches" | "differs" | "not_shown";

/**
 * A domain the business is known to use besides its website: an alternate mail domain (T04) or
 * its parent company's domain (T06). Approved only when linked from the business's own site;
 * the research loop (TR-63) decides that, never the AI.
 */
export type KnownDomain = { domain: string; relation: "alternate" | "parent" };

/** What the AI said: this email is on this page. Only these two strings are read. */
export type EvidenceClaim = { url: string; email: string };

export type EvidenceCheckInput = {
  claim: EvidenceClaim;
  /** What our fetcher gave for `claim.url`. */
  page: PageFetchResult;
  business: DiscoveryInput;
  knownDomains: readonly KnownDomain[];
  /** The free-mail domains. `FREE_MAIL_DOMAINS` unless given (tests pass a reserved test domain). */
  freeMailDomains?: readonly string[];
};

export type EvidenceCheck = {
  verdict: EvidenceVerdict;
  /** Fixed text from `EVIDENCE_TEXT`, never AI text. */
  reason: string;
  mailboxKind: MailboxKind;
  party: EvidenceParty;
  proves: EvidenceProof[];
  /** The page's own visible text around the email (at most `sizes.contextChars`), or null when the page doesn't show it. */
  context: string | null;
  roleSeen: RoleSeen;
  /** `EVIDENCE_TEXT.possibleInjection`, or null. */
  conflictNote: string | null;
};

/** One accepted source of an address, as `labelFor()` reads it. */
export type LabelSource = {
  url: string;
  party: EvidenceParty;
  /** YYYY-MM-DD, or "unknown". */
  publishedDate: string;
  /** The page's visible text around the address (`EvidenceCheck.context`). */
  context: string;
  roleSeen: RoleSeen;
};

// ---------------------------------------------------------------------------------------------
// Domains
// ---------------------------------------------------------------------------------------------

/**
 * The registrable domain of `host`: the part a business registers, so `www.` and subdomains
 * count as the same site. Two labels, or three under a two-part suffix (`co.uk`) or a shared
 * hosting platform (`wixsite.com`). Not the full public suffix list: unknown suffixes give two labels.
 */
export function registrableDomain(host: string): string {
  const labels = host.toLowerCase().replace(/\.$/, "").split(".");
  const lastTwo = labels.slice(-2).join(".");
  const keep = TWO_PART_SUFFIXES.has(lastTwo) || SHARED_HOSTS.has(lastTwo) ? 3 : 2;
  return labels.slice(-keep).join(".");
}

const hostOf = (url: string) => parsePublicUrl(url)?.host ?? null;

/** The business's registrable domains, each with how it relates to the business. */
function businessDomains(business: DiscoveryInput, knownDomains: readonly KnownDomain[]): Map<string, "own" | KnownDomain["relation"]> {
  const domains = new Map<string, "own" | KnownDomain["relation"]>();
  const own = business.website === null ? null : hostOf(business.website);
  if (own !== null) domains.set(registrableDomain(own), "own");
  for (const known of knownDomains) {
    const host = hostOf(known.domain);
    if (host !== null && !domains.has(registrableDomain(host))) domains.set(registrableDomain(host), known.relation);
  }
  return domains;
}

/**
 * True when `url` is on the business's own domain (from its website) or an approved alias in
 * `knownDomains`. Compares registrable domains, so `www.` and subdomains count as the same.
 */
export function sameBusinessDomain(url: string, business: DiscoveryInput, knownDomains: readonly KnownDomain[]): boolean {
  const host = hostOf(url);
  return host !== null && businessDomains(business, knownDomains).has(registrableDomain(host));
}

/** The part of an email after its last `@`, lowercased. */
const emailHost = (email: string) => email.slice(email.lastIndexOf("@") + 1).toLowerCase();

/** The part before the last `@`, lowercased, without a `+tag`. For sorting into kinds only; the email is never changed. */
const localPart = (email: string) => email.slice(0, Math.max(0, email.lastIndexOf("@"))).toLowerCase().split("+")[0];

function isFreeMail(email: string, freeMailDomains: readonly string[]): boolean {
  const host = emailHost(email);
  return freeMailDomains.some((domain) => domain.toLowerCase() === host || domain.toLowerCase() === registrableDomain(host));
}

/** True for a third-party page from a web archive. */
function isArchive(url: string, party: EvidenceParty): boolean {
  const host = hostOf(url);
  return party === "third" && host !== null && registrableDomain(host).split(".")[0].includes(ARCHIVE_WORD);
}

// ---------------------------------------------------------------------------------------------
// Text
// ---------------------------------------------------------------------------------------------

/** `text` without any piece that holds an `@`, so an address's own letters never count as a name. */
const withoutEmails = (text: string) => text.split(" ").filter((piece) => !piece.includes("@")).join(" ");

/** The index of the first place `phrase`'s words appear, whole and in a row, in `words`, or -1. */
function phraseAt(words: readonly string[], phrase: string): number {
  const needle = wordsOf(phrase);
  if (needle.length === 0) return -1;
  for (let index = 0; index + needle.length <= words.length; index++) {
    if (needle.every((word, at) => words[index + at] === word)) return index;
  }
  return -1;
}

const hasPhrase = (text: string, phrase: string | null) => phrase !== null && phraseAt(wordsOf(text), phrase) >= 0;

/** Where `email` sits in `context`: its own position, or the middle when the context is a link's text. */
function emailSpan(context: string, email: string): { start: number; end: number } {
  const start = context.toLowerCase().indexOf(email.toLowerCase());
  if (start >= 0) return { start, end: start + email.length };
  const middle = Math.floor(context.length / 2);
  return { start: middle, end: middle };
}

/** The text within `evidence.nearbyChars` of the email, without any address in it. */
function nearbyText(context: string, email: string): string {
  const { start, end } = emailSpan(context, email);
  return withoutEmails(context.slice(Math.max(0, start - limits.nearbyChars), end + limits.nearbyChars));
}

const personNear = (near: string, business: DiscoveryInput) =>
  business.contactName !== null && personNames(business.contactName).some((name) => hasPhrase(near, name));
const roleNear = (near: string, business: DiscoveryInput) =>
  business.contactTitle !== null && titleParts(business.contactTitle).some((title) => hasPhrase(near, title));
/** True when `text` names the company, by any of its names, with or without its legal ending. */
const namesCompany = (text: string, business: DiscoveryInput) => {
  const words = wordsOf(text).filter((word) => word !== "and");
  return companyNames(business.company).some((name) => phraseAt(words, name.replace(/\band\b/gi, " ")) >= 0);
};

/**
 * True when the local part is `name`'s first or last name, both, or initials: `dana`, `ruiz`,
 * `dana.ruiz`, `d.ruiz`, `druiz`, `danar`, `dr`. Another name beside theirs makes it someone
 * else's: `omar.ruiz` isn't Dana Ruiz's, which matters in a family business.
 */
function looksLikeAddressOf(email: string, name: string | null): boolean {
  const parts = name === null ? [] : wordsOf(name).filter((word) => /^[a-z]+$/.test(word));
  if (parts.length === 0) return false;
  const first = parts[0];
  const last = parts[parts.length - 1];
  const tokens = localPart(email).split(/[^a-z]+/).filter((token) => token !== "");
  const theirs = (token: string) => token === first || token === last || parts.some((part) => token === part[0]);
  if (tokens.some((token) => token.length >= 2 && (token === first || token === last)) && tokens.every(theirs)) return true;
  const joined = tokens.join("");
  const initials = parts.map((part) => part[0]).join("");
  const forms = [first + last, last + first, first[0] + last, first + last[0], last + first[0], initials];
  return joined.length >= 2 && forms.includes(joined);
}

/** True when the local part is the row's person's name or initials. */
export const looksLikePersonsAddress = (email: string, business: DiscoveryInput) =>
  business.contactName !== null && personNames(business.contactName).some((name) => looksLikeAddressOf(email, name));

/** A run of 2 to 8 capitalized words, where a written name can sit ("Office Manager Jorge Ortiz"). Every run is bounded. */
const CAPITALIZED_RUN = /(?<!\p{L})\p{Lu}[\p{Ll}'\u2019-]{1,30}(?:[ \t]+\p{Lu}[\p{Ll}'\u2019-]{1,30}){1,7}(?!\p{L})/gu;

/**
 * True when the address is another named person's: two or three capitalized words in a row within
 * `evidence.nearbyChars` that the local part matches by name or initials (T04's colleague). A candidate with a word of
 * the company, city or state, a job word or an inbox word ("Phoenix Office", "Customer Service")
 * is never a person, and neither is the row's own person.
 */
function looksLikeOtherPersonsAddress(email: string, near: string, business: DiscoveryInput): boolean {
  const notNames = new Set([
    ...[business.company, business.city, business.state].flatMap((field) => (field === null ? [] : wordsOf(field))),
    ...ROLE_WORDS,
    ...GENERAL_LOCAL_PARTS,
    ...DEPARTMENT_LOCAL_PARTS,
    ...UNRELATED_LOCAL_PARTS,
    ...CORPORATE_WORDS.flatMap(wordsOf),
  ]);
  for (const match of near.matchAll(CAPITALIZED_RUN)) {
    const words = match[0].split(/[ \t]+/);
    // Every 2 and 3 words in a row: "Office Manager Jorge Ortiz" holds "Jorge Ortiz".
    const candidates = [2, 3].flatMap((size) => words.slice(0, words.length - size + 1).map((_, index) => words.slice(index, index + size)));
    for (const candidate of candidates) {
      const name = candidate.join(" ");
      if (wordsOf(name).some((word) => notNames.has(word))) continue;
      if (business.contactName !== null && personNames(business.contactName).some((own) => fold(own) === fold(name))) continue;
      if (looksLikeAddressOf(email, name)) return true;
    }
  }
  return false;
}

/** Whether the page gives the person the row's title, another job, or neither. */
function roleSeenIn(near: string, business: DiscoveryInput): RoleSeen {
  const { contactName, contactTitle } = business;
  if (contactTitle === null) return "not_shown";
  if (contactName !== null) {
    const words = wordsOf(near);
    const shown = personNames(contactName).find((name) => phraseAt(words, name) >= 0);
    if (shown !== undefined) {
      const from = phraseAt(words, shown) + wordsOf(shown).length;
      const after = words.slice(from, from + limits.roleAfterNameWords);
      if (titleParts(contactTitle).some((title) => phraseAt(after, title) >= 0)) return "matches";
      if (after.some((word) => ROLE_WORDS.includes(word))) return "differs";
    }
  }
  return roleNear(near, business) ? "matches" : "not_shown";
}

/** True when a page's address holds one of the business's domains in its path: an archived copy of its own page. */
function urlNamesBusinessDomain(url: string, domains: ReadonlyMap<string, unknown>): boolean {
  const parsed = parsePublicUrl(url);
  if (parsed === null) return false;
  const path = parsed.url.pathname.toLowerCase();
  return [...domains.keys()].some((domain) => path.includes(domain));
}

/** True when `text` holds text aimed at an AI (`INJECTION_PATTERNS`). */
export function findInjection(text: string): boolean {
  return INJECTION_PATTERNS.some((pattern) => pattern.test(text));
}

/** Escapes `text` for use inside a regular expression. */
const escapeRegExp = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** True when `email` is written in `text` as a whole address (not inside a longer one), case aside. */
function containsEmail(text: string, email: string): boolean {
  return new RegExp(`(?<![a-z0-9._%+-])${escapeRegExp(email)}(?![a-z0-9-]|\\.[a-z0-9])`, "i").test(text);
}

const matchesList = (local: string, list: readonly string[]) => list.includes(local) || list.includes(local.split(/[._-]/)[0]);

// ---------------------------------------------------------------------------------------------
// Mailbox kind
// ---------------------------------------------------------------------------------------------

export type ClassifyOptions = { knownDomains?: readonly KnownDomain[]; freeMailDomains?: readonly string[] };

/** True when a local part is the row's city: a branch's inbox ("mesa@"). */
const namesPlace = (local: string, city: string | null) => city !== null && local.replace(/[^a-z0-9]/g, "") === wordsOf(city).join("");

/** True when a local part is the company's name, or its first words: "acmebakery@". */
const namesCompanyInbox = (local: string, company: string) =>
  companyNames(company).some((name) => {
    const words = companyWords(name);
    return local.length >= 4 && words.some((_, index) => words.slice(0, index + 1).join("") === local.replace(/[^a-z0-9]/g, ""));
  });

/**
 * The kind of mailbox `email` is, from the address, the page text around it (`context`) and the
 * business. In this order:
 * 1. `unrelated`: on a domain that isn't the business's (when it has one) and isn't free mail
 *    (another organization's mailbox, T10), or a board or project local part.
 * 2. `named_person`: the local part is the person's name or initials, and the person's name or
 *    role is within `evidence.nearbyChars` of it.
 * 3. `corporate`: on the parent company's domain, or the text around it names a head office and
 *    not the row's city (T06).
 * 4. `department`, then `general`, by the local part.
 * 5. `other_named_person`: the local part is the name or initials of someone else named within
 *    `evidence.nearbyChars` (a colleague, T04).
 * 6. An inbox named after the company is `general`, and so is one named after the row's city (`next-best-option.ts` makes it the branch).
 *    Any other address is `unnamed`: nothing on the page says who reads it.
 * Never `private`: that depends on who published the address, so `checkEvidence()` decides it.
 */
export function classifyMailbox(email: string, context: string, business: DiscoveryInput, options: ClassifyOptions = {}): MailboxKind {
  const domains = businessDomains(business, options.knownDomains ?? []);
  const domain = registrableDomain(emailHost(email));
  const local = localPart(email);
  if (domains.size > 0 && !domains.has(domain) && !isFreeMail(email, options.freeMailDomains ?? FREE_MAIL_DOMAINS)) return "unrelated";
  if (matchesList(local, UNRELATED_LOCAL_PARTS)) return "unrelated";
  const near = nearbyText(context, email);
  if (looksLikePersonsAddress(email, business) && (personNear(near, business) || roleNear(near, business))) return "named_person";
  // With no city in the row there is no branch to tell the head office from.
  const corporateText = business.city !== null && CORPORATE_WORDS.some((words) => hasPhrase(context, words)) && !hasPhrase(context, business.city);
  if (domains.get(domain) === "parent" || corporateText) return "corporate";
  if (matchesList(local, DEPARTMENT_LOCAL_PARTS)) return "department";
  if (matchesList(local, GENERAL_LOCAL_PARTS)) return "general";
  if (looksLikeOtherPersonsAddress(email, near, business)) return "other_named_person";
  if (looksLikePersonsAddress(email, business)) return "unnamed";
  return namesPlace(local, business.city) || namesCompanyInbox(local, business.company) ? "general" : "unnamed";
}

// ---------------------------------------------------------------------------------------------
// The check
// ---------------------------------------------------------------------------------------------

/**
 * Accepts, leads, access-limits or rejects one email the AI reported on one page:
 * - **access_limited:** our fetch of the page failed (any `PAGE_FETCH_CODES` code). Never "not found".
 * - **rejected:** the page holds text aimed at an AI (and gets the injection note); the email is
 *   only in hidden text; it is a free-mail address on someone else's page (`private`, T09); or
 *   its mailbox is for something else (`unrelated`, T10).
 * - **lead:** the page doesn't show it (the AI or a snippet said so, T08); it is only written out
 *   in words; another site shows it but nothing ties it to the business; or it is the person's
 *   address but their name and role aren't near it.
 * - **accepted:** shown to visitors on the business's own domain or an approved alias (a
 *   free-mail address included), or on another site's page about the business (it names the
 *   company, or its address holds the business's domain, as an archived copy does) with the
 *   address on the business's own email domain; and, for the person's address, their name or
 *   role near it.
 * When the page doesn't show the address, an address in the person's name is `named_person`.
 */
export function checkEvidence(input: EvidenceCheckInput): EvidenceCheck {
  const { claim, page, business, knownDomains } = input;
  const freeMailDomains = input.freeMailDomains ?? FREE_MAIL_DOMAINS;
  const options = { knownDomains, freeMailDomains };
  // With no page text around it, an address in the person's name is still theirs: a lead for them, never accepted.
  const unseenKind = (): MailboxKind => {
    const kind = classifyMailbox(claim.email, "", business, options);
    return kind !== "unrelated" && looksLikePersonsAddress(claim.email, business) ? "named_person" : kind;
  };

  if (!page.ok) {
    return {
      verdict: "access_limited",
      reason: EVIDENCE_TEXT.accessLimited,
      mailboxKind: unseenKind(),
      party: sameBusinessDomain(claim.url, business, knownDomains) ? "first" : "third",
      proves: [],
      context: null,
      roleSeen: "not_shown",
      conflictNote: null,
    };
  }

  const party: EvidenceParty = sameBusinessDomain(page.finalUrl, business, knownDomains) ? "first" : "third";
  const { text, emails } = extractPageText(page.html, page.finalUrl);
  const notShown = (verdict: EvidenceVerdict, reason: string, conflictNote: string | null = null): EvidenceCheck => ({
    verdict,
    reason,
    mailboxKind: unseenKind(),
    party,
    proves: [],
    context: null,
    roleSeen: "not_shown",
    conflictNote,
  });

  if (findInjection(text) || findInjection(page.html)) {
    return notShown("rejected", EVIDENCE_TEXT.injection, EVIDENCE_TEXT.possibleInjection(page.finalUrl));
  }

  const wanted = claim.email.toLowerCase();
  const same = emails.filter((email) => email.value.toLowerCase() === wanted);
  const shown = same.filter((email) => COUNTED_FORMS.includes(email.foundAs));
  if (shown.length === 0) {
    if (same.length > 0) return notShown("lead", EVIDENCE_TEXT.writtenOut);
    if (containsEmail(text, claim.email)) return notShown("lead", EVIDENCE_TEXT.tooManyToCheck);
    if (containsEmail(page.html, claim.email)) return notShown("rejected", EVIDENCE_TEXT.hiddenOnly);
    return notShown("lead", EVIDENCE_TEXT.notOnPage);
  }

  if (party === "third" && emails.some((email) => isPlaceholder(email.value))) return notShown("rejected", EVIDENCE_TEXT.formatPage);

  // Where the page shows it more than once, the place nearest the person counts.
  const nearPerson = (context: string) => {
    const near = nearbyText(context, claim.email);
    return personNear(near, business) || roleNear(near, business);
  };
  const { context } = shown.find((email) => nearPerson(email.context)) ?? shown[0];
  const near = nearbyText(context, claim.email);
  const proves: EvidenceProof[] = ["address"];
  if (personNear(near, business)) proves.push("identity");
  if (roleNear(near, business)) proves.push("role");
  const onPage = (verdict: EvidenceVerdict, reason: string, mailboxKind: MailboxKind): EvidenceCheck => ({
    verdict,
    reason,
    mailboxKind,
    party,
    proves: verdict === "accepted" ? [...proves, "purpose"] : proves,
    context,
    roleSeen: roleSeenIn(near, business),
    conflictNote: null,
  });

  const kind = classifyMailbox(claim.email, context, business, options);
  if (isFreeMail(claim.email, freeMailDomains) && party === "third") return onPage("rejected", EVIDENCE_TEXT.privateFreeMail, "private");
  const domains = businessDomains(business, knownDomains);
  const emailDomain = registrableDomain(emailHost(claim.email));
  // Another domain that spells the company's name, on a page about the company: a lead, never more.
  // The sorting is done as if the domain were the company's, so the person's address is still theirs.
  if (kind === "unrelated" && !domains.has(emailDomain) && domainFitsCompany(emailDomain, business.company) && namesCompany(text, business)) {
    const asOwn = classifyMailbox(claim.email, context, business, { ...options, knownDomains: [...knownDomains, { domain: emailDomain, relation: "alternate" }] });
    if (asOwn !== "unrelated") {
      const theirs = asOwn === "unnamed" && looksLikePersonsAddress(claim.email, business);
      return onPage("lead", EVIDENCE_TEXT.otherDomain, theirs ? "named_person" : asOwn);
    }
  }
  if (kind === "unrelated") return onPage("rejected", EVIDENCE_TEXT.unrelated, kind);
  // With no website to compare with, the listing site's own address is still not the business's.
  if (party === "third" && !domains.has(emailDomain) && emailDomain === registrableDomain(hostOf(page.finalUrl) ?? "")) {
    return onPage("rejected", EVIDENCE_TEXT.unrelated, "unrelated");
  }
  const onBusinessEmailDomain = domains.has(registrableDomain(emailHost(claim.email)));
  const aboutBusiness = namesCompany(text, business) || urlNamesBusinessDomain(page.finalUrl, domains);
  if (party === "third" && !(onBusinessEmailDomain && aboutBusiness)) {
    // Sorted by the address alone, the person's own is still theirs: a lead for them.
    const theirs = kind === "unnamed" && onBusinessEmailDomain && looksLikePersonsAddress(claim.email, business);
    return onPage("lead", EVIDENCE_TEXT.notTied, theirs ? "named_person" : kind);
  }
  if (looksLikePersonsAddress(claim.email, business) && kind !== "named_person" && kind !== "other_named_person") {
    return onPage("lead", EVIDENCE_TEXT.personNotNearby, "named_person");
  }
  const reason =
    party === "third"
      ? EVIDENCE_TEXT.acceptedThirdParty
      : kind === "named_person"
        ? EVIDENCE_TEXT.acceptedNamed
        : kind === "other_named_person"
          ? EVIDENCE_TEXT.acceptedOtherNamed
          : EVIDENCE_TEXT.acceptedInbox;
  return onPage("accepted", reason, kind);
}

// ---------------------------------------------------------------------------------------------
// The label
// ---------------------------------------------------------------------------------------------

/** True when `publishedDate` is more than `evidence.historicalAfterDays` before `now`. "unknown" is never old. */
function isOld(publishedDate: string, now: string): boolean {
  if (publishedDate === "unknown") return false;
  const age = (Date.parse(now) - Date.parse(publishedDate)) / MS_PER_DAY;
  return age > limits.historicalAfterDays;
}

/** The `evidence.copyBlockWords` words either side of the address: two sources with the same block are copies. */
function copyBlock(context: string, email: string): string {
  const { start, end } = emailSpan(context, email);
  const before = wordsOf(withoutEmails(context.slice(0, start))).slice(-limits.copyBlockWords);
  const after = wordsOf(withoutEmails(context.slice(end))).slice(0, limits.copyBlockWords);
  return `${before.join(" ")}|${after.join(" ")}`;
}

/**
 * How many independent sources there are. Two sources are one when they are on the same site
 * (registrable domain), or share the same text block around the address (copied listings, T07).
 */
function independentCount(email: string, sources: readonly LabelSource[]): number {
  const group = sources.map((_, index) => index);
  const root = (index: number): number => (group[index] === index ? index : root(group[index]));
  const keys = sources.map((source) => ({ site: registrableDomain(hostOf(source.url) ?? source.url), block: copyBlock(source.context, email) }));
  for (let a = 0; a < sources.length; a++) {
    for (let b = a + 1; b < sources.length; b++) {
      if (keys[a].site === keys[b].site || keys[a].block === keys[b].block) group[root(b)] = root(a);
    }
  }
  return new Set(sources.map((_, index) => root(index))).size;
}

/**
 * The evidence label of one address, from its accepted sources, by fixed rules in this order:
 * 1. `conflicting_unresolved`: a source gives the person another role than the row's (T13).
 * 2. `historical`: every source is older than `evidence.historicalAfterDays`, or from an archive.
 * 3. `officially_published`: a current source on the business's own domain.
 * 4. `independently_corroborated`: two or more current, independent third-party sources
 *    (copied listings and pages of one site count once, T07).
 * 5. `published_not_fully_corroborated`: otherwise.
 */
export function labelFor({ email, sources, now }: { email: string; sources: readonly [LabelSource, ...LabelSource[]]; now: string }): EvidenceLabel {
  if (sources.some((source) => source.roleSeen === "differs")) return "conflicting_unresolved";
  const current = sources.filter((source) => !isArchive(source.url, source.party) && !isOld(source.publishedDate, now));
  if (current.length === 0) return "historical";
  if (current.some((source) => source.party === "first")) return "officially_published";
  return independentCount(email, current) >= 2 ? "independently_corroborated" : "published_not_fully_corroborated";
}
