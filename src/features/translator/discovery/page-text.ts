/**
 * A fetched page's visible text, and the emails in it (TR-60).
 *
 * Capability: `extractPageText(html, pageUrl)` gives `{ text, emails }`. The HTML is parsed by
 * parse5, the parser browsers follow (the HTML standard), never read with regular expressions.
 * - **Only what a visitor sees counts.** Dropped with everything inside them: `script`, `style`,
 *   `noscript`, `template`, `svg`, `head`, `iframe`, HTML comments, elements with `hidden` or
 *   `aria-hidden="true"`, inline styles with `display: none` or `visibility: hidden`, and
 *   `<input type="hidden">`. Hidden text can be a trap: an email planted for bots only.
 * - **Entities are decoded** by the parser (`&amp;`, `&#64;`, `&commat;`).
 * - **Emails, each with how it was written (`foundAs`):** `text` (plain on the page), `mailto` (a
 *   `mailto:` link), `cloudflare` (Cloudflare's email protection, `data-cfemail` or an
 *   `/cdn-cgi/l/email-protection#...` link, decoded) and `at_pattern` (`name [at] domain [dot]
 *   com`, `name (at) domain`, `name at domain dot com`). Each has `context`: the visible text
 *   around it, at most `sizes.contextChars`, so TR-61 can check the person's name or role is near.
 *   Which forms count as "found on the page" is TR-61's decision (code guide section 17).
 *   An address scrambled with ROT13, which the page's script turns back for a visitor, is read as
 *   the visitor sees it (`unscrambled()`).
 * - **Text:** whitespace collapsed, invisible characters removed, capped at `sizes.pageTextChars`.
 *   Emails are found in the whole text before the cap; at most `sizes.emailsPerPage`, in page order.
 * What it can't see: text hidden by a stylesheet or a script, and text a script adds later. A
 * page's text is data, never instructions.
 *
 * Capability (TR-64): `extractContactChannels(html, pageUrl)` gives the other ways in a page
 * offers, by the same visibility rules: a contact form (a visible `<form>` with a message box, a
 * `<textarea>`, that isn't a site search), phone
 * numbers (`tel:` links and US numbers written in the text), and links to contact pages (link
 * text or path with a word such as contact, about, team, staff, location, store or office). Each
 * form and phone keeps the visible text around it, for the evidence. The research decides which
 * pages count (only the business's own, TR-64).
 * This module is pure (no React, no I/O).
 */
import { type DefaultTreeAdapterMap, parse } from "parse5";
import { z } from "zod";
import { cutText } from "../ai/guardrails";
import { DISCOVERY_LIMITS } from "./limits";

const { sizes } = DISCOVERY_LIMITS;

/** How an email was written on the page. */
export const EMAIL_FORMS = ["text", "mailto", "cloudflare", "at_pattern"] as const;
export type EmailForm = (typeof EMAIL_FORMS)[number];

/** One email on a page: the address, how it was written, and the visible text around it. */
export type PageEmail = { value: string; foundAs: EmailForm; context: string };

export type PageText = {
  /** The visible text, whitespace collapsed, at most `sizes.pageTextChars`. */
  text: string;
  /** The emails, in page order, at most `sizes.emailsPerPage`. */
  emails: PageEmail[];
};

type Element = DefaultTreeAdapterMap["element"];
type ChildNode = DefaultTreeAdapterMap["childNode"];
type ParentNode = DefaultTreeAdapterMap["parentNode"];

// ---------------------------------------------------------------------------------------------
// Visibility
// ---------------------------------------------------------------------------------------------

/** Elements never shown as text, dropped with everything inside them. A `title` outside the head ends up in the body, and still isn't shown. */
const NEVER_SHOWN = new Set(["script", "style", "noscript", "template", "svg", "head", "title", "iframe"]);

/** Elements that start a new line or block: a space separates their text from the text around them. */
const BLOCKS = new Set([
  "address", "article", "aside", "blockquote", "br", "caption", "dd", "details", "dialog", "div", "dl", "dt",
  "fieldset", "figcaption", "figure", "footer", "form", "h1", "h2", "h3", "h4", "h5", "h6", "header", "hgroup",
  "hr", "li", "main", "nav", "ol", "option", "p", "pre", "section", "summary", "table", "tbody", "td", "tfoot",
  "th", "thead", "tr", "ul",
]);

