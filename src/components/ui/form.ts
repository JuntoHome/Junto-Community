import { cn } from "@/lib/cn";

const fieldClasses = cn(
  "rounded-md border border-field bg-white px-4 text-base text-ink transition-colors",
  // A focused field gets a navy border and a soft gold ring, the same as the chat box, so it is easy to spot.
  "hover:border-slate focus:border-navy focus:ring-3 focus:ring-gold/50 focus:outline-none aria-invalid:border-red-700",
);

/** Text inputs on light backgrounds (admin forms). */
export const inputClasses = cn("h-12", fieldClasses);

/** Multi-line text on light backgrounds. Set the height with `rows`. */
export const textareaClasses = cn("resize-y py-3 leading-relaxed", fieldClasses);
