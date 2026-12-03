import { cn } from "@/lib/cn";

const formatCount = (n: number) => n.toLocaleString("en-US");

/** One figure. `main` is the one the step is about, in navy. */
export type Stat = { label: string; value: number; main?: boolean };

/** A row of figures, for the Preview and Results steps. Two per row on a phone. */
export function StatTiles({ stats }: { stats: readonly Stat[] }) {
  return (
    <dl className="grid grid-cols-2 gap-3 sm:grid-cols-[repeat(auto-fit,minmax(9rem,1fr))]">
      {stats.map(({ label, value, main }) => (
        <div
          key={label}
          className={cn(
            "flex min-w-0 flex-col justify-between gap-1 rounded-2xl border px-4 py-3.5",
            main ? "border-navy bg-navy" : "border-sand bg-white",
          )}
        >
          <dt className={cn("text-sm leading-snug", main ? "text-fog" : "text-muted")}>{label}</dt>
          <dd className={cn("text-[28px] leading-tight font-semibold tracking-tight", main ? "text-white" : "text-navy")}>
            {formatCount(value)}
          </dd>
        </div>
      ))}
    </dl>
  );
}
