import Link from "next/link";
import { Fragment, type ReactNode } from "react";
import type { RichText as RichTextValue } from "@/lib/content/types";

const TOKEN = /(\*\*[^*]+\*\*|\*[^*]+\*|\[[^\]]+\]\([^)\s]+\))/g;

type InlineOptions = {
  /** Open web links to other sites in a new tab, marked with ↗ and announced to screen readers. */
  externalLinksInNewTab?: boolean;
};

function renderInline(text: string, { externalLinksInNewTab = false }: InlineOptions = {}): ReactNode[] {
  return text.split(TOKEN).map((part, i) => {
    if (part.startsWith("**") && part.endsWith("**")) {
      return <strong key={i}>{part.slice(2, -2)}</strong>;
    }
    if (part.startsWith("*") && part.endsWith("*") && part.length > 2) {
      return <em key={i}>{part.slice(1, -1)}</em>;
    }
    const link = /^\[([^\]]+)\]\(([^)\s]+)\)$/.exec(part);
    if (link) {
      const [, label, href] = link;
      if (href.startsWith("/") && !href.startsWith("//")) {
        return (
          <Link key={i} href={href} className="font-semibold">
            {label}
          </Link>
        );
      }
      // Only web, email and phone links. Text can come from the CMS, so anything else
      // (javascript:, data:, ...) is shown as plain text.
      if (externalLinksInNewTab && /^https?:\/\//i.test(href)) {
        return (
          <a
            key={i}
            href={href}
            target="_blank"
            rel="noopener noreferrer"
            className="font-semibold underline underline-offset-2"
          >
            {label}
            <span aria-hidden="true"> ↗</span>
            <span className="sr-only"> (opens in a new tab)</span>
          </a>
        );
      }
      if (/^(https?:\/\/|mailto:|tel:)/i.test(href)) {
        return (
          <a key={i} href={href} className="font-semibold">
            {label}
          </a>
        );
      }
      return label;
    }
    return part;
  });
}

/** Renders one line of inline rich text (`*em*`, `**strong**`, `[label](href)`) without a wrapper. */
export function RichText({ value }: { value: RichTextValue }) {
  return <>{renderInline(value)}</>;
}

/**
 * Renders a list of blocks. A block starting with `## ` becomes a subhead,
 * `> ` a pull quote, consecutive `- ` blocks a bulleted list, and anything
 * else a paragraph.
 */
export function RichTextBlocks({
  blocks,
  paragraphClassName,
  headingClassName = "font-serif text-2xl font-bold text-navy md:text-3xl",
  quoteClassName = "border-l-4 border-gold py-1 pl-5 font-serif text-xl leading-snug font-bold text-navy md:text-2xl",
  listClassName = "flex list-disc flex-col gap-2.5 pl-6 marker:text-gold",
  externalLinksInNewTab = false,
}: {
  blocks: RichTextValue[];
  paragraphClassName?: string;
  headingClassName?: string;
  quoteClassName?: string;
  listClassName?: string;
  /** Open web links to other sites in a new tab (the Library Intelligence page does this for every outside link). */
  externalLinksInNewTab?: boolean;
}) {
  const inline = { externalLinksInNewTab };
  // Group consecutive "- " blocks so each run renders as one list.
  const groups: Array<{ list: string[] } | { block: string }> = [];
  for (const block of blocks) {
    const last = groups[groups.length - 1];
    if (block.startsWith("- ")) {
      if (last && "list" in last) last.list.push(block.slice(2));
      else groups.push({ list: [block.slice(2)] });
    } else {
      groups.push({ block });
    }
  }

  return (
    <>
      {groups.map((group, i) => {
        if ("list" in group) {
          return (
            <ul key={i} className={listClassName}>
              {group.list.map((item, j) => (
                <li key={j}>{renderInline(item, inline)}</li>
              ))}
            </ul>
          );
        }
        const { block } = group;
        if (block.startsWith("## ")) {
          return (
            <h2 key={i} className={headingClassName}>
              {renderInline(block.slice(3), inline)}
            </h2>
          );
        }
        if (block.startsWith("> ")) {
          return (
            <blockquote key={i} className={quoteClassName}>
              {block
                .slice(2)
                .split("\n")
                .map((line, j) => (
                  <Fragment key={j}>
                    {j > 0 && <br />}
                    {renderInline(line, inline)}
                  </Fragment>
                ))}
            </blockquote>
          );
        }
        return (
          <p key={i} className={paragraphClassName}>
            {renderInline(block, inline)}
          </p>
        );
      })}
    </>
  );
}
