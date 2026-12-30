import type { ReactNode } from "react";
import { Icon } from "@/components/ui/icon";
import { cn } from "@/lib/cn";
import { DISCOVERY_TEXT, type RowDiscovery, SEARCH_STATE_WORDS, type SearchState } from "../../discovery";

/**
 * Each state's chip: a shape as well as a colour, and the words inside it, so a state never
 * relies on colour alone. The mark is decorative: the words say it.
 */
const TONES: Record<Exclude<SearchState, "not-started">, { mark: ReactNode; chip: string }> = {
  pending: { mark: <Icon name="clock" size={13} />, chip: "border-sand bg-ivory text-slate" },
  searching: {
    // A small spinner; with reduced motion it is a still ring.
    mark: <span className="block size-3 rounded-full border-2 border-current border-t-transparent motion-safe:animate-spin" />,
    chip: "border-fog bg-mist text-ink",
  },
  completed: { mark: <Icon name="check" size={13} strokeWidth={2.75} />, chip: "border-sage-border bg-sage text-green" },
  // Not a ring: that reads as a search still running.
  partial: { mark: <Icon name="info" size={13} strokeWidth={2.5} />, chip: "border-peach-border bg-peach-soft text-peach-text" },
  failed: { mark: <Icon name="alert" size={13} strokeWidth={2.5} />, chip: "border-red-200 bg-red-50 text-red-800" },
};

/** The step a search is on, as a thin bar. Decorative: the words beside it say the step. */
function StepBar({ step, of }: { step: number; of: number }) {
  return (
    <span aria-hidden="true" className="block h-1.5 w-full max-w-40 overflow-hidden rounded-full bg-sand">
      <span
        className="block h-full rounded-full bg-navy transition-[width] duration-500 motion-reduce:transition-none"
        style={{ width: `${Math.min(100, (step / of) * 100)}%` }}
      />
    </span>
  );
}

/**
 * One row's Find contacts status (TR-66): how far the search got ("Pending", "Searching",
 * "Completed", "Partially completed", "Failed"), then what it found or is doing ("Contact found",
 * "Searching: step 2 of 6 (Email trail)", "Stopped at the time limit"), the reason when there is one,
 * and how many of its sources could be read. A failed or partial search has Try again or Search again.
 * Render only: the words come from `rowDiscovery()`.
 */
export function DiscoveryStatus({
  info,
  company,
  onRetry,
}: {
  info: RowDiscovery;
  company: string;
  /** Left out while a run is going, when nothing can be searched again. */
  onRetry?: () => void;
}) {
  const { state, status, progress, coverage, retry } = info;
  if (state === "not-started" || status === null) return <span className="block text-[15px] leading-6 text-subtle">{SEARCH_STATE_WORDS["not-started"]}</span>;
  const { mark, chip } = TONES[state];
  return (
    <span className="flex min-w-0 flex-col items-start gap-1">
      <span
        className={cn(
          // A pill on one line; a rounded box (not a squashed pill) when a narrow column wraps it.
          "inline-flex max-w-full items-center gap-1.5 rounded-[14px] border py-1 pr-2.5 pl-2 text-[13px] leading-tight font-semibold",
          chip,
        )}
      >
        <span aria-hidden="true" className="flex size-4 shrink-0 items-center justify-center">
          {mark}
        </span>
        <span className="min-w-0">{SEARCH_STATE_WORDS[state]}</span>
      </span>
      {state !== "pending" && state !== "failed" && (
        <span className={cn("block text-[15px] leading-snug wrap-anywhere", state === "searching" ? "text-muted" : "font-semibold text-ink")}>{status.text}</span>
      )}
      {progress && <StepBar step={progress.step} of={progress.of} />}
      {status.detail && <span className="block text-sm leading-snug wrap-anywhere text-muted">{status.detail}</span>}
      {coverage && coverage.total > 0 && <span className="block text-[13px] text-muted">{DISCOVERY_TEXT.coverage(coverage.checked, coverage.total)}</span>}
      {retry && onRetry && (
        <button
          type="button"
          onClick={onRetry}
          className="-ml-2 inline-flex min-h-8 cursor-pointer items-center gap-1 rounded-lg px-2 text-[15px] font-semibold text-navy underline-offset-2 transition-colors hover:bg-mist hover:underline max-md:min-h-11"
        >
          <Icon name="refresh" size={14} className="shrink-0" />
          {retry}
          <span className="sr-only"> {company}</span>
        </button>
      )}
    </span>
  );
}
