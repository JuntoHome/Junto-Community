import { Icon } from "@/components/ui/icon";
import { cn } from "@/lib/cn";
import { isStepAvailable, STEPS, type StepId } from "./steps";

/**
 * The row of steps, as one rounded bar of pills. The current step is filled; done steps show a
 * tick and can be reopened; steps whose earlier steps aren't done yet are disabled.
 *
 * On a phone only the current step shows its label, so the row always fits; the others keep
 * theirs for screen readers. The other pills are narrower there (36px, still easy to tap at 44px
 * tall), so the current label shows in full even at 320px instead of being cut to "Re...".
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
  return (
    <nav aria-label="Translator steps">
      <ol className="flex gap-0.5 rounded-full border border-sand/80 bg-white p-1 shadow-soft sm:gap-1">
        {STEPS.map((step, i) => {
          const isCurrent = step.id === current;
          const isDone = done.has(step.id);
          const available = isStepAvailable(step.id, done);
          return (
            <li key={step.id} className={cn("min-w-0 sm:flex-1 sm:basis-0", isCurrent ? "flex-1" : "shrink-0 sm:shrink")}>
              <button
                type="button"
                onClick={() => onSelect(step.id)}
                disabled={!available}
                aria-current={isCurrent ? "step" : undefined}
                className={cn(
                  "flex min-h-11 w-full items-center justify-center gap-2 rounded-full px-1.5 text-[15px] transition-colors sm:px-3",
                  isCurrent
                    ? "bg-navy px-2.5 font-semibold text-white shadow-sm"
                    : available
                      ? "cursor-pointer font-medium text-navy hover:bg-mist"
                      : "cursor-not-allowed text-subtle",
                )}
              >
                <span
                  className={cn(
                    "flex size-6 shrink-0 items-center justify-center rounded-full text-[13px] font-semibold",
                    isCurrent
                      ? "bg-gold text-navy-deep"
                      : isDone
                        ? "bg-sage text-green"
                        : available
                          ? "bg-mist text-navy"
                          : "bg-ivory",
                  )}
                >
                  {isDone && !isCurrent ? <Icon name="check" size={14} /> : i + 1}
                </span>
                <span className={isCurrent ? "truncate" : "max-sm:sr-only sm:truncate"}>
                  {step.label}
                  {isDone && <span className="sr-only"> (done)</span>}
                </span>
              </button>
            </li>
          );
        })}
      </ol>
    </nav>
  );
}