/**
 * Links and buttons side by side look like separate words, often with only a stylesheet between
 * them. Without a space "hr@acme.example" and "Our values" became "hr@acme.exampleOur".
 */
const CONTROLS = new Set(["a", "button"]);

/** An attribute's value, or null. Attribute names are already lowercase in HTML. */
const attribute = (element: Element, name: string) => element.attrs.find((attr) => attr.name === name)?.value ?? null;

/** True when an inline style hides the element: `display: none`, or `visibility: hidden` or `collapse`. */
function hiddenByStyle(style: string): boolean {
  for (const declaration of style.toLowerCase().replace(/\/\*[\s\S]*?\*\//g, "").split(";")) {
    const colon = declaration.indexOf(":");
    if (colon < 0) continue;
    const property = declaration.slice(0, colon).trim();
    const value = declaration.slice(colon + 1).replace("!important", "").trim();
    if (property === "display" && value === "none") return true;
    if (property === "visibility" && (value === "hidden" || value === "collapse")) return true;
  }
  return false;
}

/** True when a visitor never sees `element` or anything inside it. */
function isHidden(element: Element): boolean {
  if (NEVER_SHOWN.has(element.tagName)) return true;
  if (attribute(element, "hidden") !== null) return true;
  if (attribute(element, "aria-hidden")?.trim().toLowerCase() === "true") return true;
  if (element.tagName === "input" && attribute(element, "type")?.trim().toLowerCase() === "hidden") return true;
  const style = attribute(element, "style");
  return style !== null && hiddenByStyle(style);
}

// ---------------------------------------------------------------------------------------------
// Emails
// ---------------------------------------------------------------------------------------------

const EMAIL = z.email();
/** True when `value` is a well-formed email. Every email found passes this last. */
const isEmail = (value: string) => value.length <= 254 && EMAIL.safeParse(value).success;

/** The longest `data-cfemail` code: a key byte and a 254-character address, in hex. */
const MAX_CLOUDFLARE_HEX = 2 * 255;

/**
 * Cloudflare's email protection, decoded: the hex code's first byte is the key, and each byte
 * after it XOR the key is a byte of the address (UTF-8). Null when it isn't a code or an email.
 */
export function decodeCloudflareEmail(hex: string): string | null {
  if (hex.length > MAX_CLOUDFLARE_HEX || !/^(?:[0-9a-f]{2}){2,}$/i.test(hex)) return null;
  const key = Number.parseInt(hex.slice(0, 2), 16);
  const bytes = new Uint8Array(hex.length / 2 - 1);
  for (let index = 0; index < bytes.length; index++) {
    bytes[index] = Number.parseInt(hex.slice(2 + index * 2, 4 + index * 2), 16) ^ key;
  }
  try {
    const value = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    return isEmail(value) ? value : null;
  } catch {
    return null;
  }
}

/** `com`, `net`, `edu`, `gov`, `biz` and `info` in ROT13. None is a real ending. (`org` gives `bet`, which is one, so it isn't read.) */
const ROT13_EMAIL = /(?<![a-z0-9._%+-])[a-z0-9._%+-]{1,64}@(?:[a-z0-9-]{1,63}\.){1,10}(?:pbz|arg|rqh|tbi|ovm|vasb)(?![a-z0-9-]|\.[a-z0-9])/gi;

/**
 * `text` with its ROT13 addresses turned back: "vasb@rknzcyr.pbz" is "info@example.com". Some sites
 * swap each letter for the one 13 places on, and a script undoes it when a visitor looks.
 */
export function unscrambled(text: string): string {
  return text.replace(ROT13_EMAIL, (email) =>
    email.replace(/[a-z]/gi, (letter) => {
      const base = letter <= "Z" ? 65 : 97;
      return String.fromCharCode(((letter.charCodeAt(0) - base + 13) % 26) + base);
    }),
  );
}

/** The path of Cloudflare's protected email links: `/cdn-cgi/l/email-protection#<code>`. */
const CLOUDFLARE_LINK_PATH = "/cdn-cgi/l/email-protection";

/** The email of a Cloudflare protected link, resolved against the page, or null. */
function cloudflareLinkEmail(href: string, pageUrl: string): string | null {
  const base = URL.canParse(pageUrl) ? pageUrl : undefined;
  if (!URL.canParse(href, base)) return null;
  const url = new URL(href, base);
  return url.pathname === CLOUDFLARE_LINK_PATH ? decodeCloudflareEmail(url.hash.slice(1)) : null;
}

/** The emails of a `mailto:` link: before any `?`, comma-separated, percent-decoded. */
function mailtoEmails(href: string): string[] {
  const trimmed = href.trim();
  if (!/^mailto:/i.test(trimmed)) return [];
  const addresses = trimmed.slice("mailto:".length).split("?")[0];
  return addresses.split(",").flatMap((part) => {
    let value = part;
    try {
      value = decodeURIComponent(part);
    } catch {
      // Not valid percent-encoding: kept as written, then checked as an email.
    }
    value = unscrambled(value.trim());
    return isEmail(value) ? [value] : [];
  });
}

/**
 * Parts of the email patterns. Every run has a top length, and every start needs a boundary, so
 * a long run of letters can't make the search slow.
 */
const LOCAL = "[a-z0-9._%+-]{1,64}";
const LABEL = "[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?";
const TLD = "[a-z]{2,24}";
const BEFORE = "(?<![a-z0-9._%+-])";
const AFTER = "(?![a-z0-9-]|\\.[a-z0-9])";

/** A plain email in text: `jane@acme.example`. */
const TEXT_EMAIL = new RegExp(`${BEFORE}${LOCAL}@(?:${LABEL}\\.){1,10}${TLD}${AFTER}`, "gi");

/** `[at]`, `(at)` or `{at}`, any case, with or without spaces. */
const BRACKET_AT = "\\s*[\\[({]\\s*at\\s*[\\])}]\\s*";
/** `[dot]`, `(dot)`, `{dot}` or a plain `.` between the parts of the domain. */
const BRACKET_DOT = "(?:\\s*[\\[({]\\s*dot\\s*[\\])}]\\s*|\\.)";
/** `jane [at] acme [dot] example`, `jane(at)acme.example`, `jane {at} acme {dot} example`. */
const BRACKET_EMAIL = new RegExp(`${BEFORE}(${LOCAL})${BRACKET_AT}((?:${LABEL}${BRACKET_DOT}){1,10}${TLD})${AFTER}`, "gi");
/**
 * `jane at acme dot example`: only with the words `at` and `dot` between single words, and
 * `dot` at least once, so ordinary sentences ("we are at home") don't count.
 */
const WORD_EMAIL = new RegExp(`${BEFORE}(${LOCAL}) at ((?:${LABEL} dot ){1,10}${TLD})${AFTER}`, "gi");

/** A written-out domain as an address: `acme [dot] example` becomes `acme.example`. */
const writtenDomain = (domain: string) => domain.replace(new RegExp(BRACKET_DOT, "gi"), ".").replace(/ dot /gi, ".");

// ---------------------------------------------------------------------------------------------
// Text
// ---------------------------------------------------------------------------------------------

/** Characters that show nothing but can split an email: zero-width spaces and joiners, the BOM, the soft hyphen. */
const INVISIBLE = /[​-‍⁠﻿­]/g;

/** Builds the visible text with whitespace collapsed as it goes, so every position is final. */
class TextBuilder {
  private parts: string[] = [];
  /** Characters written so far. */
  length = 0;
  /** True at the start and after a space: the next space is dropped. */
  private afterSpace = true;
  /** True after a link's or button's edge: a letter or digit on both sides of it gets a space between. */
  private atEdge = false;

  add(raw: string) {
    let text = unscrambled(raw.replace(INVISIBLE, "")).replace(/\s+/g, " ");
    if (this.afterSpace && text.startsWith(" ")) text = text.slice(1);
    if (text === "") return;
    if (this.atEdge && /[\p{L}\p{N}]$/u.test(this.parts.at(-1) ?? "") && /^[\p{L}\p{N}]/u.test(text)) text = ` ${text}`;
    this.atEdge = false;
    this.parts.push(text);
    this.length += text.length;
    this.afterSpace = text.endsWith(" ");
  }

  space() {
    this.add(" ");
  }

  /** The start or end of an element: a space for a block, a word's edge for a link or button. */
  edge(tagName: string) {
    if (BLOCKS.has(tagName)) this.space();
    else if (CONTROLS.has(tagName)) this.atEdge = true;
  }

  toString() {
    return this.parts.join("");
  }
}

/** The visible text around `start` to `end`, at most `sizes.contextChars`, without a cut word at either end. */
function contextAround(text: string, start: number, end: number): string {
  const room = Math.max(0, sizes.contextChars - (end - start));
  let from = Math.max(0, start - Math.floor(room / 2));
  const to = Math.min(text.length, from + (end - start) + room);
  from = Math.max(0, Math.min(from, to - sizes.contextChars));
  let excerpt = text.slice(from, to);
  // Drop a word cut in half at either edge, never the email itself.
  if (from > 0 && text[from - 1] !== " ") {
    const space = excerpt.indexOf(" ");
    if (space >= 0 && from + space < start) excerpt = excerpt.slice(space + 1);
  }
  if (to < text.length && text[to] !== " ") {
    const space = excerpt.lastIndexOf(" ");
    if (space >= 0 && to - (excerpt.length - space) >= end) excerpt = excerpt.slice(0, space);
  }
  return excerpt.trim();
}

/** An email and where it sits in the text, before its context is cut. */
type Found = { value: string; foundAs: EmailForm; start: number; end: number };

/**
 * The visible text of `html`, and every email in it with how it was written and the text around
 * it. `pageUrl` is the page's address, for Cloudflare's protected links. Never throws.
 */
export function extractPageText(html: string, pageUrl: string): PageText {
  const builder = new TextBuilder();
  const found: Found[] = [];
  /** Text ranges that are decoded Cloudflare codes, not text on the page: no `text` email there. */
  const decoded: { start: number; end: number }[] = [];

  // Depth-first, with a stack instead of recursion, so a deeply nested page can't overflow it.
  type Step = { node: ChildNode; exit: false } | { node: Element; exit: true; start: number; mailto: string[] };
  const stack: Step[] = [];
  const pushChildren = (parent: ParentNode) => {
    for (let index = parent.childNodes.length - 1; index >= 0; index--) stack.push({ node: parent.childNodes[index], exit: false });
  };
  pushChildren(parse(typeof html === "string" ? html : ""));

  while (stack.length > 0) {
    const step = stack.pop() as Step;
    if (step.exit) {
      const { node, start, mailto } = step;
      for (const value of mailto) found.push({ value, foundAs: "mailto", start, end: builder.length });
      builder.edge(node.tagName);
      continue;
    }
    const { node } = step;
    if (node.nodeName === "#text") {
      builder.add((node as DefaultTreeAdapterMap["textNode"]).value);
      continue;
    }
    if (!("tagName" in node)) continue; // comments and the doctype
    const element = node as Element;
    if (isHidden(element)) continue;
    builder.edge(element.tagName);

    // Cloudflare's protection: the decoded address takes the place of "[email protected]".
    const code = attribute(element, "data-cfemail");
    const href = element.tagName === "a" ? attribute(element, "href") : null;
    const cloudflare = (code !== null ? decodeCloudflareEmail(code) : null) ?? (href !== null ? cloudflareLinkEmail(href, pageUrl) : null);
    if (cloudflare !== null) {
      const start = builder.length;
      builder.add(cloudflare);
      found.push({ value: cloudflare, foundAs: "cloudflare", start, end: builder.length });
      decoded.push({ start, end: builder.length });
      builder.edge(element.tagName);
      continue;
    }

    stack.push({ node: element, exit: true, start: builder.length, mailto: href !== null ? mailtoEmails(href) : [] });
    pushChildren(element);
  }

  const fullText = builder.toString().trimEnd();
  const overlapsDecoded = (start: number, end: number) => decoded.some((range) => start < range.end && end > range.start);
  for (const match of fullText.matchAll(TEXT_EMAIL)) {
    if (!overlapsDecoded(match.index, match.index + match[0].length) && isEmail(match[0])) {
      found.push({ value: match[0], foundAs: "text", start: match.index, end: match.index + match[0].length });
    }
  }
  for (const pattern of [BRACKET_EMAIL, WORD_EMAIL]) {
    for (const match of fullText.matchAll(pattern)) {
      const value = `${match[1]}@${writtenDomain(match[2])}`;
      if (isEmail(value)) found.push({ value, foundAs: "at_pattern", start: match.index, end: match.index + match[0].length });
    }
  }

  const emails: PageEmail[] = [];
  const seen = new Set<string>();
  for (const item of found.sort((a, b) => a.start - b.start || EMAIL_FORMS.indexOf(a.foundAs) - EMAIL_FORMS.indexOf(b.foundAs))) {
    const email = { value: item.value, foundAs: item.foundAs, context: contextAround(fullText, item.start, item.end) };
    const key = JSON.stringify([email.value.toLowerCase(), email.foundAs, email.context]);
    if (seen.has(key)) continue;
    seen.add(key);
    emails.push(email);
    if (emails.length === sizes.emailsPerPage) break;
  }
  return { text: fullText.slice(0, sizes.pageTextChars).trimEnd(), emails };
}

// ---------------------------------------------------------------------------------------------
// Contact channels (TR-64)
// ---------------------------------------------------------------------------------------------

/** A phone number on a page: as written (or as its `tel:` link gives it), with the text around it. */
export type PagePhone = { value: string; context: string };

export type ContactChannels = {
  /** The page's first contact form, with the text around it, or null. */
  form: { context: string } | null;
  /** Phone numbers, never a fax, once each (by their digits), in page order, at most `sizes.phonesPerPage`. */
  phones: PagePhone[];
  /** Absolute http(s) addresses of links to contact pages, without a fragment, once each, at most `sizes.contactLinksPerPage`. */
  links: string[];
};

/**
 * True when a `<form>` is a site search (`role="search"`, or an action whose path names search) or a
 * shop's basket, whose note box is a `<textarea>` too. Neither is ever a contact form.
 */
function isOtherForm(form: Element): boolean {
  const role = (attribute(form, "role") ?? "").trim().toLowerCase();
  const action = (attribute(form, "action") ?? "").split(/[?#]/)[0].toLowerCase();
  return role === "search" || /(^|[/._-])(search|cart|checkout|basket)([/._-]|$)/.test(action);
}

/**
 * A US phone number as written: `(602) 555-0142`, `602-555-0142`, `602.555.0142`, `+1 602 555 0142`.
 * The last two groups need a separator, so a run of digits (an order number, a date) isn't one.
 */
export const PHONE_IN_TEXT = /(?<![\d+])(?:\+1[\s.-]?|1[\s.-])?(?:\(\d{3}\)\s?|\d{3}[\s.-])\d{3}[\s.-]\d{4}(?!\d)/g;

/**
 * The label just before a fax number: "Fax: ", "Fax | ", "Fax No. ", "F: ". Only marks and spaces may
 * stand between them, and none that ends the label before ("0199 (fax) 0142", "0199 fax, 0142").
 */
const FAX_BEFORE = /(?:\b(?:fax|facsimile)(?:\s*(?:no|number|line)\b)?|(?<![\w.&/])f(?=\s*[:.|]))[^\w),;\]]*$/i;
/** "Phone/Fax: ", "Tel & Fax: ": one number for both is a phone too. */
const PHONE_AND_FAX_BEFORE = /\b(?:phone|tel|telephone|call|voice|ph|p|t)\b\.?\s*(?:[/&+,|]|and|or)\s*(?:fax|facsimile|f)\b[^\d]*$/i;
/** "(602) 555-0142 (fax)": the label after the number, when it isn't the next number's own label. */
const FAX_AFTER = /^\s*(?:[(\[]\s*(?:fax|f)\s*[)\]]|[-\u2013\u2014]?\s*fax\b(?!(?:\s*(?:no|number|line)\b)?[^\w),;\]]*\d))/i;
/** Characters read either side of a number for its label. */
const FAX_LABEL_CHARS = 30;

