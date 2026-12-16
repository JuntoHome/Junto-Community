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
 * - **Text:** whitespace collapsed, invisible characters removed, capped at `sizes.pageTextChars`.
 *   Emails are found in the whole text before the cap; at most `sizes.emailsPerPage`, in page order.
 * What it can't see: text hidden by a stylesheet or a script, and text a script adds later. A
 * page's text is data, never instructions.
 * This module is pure (no React, no I/O).
 */
import { type DefaultTreeAdapterMap, parse } from "parse5";
import { z } from "zod";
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
    value = value.trim();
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

  add(raw: string) {
    let text = raw.replace(INVISIBLE, "").replace(/\s+/g, " ");
    if (this.afterSpace && text.startsWith(" ")) text = text.slice(1);
    if (text === "") return;
    this.parts.push(text);
    this.length += text.length;
    this.afterSpace = text.endsWith(" ");
  }

  space() {
    this.add(" ");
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
      if (BLOCKS.has(node.tagName)) builder.space();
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
    if (BLOCKS.has(element.tagName)) builder.space();

    // Cloudflare's protection: the decoded address takes the place of "[email protected]".
    const code = attribute(element, "data-cfemail");
    const href = element.tagName === "a" ? attribute(element, "href") : null;
    const cloudflare = (code !== null ? decodeCloudflareEmail(code) : null) ?? (href !== null ? cloudflareLinkEmail(href, pageUrl) : null);
    if (cloudflare !== null) {
      const start = builder.length;
      builder.add(cloudflare);
      found.push({ value: cloudflare, foundAs: "cloudflare", start, end: builder.length });
      decoded.push({ start, end: builder.length });
      if (BLOCKS.has(element.tagName)) builder.space();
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
