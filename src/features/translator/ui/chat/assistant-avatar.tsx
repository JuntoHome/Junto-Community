import { Icon } from "@/components/ui/icon";
import { cn } from "@/lib/cn";

/**
 * The search assistant's avatar: a blue gradient circle with a sparkle, the usual mark for an AI
 * helper. While the AI thinks (`thinking`), a soft ring pulses around it. With `online`, a small
 * green dot sits on the edge (the chat header). Decorative: screen readers get "AI:" from each
 * message, and the AI says it is an AI if asked. The pulse runs only for users who haven't asked
 * for reduced motion.
 */
export function AssistantAvatar({
  size = 32,
  thinking = false,
  online = false,
  className,
}: {
  size?: number;
  thinking?: boolean;
  online?: boolean;
  className?: string;
}) {
  return (
    <span aria-hidden="true" className={cn("relative inline-flex shrink-0", className)} style={{ width: size, height: size }}>
      {thinking && <span className="absolute inset-0 rounded-full bg-navy/30 motion-safe:animate-ping" />}
      <span className="relative flex size-full items-center justify-center rounded-full bg-linear-to-br from-navy-soft to-navy-deep text-white shadow-sm ring-1 ring-white/40 ring-inset">
        <Icon name="sparkles" size={Math.round(size * 0.5)} />
      </span>
      {online && <span className="absolute -right-0.5 -bottom-0.5 size-3 rounded-full border-2 border-white bg-green-600" />}
    </span>
  );
}
