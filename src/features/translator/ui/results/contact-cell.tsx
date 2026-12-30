import { Fragment } from "react";
import { Icon } from "@/components/ui/icon";
import { cn } from "@/lib/cn";
import { VERIFICATION_WORDS } from "../../discovery";
import { contactText } from "../contact-text";
import { SourceLink } from "../discovery/source-link";
import { type ContactMethod, headlineMethods, type Trust } from "./contact-methods";
import { CopyButton } from "./copy-button";
import type { TableRow } from "./table-rows";

// Every string these pieces show. Plain language, no em-dashes.
const TEXT = {
  noContact: "No contact in your file",
  noName: "Name unknown",
  noTitle: "Title unknown",
  fromFile: "From your file",
  /** "+2 more" */
  more: (count: number) => `+${count} more`,
  moreAbout: (company: string) => `ways to contact ${company}`,
  source: "Source",
  sourceOf: (value: string) => `of ${value}`,
} as const;

const TRUST: Record<Trust, { text: string; className: string; icon: "check" | "alert" | null; title: string }> = {
  verified: {
    text: VERIFICATION_WORDS.verified,
    className: "border-sage-border bg-sage text-green",
    icon: "check",
    title: "Published on the company's own website, or on two independent ones.",
  },
  unverified: {
    text: VERIFICATION_WORDS.unverified,
    className: "border-peach-border bg-peach-soft text-peach-text",
    icon: "alert",
    title: "A lead. Check it before you use it.",
  },
  file: { text: TEXT.fromFile, className: "border-sand bg-ivory text-slate", icon: null, title: "It came with your file. It hasn't been checked." },
};

/** How far to rely on a contact, as an icon and words, never colour alone. */
export function TrustBadge({ trust }: { trust: Trust }) {
  const { text, className, icon, title } = TRUST[trust];
  return (
    <span title={title} className={cn("inline-flex items-center gap-1 rounded-full border px-1.5 py-px text-xs leading-4 font-semibold whitespace-nowrap", className)}>
      {icon && <Icon name={icon} size={11} strokeWidth={2.75} className="shrink-0" />}
      {text}
    </span>
  );
}

/** One contact method: the value with Copy, then its trust, its type, whose it is and, with `full`, the page it was found on. */
export function Method({ method, full = false }: { method: ContactMethod; full?: boolean }) {
  const { kind, value, trust, type, person, sourceUrl } = method;
  return (
    <span className="block min-w-0">
      <span className="flex min-w-0 items-start gap-0.5">
        <span className="min-w-0 py-0.5 text-[15px] leading-6 wrap-anywhere text-ink">{kind === "page" ? <SourceLink url={value} /> : <Breakable text={value} />}</span>
        <CopyButton value={value} kind={kind} />
      </span>
      <span className="flex flex-wrap items-center gap-x-1.5 gap-y-1 text-[13px] leading-5 text-muted">
        <TrustBadge trust={trust} />
        {type && <span>{type}</span>}
        {full && person && <span className="wrap-anywhere">{person}</span>}
        {full && sourceUrl && sourceUrl !== value && (
          <span>
            <SourceLink url={sourceUrl}>{TEXT.source}</SourceLink>
            <span className="sr-only"> {TEXT.sourceOf(value)}</span>
          </span>
        )}
      </span>
    </span>
  );
}

/** A value that breaks after its "@" when it has to, before it breaks inside a word. */
function Breakable({ text }: { text: string }) {
  return text.split(/(?<=@)/).map((part, i) => (
    <Fragment key={i}>
      {i > 0 && <wbr />}
      {part}
    </Fragment>
  ));
}

/** Two grey lines where the contacts will be, while a business is searched. The status says it in words. */
function Skeleton() {
  return (
    <span aria-hidden="true" className="flex flex-col gap-2 py-1 motion-safe:animate-pulse">
      <span className="block h-3.5 w-4/5 rounded bg-sand" />
      <span className="block h-3 w-2/5 rounded bg-sand" />
    </span>
  );
}

/** The person in the file: the name, then the role and anything else the file says (`contactText()`). */
export function Person({ row }: { row: TableRow }) {
  const { name, detail } = contactText(row.contact, row.title);
  if (name === null && detail === null) return <span className="block text-[15px] leading-6 text-subtle italic">{TEXT.noContact}</span>;
  return (
    <span className="block min-w-0">
      <span title={name ?? undefined} className={cn("line-clamp-2 text-[15px] leading-6 wrap-anywhere", name === null ? "text-subtle italic" : "font-semibold text-ink")}>
        {name ?? TEXT.noName}
      </span>
      <span title={detail ?? undefined} className={cn("line-clamp-2 text-[15px] leading-6 wrap-anywhere", detail === null ? "text-subtle italic" : "text-muted")}>
        {detail ?? TEXT.noTitle}
      </span>
    </span>
  );
}

/** A row's contact: the person in the file, the best email and phone, and "+2 more", which opens the row's details. */
export function ContactCell({ row, onMore }: { row: TableRow; onMore: () => void }) {
  const shown = headlineMethods(row.methods);
  const more = row.methods.length - shown.length;
  const waiting = row.state === "searching" || row.state === "pending";
  return (
    <span className="flex min-w-0 flex-col gap-1.5">
      <Person row={row} />
      {shown.map((method) => (
        <Method key={method.key} method={method} />
      ))}
      {waiting && shown.length === 0 && <Skeleton />}
      {more > 0 && (
        <button type="button" onClick={onMore} className={cn(linkButton, "self-start")}>
          {TEXT.more(more)}
          <span className="sr-only"> {TEXT.moreAbout(row.company ?? row.id)}</span>
        </button>
      )}
    </span>
  );
}

/** A link-like button inside a row. */
export const linkButton =
  "inline-flex min-h-8 cursor-pointer items-center gap-1 rounded-lg px-2 -ml-2 text-[15px] font-semibold text-navy underline-offset-2 transition-colors hover:bg-mist hover:underline max-md:min-h-11";
