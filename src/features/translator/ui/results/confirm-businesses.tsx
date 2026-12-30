import { Icon } from "@/components/ui/icon";
import { type ConfirmItem, DISCOVERY_TEXT } from "../../discovery";

// Plain language, no em-dashes.
const TEXT = { rank: "Rank" } as const;

/**
 * The businesses Find contacts will search, in rank order: rank, company and place, and a tag on
 * one that was searched before (its result is replaced). At most `MAX_BUSINESSES_PER_RUN`, so the
 * list scrolls inside the box rather than growing past it.
 */
export function ConfirmBusinesses({ items }: { items: readonly ConfirmItem[] }) {
  const text = DISCOVERY_TEXT.confirm;
  return (
    <div className="rounded-xl border border-sand bg-ivory/60">
      <p className="px-3.5 pt-3 pb-1.5 text-xs font-semibold tracking-wider text-muted uppercase">{text.listLabel}</p>
      <ul aria-label={text.listLabel} className="max-h-60 overflow-y-auto px-1.5 pb-1.5">
        {items.map(({ recordId, rank, company, business, searchedBefore }) => {
          const place = [business.city, business.state].filter(Boolean).join(", ");
          return (
            <li key={recordId} className="flex items-center gap-3 rounded-lg px-2 py-2 odd:bg-white/70">
              <span className="flex h-7 min-w-7 shrink-0 items-center justify-center rounded-md bg-white px-1.5 text-[13px] font-semibold text-slate tabular-nums ring-1 ring-sand">
                <span className="sr-only">{TEXT.rank} </span>
                {rank}
              </span>
              <span className="min-w-0 flex-1">
                <span className="block truncate text-[15px] font-semibold text-ink">{company}</span>
                {place && (
                  <span className="flex items-center gap-1 text-sm text-muted">
                    <Icon name="pin" size={13} className="shrink-0" />
                    <span className="truncate">{place}</span>
                  </span>
                )}
              </span>
              {searchedBefore && (
                <span title={text.searchedBefore} className="inline-flex shrink-0 items-center gap-1 rounded-full bg-gold-light/50 px-2 py-0.5 text-xs font-semibold text-gold-text">
                  <Icon name="refresh" size={12} className="shrink-0" />
                  {text.searchedBeforeTag}
                  <span className="sr-only">: {text.searchedBefore}</span>
                </span>
              )}
            </li>
          );
        })}
      </ul>
    </div>
  );
}
