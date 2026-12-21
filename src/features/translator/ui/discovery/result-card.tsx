"use client";

import { useId, useState } from "react";
import { buttonClasses } from "@/components/ui/button";
import { Icon } from "@/components/ui/icon";
import { cn } from "@/lib/cn";
import { DISCOVERY_TEXT, type IntroContact, type ResultCardView, type RouteView } from "../../discovery";
import { DiscoveryStatus } from "./discovery-status";

const TEXT = DISCOVERY_TEXT.card;

type CopyState = { kind: "idle" | "copied" | "manual"; count: number };

/**
 * Copy (TR-66): writes the value to the clipboard. Without clipboard access it selects the value
 * on the card instead, so the user can copy it with the keyboard.
 */
function CopyButton({ value, label, valueId }: { value: string; label: string; valueId: string }) {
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
      <button type="button" onClick={() => void copyValue()} className={buttonClasses("subtle", "xs", "cursor-pointer bg-white")}>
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

/**
 * One route: its value (plain text, never a link), who or what it reaches, its label and its
 * source page (plain text too, so it can be selected and copied), and what to do with it. A named
 * person's route also has "Use for intro draft", when the card is given `intro`.
 */
function Route({ route, badge, intro }: { route: RouteView; badge?: string; intro?: UseForIntro }) {
  const valueId = useId();
  return (
    // A container, so the actions sit beside the route when its box is wide enough, wherever it is.
    <div className="@container min-w-0">
      <div className="flex min-w-0 flex-col gap-3 @lg:flex-row @lg:items-start @lg:justify-between @lg:gap-4">
        <div className="flex min-w-0 flex-col gap-1.5">
          <p className="flex flex-wrap items-center gap-1.5 text-[13px] font-semibold">
            {badge && (
              <span className="inline-flex items-center gap-1 rounded-full border border-peach-border bg-peach-soft px-2 py-0.5 text-peach-text">
                <Icon name="alert" size={12} strokeWidth={2.5} className="shrink-0" />
                {badge}
              </span>
            )}
            <span className="rounded-full bg-mist px-2 py-0.5 text-navy">{route.type}</span>
            <span className="rounded-full border border-sand bg-white px-2 py-0.5 text-slate">{route.scope}</span>
            <span className="rounded-md border border-sand bg-ivory px-2 py-0.5 text-ink">{route.label}</span>
          </p>
          {route.recipient && <p className="text-[15px] font-semibold wrap-anywhere text-ink">{route.recipient}</p>}
          <p className="text-lg leading-snug wrap-anywhere">
            <span id={valueId} className="font-semibold tracking-tight text-navy">
              {route.value}
            </span>
          </p>
          {route.source && (
            <p className="flex min-w-0 items-start gap-1.5 text-[15px] text-slate">
              <Icon name="globe" size={14} className="mt-1 shrink-0 text-muted" />
              <span className="min-w-0 wrap-anywhere">
                <span className="sr-only">{TEXT.source}: </span>
                <span className="select-all">{route.source.url}</span>
                <span aria-hidden="true"> · </span>
                {route.source.date}
              </span>
            </p>
          )}
          {route.dateNote && <p className="text-[15px] text-muted">{route.dateNote}</p>}
          <p className="flex items-start gap-2 text-[15px] text-ink">
            <Icon name="arrowRight" size={16} className="mt-0.5 shrink-0 text-gold-text" />
            <span className="min-w-0">{route.nextAction}</span>
          </p>
        </div>
        <div className="flex shrink-0 flex-wrap items-start gap-2 @lg:flex-col @lg:items-end">
          <CopyButton value={route.value} label={route.copyLabel} valueId={valueId} />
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

/** Each result's accent and the box its first route sits in. */
const TONE: Record<ResultCardView["kind"], { accent: string; primary: string }> = {
  found: { accent: "bg-green", primary: "border-sage-border bg-sage/50" },
  "next-best": { accent: "bg-gold", primary: "border-peach-border bg-peach-soft/60" },
  "leads-only": { accent: "bg-peach-border", primary: "border-sand bg-ivory" },
  incomplete: { accent: "bg-fog", primary: "border-sand bg-ivory" },
  "not-searched": { accent: "bg-sand", primary: "border-sand bg-ivory" },
  "not-found": { accent: "bg-sand", primary: "border-sand bg-ivory" },
};

/**
 * One business's result (TR-66), opened from its row: Contact found (the person, their email, its
 * label, source and date), Next best option (the route, what it is for, local or corporate, its
 * label and source, with the person shown as not found), or, with no route to use first, Leads
 * only, Search incomplete, Not searched or Not found (the reason). Leads are
 * listed apart, marked "Lead, not verified". Every value is plain text, never a link (README, "No
 * links in results"). Render only: everything comes from `resultCardView()`.
 *
 * With `intro` (the AI is on, TR-67), each named person's route that isn't a lead has "Use for
 * intro draft" (`introContactOf()`): never an inbox, a form, a phone or a lead.
 */
export function ResultCard({ company, view, intro }: { company: string; view: ResultCardView; intro?: UseForIntro }) {
  const headingId = useId();
  const { primary } = view;
  const tone = TONE[view.kind];

  const primaryBox = primary && (
    <div className={cn("flex min-w-0 flex-col gap-2 rounded-xl border p-3 sm:p-4", tone.primary)}>
      {view.kind === "next-best" && <h5 className={eyebrow}>{TEXT.nextBestRoute}</h5>}
      <Route route={primary} intro={intro} />
    </div>
  );
  const why = (
    <div className="flex min-w-0 gap-3 self-start rounded-xl bg-ivory p-3 sm:p-4">
      <Icon name="info" size={18} className="mt-0.5 shrink-0 text-muted" />
      <div className="flex min-w-0 flex-col gap-1">
        <h5 className={eyebrow}>{TEXT.why}</h5>
        <p className="text-[15px] text-ink">{view.explanation}</p>
      </div>
    </div>
  );

  return (
    <section
      aria-labelledby={headingId}
      // A container: on a wide card the parts sit side by side, so less scrolling.
      className="@container relative flex min-w-0 flex-col overflow-hidden rounded-2xl border border-sand bg-white shadow-soft"
    >
      {/* A thin accent along the top, in the result's colour. Decorative: the status says it. */}
      <span aria-hidden="true" className={cn("absolute inset-x-0 top-0 h-1", tone.accent)} />
      <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2 border-b border-sand/70 bg-panel px-4 pt-4 pb-3 sm:px-5">
        <div className="flex min-w-0 flex-col gap-1">
          <h4 id={headingId} className="text-lg leading-snug font-semibold tracking-tight wrap-anywhere text-navy">
            {company}
          </h4>
          {view.person && (
            <p className="flex items-start gap-2 text-[15px] text-slate">
              <Icon name="users" size={16} className="mt-0.5 shrink-0 text-muted" />
              <span className="min-w-0">{view.person}</span>
            </p>
          )}
        </div>
        <DiscoveryStatus status={{ kind: view.kind, text: view.heading, detail: null }} />
      </div>

      <div className="flex flex-col gap-4 p-4 sm:p-5">
        {/* The route to use first and why, side by side on a wide card. */}
        <div className={cn("grid items-start gap-4", primary && "@3xl:grid-cols-2")}>
          {primaryBox}
          {why}
        </div>

        {view.others.length > 0 && (
          <div className="flex flex-col gap-2">
            <h5 className={eyebrow}>{TEXT.otherRoutes}</h5>
            <ul className={routeGrid}>
              {view.others.map((route) => (
                <li key={route.routeId} className="min-w-0 rounded-xl border border-sand p-3">
                  <Route route={route} intro={intro} />
                </li>
              ))}
            </ul>
          </div>
        )}

        {view.leads.length > 0 && (
          <div className="flex flex-col gap-2">
            <h5 className={eyebrow}>{TEXT.leads}</h5>
            <ul className={routeGrid}>
              {view.leads.map((route) => (
                <li key={route.routeId} className="min-w-0 rounded-xl border border-dashed border-peach-border bg-peach-soft/40 p-3">
                  <Route route={route} badge={TEXT.lead} />
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>

      <p className="border-t border-sand/70 bg-panel px-4 py-2.5 text-sm text-muted sm:px-5">{view.cost}</p>
    </section>
  );
}
