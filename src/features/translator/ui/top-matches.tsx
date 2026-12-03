import type { MappingRow } from "../import/describe-mapping";
import type { ShortlistRow } from "../ranking";
import { PinnedBadge, Reasons, rowView, ScoreBar, Value } from "./row-view";

// Plain language, no em-dashes.
const TEXT = {
  heading: "Top of your shortlist",
  help: "The first businesses in your shortlist, and why they are there.",
  rank: (rank: number) => `#${rank}`,
  score: "Score",
  outOf: "/ 100",
} as const;

/** How many of the shortlist's first rows are shown. */
const TOP = 3;
const HEADING_ID = "translator-top-heading";

/**
 * The first three rows of the shortlist as cards, so why a business is first shows at a glance.
 * Only a closer look: the same rows, from the same `rowView()`, are in the table below with their
 * buttons. Not below 1024px, where the shortlist comes straight after the figures.
 */
export function TopMatches({ rows, mapping }: { rows: readonly ShortlistRow[]; mapping: readonly MappingRow[] }) {
  return (
    <section aria-labelledby={HEADING_ID} className="hidden flex-col gap-3 lg:flex">
      <div>
        <h3 id={HEADING_ID} className="text-xl font-semibold tracking-tight text-navy">
          {TEXT.heading}
        </h3>
        <p className="mt-0.5 text-[15px] text-muted">{TEXT.help}</p>
      </div>
      <ol className="grid grid-cols-3 gap-4">
        {rows.slice(0, TOP).map((row) => {
          const view = rowView(row, mapping);
          const person = [view.name, view.title].filter((part) => part !== null).join(", ");
          return (
            <li key={view.id} className="flex min-w-0 flex-col gap-4 rounded-2xl border border-sand/80 bg-white p-5 shadow-soft">
              <div className="flex items-start justify-between gap-3">
                <div className="flex min-w-0 flex-col items-start gap-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="rounded-md bg-peach px-2 py-0.5 text-sm font-bold text-gold-text">{TEXT.rank(view.rank)}</span>
                    {view.pinned && <PinnedBadge />}
                  </div>
                  <h4 className="mt-1 text-lg leading-snug font-semibold tracking-tight wrap-anywhere text-navy">
                    <Value value={view.company} />
                  </h4>
                  <p className="text-[15px] wrap-anywhere text-muted">
                    <Value value={view.location} />
                  </p>
                </div>
                <p className="flex w-20 shrink-0 flex-col items-end">
                  <span className="text-[13px] text-muted">{TEXT.score}</span>
                  <span className="text-3xl leading-none font-semibold tracking-tight text-navy">{view.score}</span>
                  <span className="sr-only">{TEXT.outOf}</span>
                  <ScoreBar score={view.score} className="mt-2 w-full" />
                </p>
              </div>
              {person !== "" && <p className="text-[15px] wrap-anywhere text-ink">{person}</p>}
              <div className="border-t border-sand pt-3 text-[15px] text-ink">
                <Reasons reasons={view.reasons} />
              </div>
            </li>
          );
        })}
      </ol>
    </section>
  );
}
