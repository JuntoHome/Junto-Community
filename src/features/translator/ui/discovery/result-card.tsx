"use client";

import { useId, useState } from "react";
import { buttonClasses } from "@/components/ui/button";
import { Icon } from "@/components/ui/icon";
import { cn } from "@/lib/cn";
import { DISCOVERY_TEXT, type IntroContact, RESULT_WORDS, type ResultCardView, type RouteView, VERIFICATION_WORDS } from "../../discovery";
import { SourceLink } from "./source-link";

const TEXT = DISCOVERY_TEXT.card;

type CopyState = { kind: "idle" | "copied" | "manual"; count: number };

/**
 * Copy (TR-66): writes the value to the clipboard. Without clipboard access it selects the value
 * on the card instead, so the user can copy it with the keyboard. `main`: on the route to use first.
 */
function CopyButton({ value, label, valueId, main }: { value: string; label: string; valueId: string; main: boolean }) {
  const [copy, setCopy] = useState<CopyState>({ kind: "idle", count: 0 });

  async function copyValue() {
    try {
      if (!navigator.clipboard) throw new Error("no clipboard");
      await navigator.clipboard.writeText(value);
      setCopy((c) => ({ kind: "copied", count: c.count + 1 }));
    } catch {
      const element = document.getElementById(valueId);
      const selection = window.getSelection();
      if (element && selection) {
        const range = document.createRange();
        range.selectNodeContents(element);
        selection.removeAllRanges();
        selection.addRange(range);
      }
      setCopy((c) => ({ kind: "manual", count: c.count + 1 }));
    }
  }

  const message = copy.kind === "copied" ? TEXT.copied : copy.kind === "manual" ? TEXT.copyManually : "";
  return (
    <span className="flex flex-wrap items-center gap-x-3 gap-y-1 @lg:flex-col @lg:items-end">
      <button type="button" onClick={() => void copyValue()} className={buttonClasses(main ? "outline" : "subtle", "xs", "cursor-pointer")}>
        <Icon name="copy" size={16} className="shrink-0" />
        {label}
      </button>
      <span role="status" className="text-[15px] text-ink">
        <span key={copy.count} className={cn("inline-flex items-center gap-1", copy.kind === "copied" && "font-semibold text-green")}>
          {copy.kind === "copied" && <Icon name="check" size={15} strokeWidth={2.75} className="shrink-0" />}
          {message}
        </span>
      </span>
    </span>
  );
}

/**
 * "Use for intro draft" on a named person's route (TR-67): opens the intro panel for the business,
 * addressed to that person. Given only when the AI is on. At the session's AI limit it is
 * disabled, described by the limit message the Results step shows once.
 */
export type UseForIntro = {
  onUse: (contact: IntroContact, opener: HTMLButtonElement) => void;
  /** The id of the AI limit message when the limit is reached, or null. */
  disabledBy: string | null;
};

/** Labels that need no mention on a route: it is as published as it looks. Any other is shown. */
const PLAIN_LABELS: readonly string[] = [
  RESULT_WORDS.evidenceLabel("officially_published"),
  RESULT_WORDS.evidenceLabel("independently_corroborated"),
];
/** On a lead, "Lead, not verified" already says it isn't fully corroborated. */
const PLAIN_LEAD_LABELS: readonly string[] = [...PLAIN_LABELS, RESULT_WORDS.evidenceLabel("published_not_fully_corroborated")];

/**
 * One route: its value (plain text for an email or a phone number, a link for a contact form or
 * page), who or what it reaches, and a link to its source page unless that is the value itself. A
 * verified route says so (`routeVerification()`). Kept short
 * (2026-12-23): the evidence label shows only when it is a caution (historical, conflicting), and
 * what to do only on the route to use first and on a lead with a caution. The Excel file's
 * Contacts sheet has the label, scope and date of every route. A named person's route also has
 * "Use for intro draft", when the card is given `intro`.
 */