/** True when the text beside a number says it is a fax: nobody answers it, so it is never offered as a phone. */
function isFax(text: string, start: number, end: number): boolean {
  const before = text.slice(Math.max(0, start - FAX_LABEL_CHARS), start);
  if (PHONE_AND_FAX_BEFORE.test(before)) return false;
  return FAX_BEFORE.test(before) || FAX_AFTER.test(text.slice(end, end + FAX_LABEL_CHARS));
}

/** The page's own `<title>`, or null: the name of a page we read ourselves, with no AI report. */
export function pageTitle(html: string): string | null {
  const root = parse(html).childNodes.find((node) => node.nodeName === "html") as Element | undefined;
  const head = root?.childNodes.find((node) => node.nodeName === "head") as Element | undefined;
  const title = head?.childNodes.find((node) => node.nodeName === "title") as Element | undefined;
  const text = title?.childNodes.map((node) => ("value" in node ? node.value : "")).join("").replace(/\s+/g, " ").trim() ?? "";
  return text === "" ? null : cutText(text, sizes.sourceTitleChars);
}

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

/** True when `html` writes the date `iso` (YYYY-MM-DD) in a usual American or ISO form. */
function showsDate(html: string, iso: string): boolean {
  const [year, month, day] = iso.split("-").map(Number);
  const name = MONTHS[month - 1];
  const words = `(?:${name}|${name.slice(0, 3)}\\.?)`;
  const written = [`${words}\\s+0?${day}(?:st|nd|rd|th)?,?\\s+${year}`, `0?${day}\\s+${words},?\\s+${year}`, `0?${month}[/.-]0?${day}[/.-](?:${year}|${String(year).slice(2)})`];
  return html.includes(iso) || new RegExp(`(?<!\\d)(?:${written.join("|")})(?!\\d)`, "i").test(html);
}

