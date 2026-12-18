"use client";

import { useId, useState } from "react";
import { buttonClasses } from "@/components/ui/button";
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
    <span className="flex flex-wrap items-center gap-x-3 gap-y-1">
      <button type="button" onClick={() => void copyValue()} className={buttonClasses("outline", "sm", "cursor-pointer px-4")}>
        {label}
      </button>
      <span role="status" className="text-[15px] text-ink">
        <span key={copy.count}>{message}</span>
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
    <div className="flex min-w-0 flex-col gap-1.5">
      <p className="flex flex-wrap items-center gap-2 text-[15px] text-muted">
        {badge && <span className="rounded-md bg-peach-soft px-2 py-0.5 text-[13px] font-semibold text-peach-text">{badge}</span>}
        <span>{route.type}</span>
        <span aria-hidden="true">·</span>
        <span>{route.scope}</span>
      </p>
      <p className="text-base wrap-anywhere text-ink">
        {route.recipient && (
          <>
            <span className="font-semibold">{route.recipient}</span>
            <span aria-hidden="true"> · </span>
          </>
        )}
        <span id={valueId} className="font-semibold text-navy">
          {route.value}
        </span>
      </p>
      <p className="text-[15px] wrap-anywhere text-ink">
        <span className="font-semibold">{route.label}</span>
        {route.source && (
          <>
            <span aria-hidden="true"> · </span>
            <span className="sr-only">{TEXT.source}: </span>
            <span className="select-all">{route.source.url}</span>
            <span aria-hidden="true"> · </span>
            {route.source.date}
          </>
        )}
      </p>
      {route.dateNote && <p className="text-[15px] text-muted">{route.dateNote}</p>}
      <p className="text-[15px] text-ink">{route.nextAction}</p>
      <div className="flex flex-wrap items-start gap-x-3 gap-y-2">
        <CopyButton value={route.value} label={route.copyLabel} valueId={valueId} />
        {intro && route.introContact && <UseForIntroButton contact={route.introContact} intro={intro} />}
      </div>
    </div>
  );
}

function UseForIntroButton({ contact, intro }: { contact: IntroContact; intro: UseForIntro }) {
  const classes = buttonClasses("navy", "sm", "cursor-pointer px-4");
  const label = (
    <>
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

/**
 * One business's result (TR-66), opened from its row: Contact found (the person, their email, its
 * label, source and date), Next best option (the route, what it is for, local or corporate, its
 * label and source, with the person shown as not found) or Not found (the reason). Leads are
 * listed apart, marked "Lead, not verified". Every value is plain text, never a link (README, "No
 * links in results"). Render only: everything comes from `resultCardView()`.
 *
 * With `intro` (the AI is on, TR-67), each named person's route that isn't a lead has "Use for
 * intro draft" (`introContactOf()`): never an inbox, a form, a phone or a lead.
 */
export function ResultCard({ company, view, intro }: { company: string; view: ResultCardView; intro?: UseForIntro }) {
  const headingId = useId();
  const { primary } = view;
  return (
    <section aria-labelledby={headingId} className="flex min-w-0 flex-col gap-4 rounded-2xl border border-sand bg-white p-4">
      <div className="flex flex-col gap-1">
        <h4 id={headingId} className="text-lg leading-snug font-semibold tracking-tight wrap-anywhere text-navy">
          {company}
        </h4>
        <DiscoveryStatus status={{ kind: view.kind, text: view.heading, detail: null }} />
      </div>

      {view.person && <p className="text-[15px] text-ink">{view.person}</p>}

      {primary && (
        <div className="flex flex-col gap-2">
          {view.kind === "next-best" && <h5 className="font-semibold text-navy">{TEXT.nextBestRoute}</h5>}
          <Route route={primary} intro={intro} />
        </div>
      )}

      <div className="flex flex-col gap-1">
        <h5 className="font-semibold text-navy">{TEXT.why}</h5>
        <p className="text-[15px] text-ink">{view.explanation}</p>
      </div>

      {view.others.length > 0 && (
        <div className="flex flex-col gap-3 border-t border-sand pt-3">
          <h5 className="font-semibold text-navy">{TEXT.otherRoutes}</h5>
          <ul className="flex flex-col gap-4">
            {view.others.map((route) => (
              <li key={route.routeId}>
                <Route route={route} intro={intro} />
              </li>
            ))}
          </ul>
        </div>
      )}

      {view.leads.length > 0 && (
        <div className="flex flex-col gap-3 border-t border-sand pt-3">
          <h5 className="font-semibold text-navy">{TEXT.leads}</h5>
          <ul className="flex flex-col gap-4">
            {view.leads.map((route) => (
              <li key={route.routeId}>
                <Route route={route} badge={TEXT.lead} />
              </li>
            ))}
          </ul>
        </div>
      )}

      <p className="text-sm text-muted">{view.cost}</p>
    </section>
  );
}
