import { cn } from "@/lib/cn";

/** Colors drawn inside the avatar. The background and the navy come from the theme. */
const HAIR = "#3a2a22";
const SKIN = "#f6cfaa";
const SKIN_SHADE = "#e9b48c";
const CHEEK = "#f08f7d";
const MOUTH = "#b4523b";

/**
 * The search assistant's avatar: an emoji-style woman with a headset, on the gold gradient, like
 * a friendly helpdesk. It stays an AI: the chat header puts an "AI" label beside the assistant's
 * name, and the AI says it is an AI if asked (prompt 2.0). Her eyes blink now and then. While the
 * AI thinks (`thinking`), a soft ring pulses around her. With `online`, a small green dot sits on
 * the edge (the chat header). Decorative: screen readers get "AI:" from each message.
 * Every animation runs only for users who haven't asked for reduced motion.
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
      {thinking && <span className="absolute inset-0 rounded-full bg-gold/40 motion-safe:animate-ping" />}
      <span className="relative size-full overflow-hidden rounded-full bg-linear-to-br from-gold to-gold-glow shadow-sm shadow-gold/30">
        <svg viewBox="5 6 30 30" className="size-full" fill="none">
          {/* Hair, behind the face */}
          <path d="M8.6 22.5C8.6 13.6 13.6 8 20 8s11.4 5.6 11.4 14.5v8.3c0 .9-.7 1.6-1.6 1.6H10.2c-.9 0-1.6-.7-1.6-1.6z" fill={HAIR} />
          {/* Shoulders, a navy top with a gold collar line */}
          <path d="M6.5 41c.8-6.6 6.3-10.2 13.5-10.2S32.7 34.4 33.5 41z" fill="var(--color-navy)" />
          <path d="M17.4 30.8 20 34l2.6-3.2" stroke="var(--color-gold-glow)" strokeWidth="1" />
          <path d="M17.2 26.5h5.6v4.6c0 1.2-1.3 2.2-2.8 2.2s-2.8-1-2.8-2.2z" fill={SKIN_SHADE} />
          {/* Face and fringe */}
          <ellipse cx="20" cy="20.6" rx="7.6" ry="8.6" fill={SKIN} />
          <path d="M12.3 19.2c.6-5.6 4-9 8.2-9 4.6 0 7.6 3.4 7.4 8.4-3.6-.4-6.9-2.2-8.6-4.8-1.4 2.7-3.9 4.6-7 5.4z" fill={HAIR} />
          <g className="origin-center [transform-box:fill-box] motion-safe:animate-blink">
            <ellipse cx="17.1" cy="21.4" rx="1.05" ry="1.35" fill="var(--color-ink)" />
            <ellipse cx="22.9" cy="21.4" rx="1.05" ry="1.35" fill="var(--color-ink)" />
          </g>
          <circle cx="15.3" cy="24.2" r="1.3" fill={CHEEK} opacity="0.45" />
          <circle cx="24.7" cy="24.2" r="1.3" fill={CHEEK} opacity="0.45" />
          <path d="M17.7 25.3c1.3 1.15 3.3 1.15 4.6 0" stroke={MOUTH} strokeWidth="1.15" strokeLinecap="round" />
          {/* Headset */}
          <path d="M11.4 21.2a8.6 8.6 0 0 1 17.2 0" stroke="var(--color-navy)" strokeWidth="1.5" />
          <rect x="9.8" y="19.4" width="3.1" height="5.4" rx="1.55" fill="var(--color-navy)" />
          <rect x="27.1" y="19.4" width="3.1" height="5.4" rx="1.55" fill="var(--color-navy)" />
          <path d="M28.6 24.6c0 2.9-2.3 4.4-5.2 4.4" stroke="var(--color-navy)" strokeWidth="1.15" strokeLinecap="round" />
          <circle cx="22.9" cy="29" r="1.05" fill="var(--color-navy)" />
        </svg>
      </span>
      {online && (
        <span className="absolute -right-0.5 -bottom-0.5 size-3 rounded-full border-2 border-white bg-[#22a55b]" />
      )}
    </span>
  );
}
