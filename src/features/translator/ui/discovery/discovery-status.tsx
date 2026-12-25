import type { ReactNode } from "react";
import { Icon } from "@/components/ui/icon";
import { cn } from "@/lib/cn";
import type { StatusView } from "../../discovery";

/**
 * Each status's chip: a shape as well as a colour, and the words inside it, so a status never
 * relies on colour alone. The mark is decorative: the words say it.
 */
const TONES: Record<StatusView["kind"], { mark: ReactNode; chip: string }> = {
  queued: {
    mark: <Icon name="clock" size={13} />,
    chip: "border-sand bg-ivory text-slate",
  },
  searching: {
    // A small spinner; with reduced motion it is a still ring.
    mark: <span className="block size-3 rounded-full border-2 border-current border-t-transparent motion-safe:animate-spin" />,
    chip: "border-fog bg-mist text-ink",
  },
  found: { mark: <Icon name="check" size={13} strokeWidth={2.75} />, chip: "border-sage-border bg-sage text-green" },
  "next-best": { mark: <Icon name="arrowRight" size={13} strokeWidth={2.5} />, chip: "border-navy-soft/30 bg-mist text-navy" },
  "leads-only": { mark: <Icon name="info" size={13} strokeWidth={2.5} />, chip: "border-peach-border bg-white text-peach-text" },
  // Finished, with a gap the words name. Not a ring: that reads as a search still running.
  incomplete: {
    mark: <Icon name="info" size={13} strokeWidth={2.5} />,
    chip: "border-fog bg-white text-ink",
  },
  "not-searched": { mark: <Icon name="clock" size={13} />, chip: "border-sand bg-white text-slate" },
  "not-found": { mark: <span className="block h-0.5 w-2.5 rounded-full bg-current" />, chip: "border-sand bg-white text-slate" },
  failed: { mark: <Icon name="alert" size={13} strokeWidth={2.5} />, chip: "border-red-200 bg-red-50 text-red-800" },
};

/**
 * One row's Find contacts status (TR-66): "Queued", "Searching: step 2 of 6 (Email trail)",
 * "Contact found", "Next best option", "Leads only", "Not searched",
 * "Not found", the named gap of a search that couldn't cover every step ("Stopped at the time
 * limit") or "Couldn't search", both with the reason. Render only: the words come from `statusView()`.
 */
export function DiscoveryStatus({ status, className }: { status: StatusView; className?: string }) {
  const { mark, chip } = TONES[status.kind];
  return (
    <span className={cn("flex min-w-0 flex-col items-start gap-1", className)}>
      <span
        className={cn(
          // A pill on one line; a rounded box (not a squashed pill) when a narrow column wraps it.
          "inline-flex max-w-full items-center gap-1.5 rounded-[14px] border py-1 pr-3 pl-2 text-sm leading-tight font-semibold",
          chip,
        )}
      >
        <span aria-hidden="true" className="flex size-4 shrink-0 items-center justify-center">
          {mark}
        </span>
        <span className="min-w-0 wrap-anywhere">{status.text}</span>
      </span>
      {status.detail && <span className="block text-[15px] wrap-anywhere text-muted">{status.detail}</span>}
    </span>
  );
}
