import type { ReactNode } from "react";
import { cn } from "@/lib/cn";

/**
 * A small label beside an icon button, on hover and keyboard focus. Put it in a `group/tip relative`
 * wrapper with the button. Decorative: the button has the same words for screen readers. It opens to
 * the side, not above, so the table's sticky header and its scrolling box never cut it off. (Above on
 * a phone, where there is no room beside.) Hidden, it takes no room, so it can't widen the page.
 */
export function Tooltip({ side, open = false, children }: { side: "left" | "right"; open?: boolean; children: ReactNode }) {
  return (
    <span
      aria-hidden="true"
      className={cn(
        "pointer-events-none absolute top-1/2 z-30 w-max max-w-56 -translate-y-1/2 rounded-md bg-ink px-2 py-1 text-left text-[13px] leading-snug font-semibold text-white shadow-sm",
        side === "left" ? "right-full mr-2" : "left-full ml-1.5 max-md:top-auto max-md:right-0 max-md:bottom-full max-md:left-auto max-md:translate-y-0",
        !open && "hidden group-focus-within/tip:block group-hover/tip:block",
      )}
    >
      {children}
    </span>
  );
}