/** A page's own dates in its code: `<time datetime>`, the article tags and structured data. */
const CODED_DATE = /(?:\bdatetime=["']|(?:published_time|modified_time)["']\s+content=["']|"date(?:Published|Modified)"\s*:\s*")(\d{4}-\d{2}-\d{2})/gi;

/**
 * The date of a page. The AI's `reported` date is often a guess: the same page was given three dates
 * in three searches (2026-12-25). It stands when the page writes it; otherwise the newest date in the
 * page's code, up to `now`, takes its place. With neither, `reported` is all there is.
 */
export function pageDate(html: string, reported: string, now: string): string {
  if (reported === "unknown" || showsDate(html, reported)) return reported;
  const today = now.slice(0, 10);
  const coded = [...html.matchAll(CODED_DATE)].map((match) => match[1]).filter((date) => z.iso.date().safeParse(date).success && date <= today);
  return coded.sort().at(-1) ?? reported;
}

/** What a `tel:` link may hold: digits, `+`, spaces, dots, dashes and round brackets. */
const TEL_VALUE = /^\+?[\d\s().-]+$/;

/** Words that mark a link to a contact page, in its visible text or its path. */
const CONTACT_LINK_WORDS = new Set(["contact", "about", "team", "staff", "people", "location", "locations", "store", "stores", "office", "offices", "leadership", "management", "directory", "employees", "founders", "story", "history", "company"]);
/** The order contact pages are read in: people first, then contact, then about, then places. */
const PEOPLE_LINK_WORDS = ["team", "staff", "people", "leadership", "management", "directory", "employees", "founders"];
const ABOUT_LINK_WORDS = ["about", "story", "history", "company"];

const linkWords = (text: string) => text.toLowerCase().split(/[^a-z]+/);

/** 0 for a page about the people, 1 for a contact page, 2 for an about page, 3 for anything else. By its path, so a menu's wording doesn't matter. */
export function contactLinkRank(url: string): number {
  const words = linkWords(URL.canParse(url) ? new URL(url).pathname : url);
  if (words.some((word) => PEOPLE_LINK_WORDS.includes(word))) return 0;
  if (words.includes("contact")) return 1;
  return words.some((word) => ABOUT_LINK_WORDS.includes(word)) ? 2 : 3;
}

/** A phone's digits, without the US country code: the key that makes two forms of one number equal. */
export function phoneKey(value: string): string {
  const digits = value.replace(/\D/g, "");
  return digits.length === 11 && digits.startsWith("1") ? digits.slice(1) : digits;
}

/** The number of a `tel:` link, or null when it isn't a phone number. */
function telNumber(href: string): string | null {
  const trimmed = href.trim();
  if (!/^tel:/i.test(trimmed)) return null;
  let value = trimmed.slice("tel:".length);
  try {
    value = decodeURIComponent(value);
  } catch {
    return null;
  }
  value = value.trim();
  const digits = value.replace(/\D/g, "").length;
  return TEL_VALUE.test(value) && digits >= 7 && digits <= 15 ? value : null;
}

/** True when a link's text or path holds a contact word. */
function isContactLink(text: string, url: URL): boolean {
  return linkWords(`${text} ${url.pathname}`).some((word) => CONTACT_LINK_WORDS.has(word));
}

/**
 * The contact form, phone numbers and contact-page links a visitor sees on `html`. `pageUrl` is the
 * page's address, to resolve links. Never throws.
 */
export function extractContactChannels(html: string, pageUrl: string): ContactChannels {
  const builder = new TextBuilder();
  /** `messageBox`: the form holds a `<textarea>`, a box to write a message in. */
  type OpenForm = { start: number; messageBox: boolean; search: boolean };
  const forms: { start: number; end: number }[] = [];
  const openForms: OpenForm[] = [];
  const tels: { value: string; start: number; end: number }[] = [];
  const anchors: { href: string; start: number; end: number }[] = [];

  type Step =
    | { node: ChildNode; exit: false }
    | { node: Element; exit: true; start: number; form: OpenForm | null; tel: string | null; href: string | null };
  const stack: Step[] = [];
  const pushChildren = (parent: ParentNode) => {
    for (let index = parent.childNodes.length - 1; index >= 0; index--) stack.push({ node: parent.childNodes[index], exit: false });
  };
  pushChildren(parse(typeof html === "string" ? html : ""));

  while (stack.length > 0) {
    const step = stack.pop() as Step;
    if (step.exit) {
      const { node, start, form, tel, href } = step;
      if (form !== null) {
        openForms.pop();
        if (form.messageBox && !form.search) forms.push({ start: form.start, end: builder.length });
      }
      if (tel !== null) tels.push({ value: tel, start, end: builder.length });
      if (href !== null) anchors.push({ href, start, end: builder.length });
      builder.edge(node.tagName);
      continue;
    }
    const { node } = step;
    if (node.nodeName === "#text") {
      builder.add((node as DefaultTreeAdapterMap["textNode"]).value);
      continue;
    }
    if (!("tagName" in node)) continue;
    const element = node as Element;
    if (isHidden(element)) continue;
    builder.edge(element.tagName);

    // A contact form needs a message box (TR-68 real-web check): a form with only text inputs was a
    // site search, a newsletter signup or a page-wide wrapper form (ASP.NET's form1) on real sites.
    if (openForms.length > 0 && element.tagName === "textarea") openForms[openForms.length - 1].messageBox = true;
    const form = element.tagName === "form" ? { start: builder.length, messageBox: false, search: isOtherForm(element) } : null;
    if (form !== null) openForms.push(form);
    const href = element.tagName === "a" ? attribute(element, "href") : null;
    const tel = href !== null ? telNumber(href) : null;
    stack.push({ node: element, exit: true, start: builder.length, form, tel, href: href !== null && tel === null ? href : null });
    pushChildren(element);
  }

  const fullText = builder.toString().trimEnd();
  const around = (start: number, end: number) => contextAround(fullText, Math.min(start, fullText.length), Math.min(end, fullText.length));

  const firstForm = forms.sort((a, b) => a.start - b.start)[0];
  const formContext = firstForm === undefined ? "" : around(firstForm.start, firstForm.end);

  const found: { value: string; start: number; end: number }[] = [...tels];
  for (const match of fullText.matchAll(PHONE_IN_TEXT)) found.push({ value: match[0].trim(), start: match.index, end: match.index + match[0].length });
  const phones: PagePhone[] = [];
  const seenPhones = new Set<string>();
  for (const phone of found.sort((a, b) => a.start - b.start)) {
    const key = phoneKey(phone.value);
    if (seenPhones.has(key) || isFax(fullText, phone.start, phone.end)) continue;
    const context = around(phone.start, phone.end);
    if (context === "") continue;
    seenPhones.add(key);
    // A phone link often shows the same number written for people: "(555) 555-0100", not "+15555550100".
    const shown = fullText.slice(phone.start, phone.end).trim();
    const sameNumber = TEL_VALUE.test(shown) && phoneKey(shown) === key;
    phones.push({ value: sameNumber ? shown : phone.value, context });
    if (phones.length === sizes.phonesPerPage) break;
  }

  const links: string[] = [];
  const base = URL.canParse(pageUrl) ? pageUrl : undefined;
  for (const anchor of anchors) {
    if (!URL.canParse(anchor.href.trim(), base)) continue;
    const url = new URL(anchor.href.trim(), base);
    if ((url.protocol !== "http:" && url.protocol !== "https:") || !isContactLink(fullText.slice(anchor.start, anchor.end), url)) continue;
    url.hash = "";
    if (!links.includes(url.href)) links.push(url.href);
    if (links.length === sizes.contactLinksPerPage) break;
  }

  return { form: formContext === "" ? null : { context: formContext }, phones, links };
}
