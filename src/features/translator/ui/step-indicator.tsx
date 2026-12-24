import { Icon } from "@/components/ui/icon";
import { cn } from "@/lib/cn";
import { isStepAvailable, STEPS, type StepId } from "./steps";

/** How a step looks: done (a green tick), the current one (filled blue with a soft ring), or still to come. */
type StepLook = "done" | "current" | "upcoming" | "locked";

const CIRCLE: Record<StepLook, string> = {
  done: "border-green-600 bg-green-600 text-white",
  current: "border-navy bg-navy text-white ring-4 ring-navy/15",
  upcoming: "border-field bg-white text-muted",
  locked: "border-sand bg-ivory text-subtle",
};

const LABEL: Record<StepLook, string> = {
  done: "font-medium text-ink",
  current: "font-semibold text-navy",
  upcoming: "font-medium text-muted",
  locked: "font-medium text-subtle",
};

/**
 * The row of steps, as a horizontal stepper in a white card: numbered circles joined by lines.
 * Done steps show a green tick and can be reopened; the current step is filled blue; steps whose
 * earlier steps aren't done yet are disabled. The line after a done step fills in green.
 *
 * Labels show from md up; from sm to md only the current step's. On a phone the row is only the
 * circles and lines, so it fits at 320px, with "Step 3 of 5 · Criteria" under it. Hidden labels
 * stay for screen readers, and every button is at least 44px tall, so it is easy to tap.
 */
export function StepIndicator({
  current,
  done,
  onSelect,
}: {
  current: StepId;
  done: ReadonlySet<StepId>;
  onSelect: (id: StepId) => void;
}) {
  const currentIndex = STEPS.findIndex((step) => step.id === current);
  return (
    <nav aria-label="Translator steps" className="rounded-xl border border-sand bg-white px-2 py-1.5 shadow-soft sm:px-4 sm:py-2">
      <ol className="flex items-center">
        {STEPS.map((step, i) => {
          const isCurrent = step.id === current;
          const isDone = done.has(step.id);
          const available = isStepAvailable(step.id, done);
          const look: StepLook = isCurrent ? "current" : isDone ? "done" : available ? "upcoming" : "locked";
          const last = i === STEPS.length - 1;
          return (
            // From sm to md the current step keeps its full width (its label shows in full); the lines shrink instead.
            <li key={step.id} className={cn("flex min-w-0 items-center", !last && "flex-1", isCurrent && "sm:max-md:min-w-max")}>
              <button
                type="button"
                onClick={() => onSelect(step.id)}
                disabled={!available}
                aria-current={isCurrent ? "step" : undefined}
                className={cn(
                  "group flex min-h-11 min-w-0 shrink-0 items-center gap-2.5 rounded-lg px-0.5 text-sm transition-colors sm:px-2",
                  available && !isCurrent ? "cursor-pointer hover:bg-ivory" : !available && "cursor-not-allowed",
                )}
              >
                <span
                  className={cn(
                    "flex size-8 shrink-0 items-center justify-center rounded-full border text-[13px] font-semibold tabular-nums transition-all duration-300 motion-reduce:transition-none",
                    CIRCLE[look],
                  )}
                >
                  {isDone && !isCurrent ? <Icon name="check" size={15} strokeWidth={2.5} /> : i + 1}
                </span>
                <span className={cn("flex min-w-0 flex-col text-left leading-tight", isCurrent ? "max-sm:sr-only" : "max-md:sr-only")}>
                  <span className="text-[11px] font-medium tracking-wide text-subtle uppercase max-lg:hidden">
                    Step {i + 1}
                  </span>
                  <span className={cn("truncate transition-colors", LABEL[look])}>
                    {step.label}
                    {isDone && <span className="sr-only"> (done)</span>}
                  </span>
                </span>
              </button>
              {!last && (
                <span aria-hidden="true" className="mx-1 h-0.5 min-w-3 flex-1 overflow-hidden rounded-full bg-sand sm:mx-2">
                  <span
                    className={cn(
                      "block h-full rounded-full bg-green-600 transition-[width] duration-500 ease-out motion-reduce:transition-none",
                      isDone ? "w-full" : "w-0",
                    )}
                  />
                </span>
              )}
            </li>
          );
        })}
      </ol>
      {/* On a phone the labels are hidden, so the current step is named here (screen readers have the buttons). */}
      <p aria-hidden="true" className="px-1 pb-1 text-xs text-muted sm:hidden">
        Step {currentIndex + 1} of {STEPS.length} · <span className="font-semibold text-navy">{STEPS[currentIndex]?.label}</span>
      </p>
    </nav>
  );
}
