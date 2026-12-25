import type { ReactNode } from "react";
import { Icon } from "@/components/ui/icon";
import { cn } from "@/lib/cn";
import { type Reason, type ReasonKind } from "../ranking/reasons";

// Every string these pieces show. Plain language, no em-dashes.
const TEXT = {
  unknown: "Unknown",
} as const;

/** "Unknown", muted, as real text so it doesn't rely on colour. */
export function Unknown() {
  return <span className="text-subtle italic">{TEXT.unknown}</span>;
}

export function Value({ value }: { value: string | null }) {
  return value === null ? <Unknown /> : <>{value}</>;
}

/** Each kind's mark beside its reason. Decorative: the reason's own words say "(required)" and so on. */
const REASON_MARKS: Record<ReasonKind, { mark: ReactNode; className: string }> = {
  required: { mark: <Icon name="check" size={12} />, className: "bg-sage text-green" },
  preferred: { mark: <Icon name="check" size={12} />, className: "bg-sage text-green" },
  "not-preferred": { mark: <Icon name="close" size={10} />, className: "bg-ivory text-subtle" },
  unknown: { mark: "?", className: "bg-peach-soft text-peach-text" },
  info: { mark: "i", className: "bg-mist text-ink" },
};

/** Why a row is in the list: the reasons exactly as ranking wrote them, each with a mark for its kind. */
export function Reasons({ reasons }: { reasons: readonly Reason[] }) {
  return (
    <ul className="flex flex-col gap-1">
      {reasons.map(({ kind, text }, i) => (
        <li key={i} className={cn("flex min-w-0 items-start gap-2", kind === "not-preferred" && "text-muted")}>
          <span
            aria-hidden="true"
            className={cn(
              "mt-0.5 flex size-[18px] shrink-0 items-center justify-center rounded-full text-xs font-bold",
              REASON_MARKS[kind].className,
            )}
          >
            {REASON_MARKS[kind].mark}
          </span>
          <span className="min-w-0 wrap-anywhere">{text}</span>
        </li>
      ))}
    </ul>
  );
}

/** The score out of 100 as a thin bar under the figure. Decorative: the figure is beside it. */
export function ScoreBar({ score, className }: { score: number; className?: string }) {
  return (
    <span aria-hidden="true" className={cn("block h-1.5 overflow-hidden rounded-full bg-sand", className)}>
      <span className="block h-full rounded-full bg-gold" style={{ width: `${Math.max(0, Math.min(100, score))}%` }} />
    </span>
  );
}