function Route({ route, use, intro }: { route: RouteView; use: "first" | "lead" | "other"; intro?: UseForIntro }) {
  const valueId = useId();
  const caution = !(use === "lead" ? PLAIN_LEAD_LABELS : PLAIN_LABELS).includes(route.label);
  const showAction = use === "first" || (use === "lead" && caution);
  return (
    // A container, so the actions sit beside the route when its box is wide enough, wherever it is.
    <div className="@container min-w-0">
      <div className="flex min-w-0 flex-col gap-3 @lg:flex-row @lg:items-start @lg:justify-between @lg:gap-4">
        <div className="flex min-w-0 flex-col gap-1.5">
          <p className="flex flex-wrap items-center gap-1.5 text-[13px] font-semibold">
            {use === "lead" && (
              <span className="inline-flex items-center gap-1 rounded-full border border-peach-border bg-peach-soft px-2 py-0.5 text-peach-text">
                <Icon name="alert" size={12} strokeWidth={2.5} className="shrink-0" />
                {TEXT.lead}
              </span>
            )}
            {route.verification === "verified" && (
              <span className="inline-flex items-center gap-1 rounded-full border border-sage-border bg-sage px-2 py-0.5 text-green">
                <Icon name="check" size={12} strokeWidth={2.75} className="shrink-0" />
                {VERIFICATION_WORDS.verified}
              </span>
            )}
            <span className="rounded-full bg-mist px-2 py-0.5 text-ink">{route.type}</span>
            {caution && <span className="rounded-md border border-sand bg-ivory px-2 py-0.5 text-ink">{route.label}</span>}
          </p>
          {route.recipient && <p className="text-[15px] font-semibold wrap-anywhere text-ink">{route.recipient}</p>}
          <p className="text-lg leading-snug wrap-anywhere">
            <span id={valueId} className="font-semibold tracking-tight text-ink">
              {route.isPage ? <SourceLink url={route.value} /> : route.value}
            </span>
          </p>
          {route.source && route.source.url !== route.value && (
            <p className="flex min-w-0 items-start gap-1.5 text-[15px] text-slate">
              <Icon name="globe" size={14} className="mt-1 shrink-0 text-muted" />
              <span className="min-w-0 wrap-anywhere">
                <span className="sr-only">{TEXT.source}: </span>
                <SourceLink url={route.source.url} />
              </span>
            </p>
          )}
          {route.dateNote && <p className="text-[15px] text-muted">{route.dateNote}</p>}
          {showAction && (
            <p className="flex items-start gap-2 text-[15px] text-ink">
              <Icon name="arrowRight" size={16} className="mt-0.5 shrink-0 text-navy" />
              <span className="min-w-0">{route.nextAction}</span>
            </p>
          )}
        </div>
        <div className="flex shrink-0 flex-wrap items-start gap-2 @lg:flex-col @lg:items-end">
          <CopyButton value={route.value} label={route.copyLabel} valueId={valueId} main={use === "first"} />
          {intro && route.introContact && <UseForIntroButton contact={route.introContact} intro={intro} />}
        </div>
      </div>
    </div>
  );
}

function UseForIntroButton({ contact, intro }: { contact: IntroContact; intro: UseForIntro }) {
  const classes = buttonClasses("navy", "xs", "cursor-pointer");
  const label = (
    <>
      <Icon name="sparkles" size={16} className="shrink-0" />
      {TEXT.useForIntro}
      <span className="sr-only">: {contact.name}</span>
    </>
  );
  return intro.disabledBy ? (
    <button type="button" disabled aria-describedby={intro.disabledBy} className={classes}>
      {label}
    </button>
  ) : (
    <button type="button" onClick={(event) => intro.onUse(contact, event.currentTarget)} className={classes}>
      {label}
    </button>
  );
}

/** A small uppercase label over each part of the card, like the shortlist's column headings. */
const eyebrow = "text-[13px] font-bold tracking-[0.08em] text-muted uppercase";

/** Other ways in and leads: tiles, two across on a wide card. */
const routeGrid = "grid gap-2 @3xl:grid-cols-2";

/** Up to this many other ways in show straight away. */
const OTHERS_SHOWN = 4;

/** Each result's accent and the box its first route sits in. */
const TONE: Record<ResultCardView["kind"], { accent: string; primary: string }> = {
  found: { accent: "bg-green", primary: "border-sage-border bg-sage/50" },
  "next-best": { accent: "bg-navy", primary: "border-navy-soft/25 bg-mist/60" },
  "leads-only": { accent: "bg-peach-border", primary: "border-sand bg-ivory" },
  incomplete: { accent: "bg-fog", primary: "border-sand bg-ivory" },
  "not-searched": { accent: "bg-sand", primary: "border-sand bg-ivory" },
  "not-found": { accent: "bg-sand", primary: "border-sand bg-ivory" },
};

