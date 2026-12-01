import { Icon } from "@/components/ui/icon";
import { cn } from "@/lib/cn";
import { isStepAvailable, STEPS, type StepId } from "./steps";

/**
 * The numbered row of steps. The current step is highlighted; done steps show a tick and
 * can be reopened; steps whose earlier steps aren't done yet are disabled.
 *
 * On a phone only the current step shows its label, so the row always fits; the others keep
 * theirs for screen readers.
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
      <ol className="flex gap-2">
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
                  "flex min-h-12 w-full items-center gap-2.5 rounded-xl border px-2.5 text-left text-[15px] transition-colors sm:px-3.5 lg:px-4",
                  isCurrent
                    ? "border-navy bg-navy font-semibold text-white"
                    : available
                      ? "cursor-pointer border-sand bg-white text-navy hover:border-fog hover:bg-mist"
                      : "cursor-not-allowed border-sand text-subtle",
                )}
              >
                <span
                  className={cn(
                    "flex size-6 shrink-0 items-center justify-center rounded-full text-sm",
                    isCurrent
                      ? "bg-gold font-bold text-navy-deep"
                      : isDone
                        ? "bg-sage text-green"
                        : available
                          ? "bg-mist font-semibold text-navy"
                          : "sm:w-auto",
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
