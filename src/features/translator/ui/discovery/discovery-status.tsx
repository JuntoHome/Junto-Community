import type { ReactNode } from "react";
import { Icon } from "@/components/ui/icon";
import { cn } from "@/lib/cn";
import type { StatusView } from "../../discovery";

/**
 * Each status's mark: a shape as well as a colour, and the words beside it, so a status never
 * relies on colour alone. Decorative: the words say it.
 */
const MARKS: Record<StatusView["kind"], { mark: ReactNode; className: string }> = {
  queued: { mark: "…", className: "bg-ivory text-slate" },
  searching: {
    mark: <span className="block size-2 animate-pulse rounded-full bg-current motion-reduce:animate-none" />,
    className: "bg-mist text-navy",
  },
  found: { mark: <Icon name="check" size={12} />, className: "bg-sage text-green" },
  "next-best": { mark: "↪", className: "bg-peach-soft text-peach-text" },
  "not-found": { mark: "–", className: "bg-ivory text-slate" },
  failed: { mark: "!", className: "bg-red-50 text-red-800" },
};

/**
 * One row's Find contacts status (TR-66): "Queued", "Searching: step 2 of 6 (Email trail)",
 * "Contact found", "Next best option", "Not found" or "Couldn't search" with the reason. Render
 * only: the words come from `statusView()`.
 */
export function DiscoveryStatus({ status, className }: { status: StatusView; className?: string }) {
  const { mark, className: markClass } = MARKS[status.kind];
  return (
    <span className={cn("flex min-w-0 items-start gap-2 text-[15px]", className)}>
      <span
        aria-hidden="true"
        className={cn("mt-0.5 flex size-[18px] shrink-0 items-center justify-center rounded-full text-xs font-bold", markClass)}
      >
        {mark}
      </span>
      <span className="min-w-0 wrap-anywhere">
        <span className="font-semibold text-ink">{status.text}</span>
        {status.detail && <span className="block text-muted">{status.detail}</span>}
      </span>
    </span>
  );
}