/**
 * One business's result (TR-66), opened from its row, in this order (2026-12-23): the contact, when
 * it was found; leads, each marked "Lead, not verified"; the next best option; other ways in. With
 * no route to use first, the reason is shown too, and what kept a search from covering every step
 * (`view.gap`) shows on any card. Unless the contact was found, a line under the
 * company says so. The result's status is on the row, so it isn't repeated here. Only source pages and
 * contact pages are links (README, "Links in results"). Render only: everything comes from `resultCardView()`.
 *
 * With `intro` (the AI is on, TR-67), each named person's route that isn't a lead has "Use for
 * intro draft" (`introContactOf()`): never an inbox, a form, a phone or a lead.
 */
export function ResultCard({ company, view, intro }: { company: string; view: ResultCardView; intro?: UseForIntro }) {
  const headingId = useId();
  const { primary } = view;
  const tone = TONE[view.kind];

  const primaryBox = primary && (
    // The grid keeps it as wide as the tiles.
    <div className={routeGrid}>
      <div className={cn("flex min-w-0 flex-col gap-2 rounded-xl border p-3 sm:p-4", tone.primary)}>
        {view.kind === "found" ? (
          <h5 className={cn(eyebrow, "flex items-center gap-1.5 text-green!")}>
            <Icon name="check" size={14} strokeWidth={2.75} className="shrink-0" />
            {view.heading}
          </h5>
        ) : (
          <h5 className={cn(eyebrow, "text-navy!")}>{TEXT.nextBestRoute}</h5>
        )}
        <Route route={primary} use="first" intro={intro} />
      </div>
    </div>
  );

  return (
    <section
      aria-labelledby={headingId}
      // A container: on a wide card the parts sit side by side, so less scrolling.
      className="@container relative flex min-w-0 flex-col overflow-hidden rounded-2xl border border-sand bg-white shadow-soft"
    >
      {/* A thin accent along the top, in the result's colour. Decorative: the row's status says it. */}
      <span aria-hidden="true" className={cn("absolute inset-x-0 top-0 h-1", tone.accent)} />
      <div className="flex min-w-0 flex-col gap-1 border-b border-sand/70 bg-panel px-4 pt-4 pb-3 sm:px-5">
        <h4 id={headingId} className="text-lg leading-snug font-semibold tracking-tight wrap-anywhere text-ink">
          {company}
        </h4>
        {view.person && (
          <p className="flex items-start gap-2 text-[15px] text-slate">
            <Icon name="users" size={16} className="mt-0.5 shrink-0 text-muted" />
            <span className="min-w-0">{view.person}</span>
          </p>
        )}
      </div>

      <div className="flex flex-col gap-4 p-4 sm:p-5">
        {view.kind === "found" && primaryBox}

        {view.gap && (
          <p className="flex items-start gap-2 text-[15px] text-ink">
            <Icon name="info" size={16} className="mt-0.5 shrink-0 text-muted" />
            <span className="min-w-0">{view.gap}</span>
          </p>
        )}

        {view.leads.length > 0 && (
          <div className="flex flex-col gap-2">
            <h5 className={eyebrow}>{TEXT.leads}</h5>
            <ul className={routeGrid}>
              {view.leads.map((route) => (
                <li key={route.routeId} className="min-w-0 rounded-xl border border-dashed border-peach-border bg-peach-soft/40 p-3">
                  <Route route={route} use="lead" />
                </li>
              ))}
            </ul>
          </div>
        )}

        {view.kind !== "found" && primaryBox}

        {!primary && <p className="rounded-xl bg-ivory p-3 text-[15px] text-ink sm:p-4">{view.explanation}</p>}

        {view.others.length > 0 && (
          // Many of them start closed, with the count, so the card stays short.
          <details open={view.others.length <= OTHERS_SHOWN} className="group/others">
            <summary className="flex min-h-11 cursor-pointer list-none items-center gap-1.5 rounded-lg hover:text-navy [&::-webkit-details-marker]:hidden">
              <Icon
                name="chevronDown"
                size={16}
                className="shrink-0 -rotate-90 text-muted transition-transform group-open/others:rotate-0 motion-reduce:transition-none"
              />
              <h5 className={eyebrow}>
                {TEXT.otherRoutes} ({view.others.length})
              </h5>
            </summary>
            <ul className={cn(routeGrid, "mt-1")}>
              {view.others.map((route) => (
                <li key={route.routeId} className="min-w-0 rounded-xl border border-sand p-3">
                  <Route route={route} use="other" intro={intro} />
                </li>
              ))}
            </ul>
          </details>
        )}
      </div>
    </section>
  );
}
