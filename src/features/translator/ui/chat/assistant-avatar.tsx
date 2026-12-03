import { useId } from "react";
import { cn } from "@/lib/cn";

/**
 * Colors drawn inside the avatar. Written out (not theme variables or Tailwind classes) so the
 * avatar draws the same in every browser, even before the page's styles have loaded.
 */
const COLORS = {
  gold: "#e9a23b",
  goldGlow: "#f4bf6f",
  navy: "#142b4f",
  ink: "#1b2b45",
  hair: "#3a2a22",
  skin: "#f6cfaa",
  skinShade: "#e9b48c",
  cheek: "#f08f7d",
  mouth: "#b4523b",
} as const;

/**
 * The search assistant's avatar: an emoji-style woman with a headset on a gold circle, like a
 * friendly helpdesk. The whole picture, circle included, is one SVG with its own size, so it
 * never depends on a stylesheet. Her eyes blink now and then. While the AI thinks (`thinking`), a
 * soft ring pulses around her. With `online`, a small green dot sits on the edge (the chat header).
 * Decorative: screen readers get "AI:" from each message, and the AI says it is an AI if asked.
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
  // Ids for the SVG's gradient and circle clip, unique per avatar and safe inside url(#...).
  const uid = useId().replace(/[^a-zA-Z0-9_-]/g, "");
  const ids = { background: `assistant-bg-${uid}`, circle: `assistant-clip-${uid}` };
  return (
    <span aria-hidden="true" className={cn("relative inline-flex shrink-0", className)} style={{ width: size, height: size }}>
      {thinking && <span className="absolute inset-0 rounded-full bg-gold/40 motion-safe:animate-ping" />}
      <svg width={size} height={size} viewBox="5 6 30 30" fill="none" className="relative block">
        <defs>
          <linearGradient id={ids.background} x1="0" y1="0" x2="1" y2="1">
            <stop offset="0" stopColor={COLORS.gold} />
            <stop offset="1" stopColor={COLORS.goldGlow} />
          </linearGradient>
          <clipPath id={ids.circle}>
            <circle cx="20" cy="21" r="15" />
          </clipPath>
        </defs>
        <g clipPath={`url(#${ids.circle})`}>
          <rect x="5" y="6" width="30" height="30" fill={`url(#${ids.background})`} />
          {/* Hair, behind the face */}
          <path d="M8.6 22.5C8.6 13.6 13.6 8 20 8s11.4 5.6 11.4 14.5v8.3c0 .9-.7 1.6-1.6 1.6H10.2c-.9 0-1.6-.7-1.6-1.6z" fill={COLORS.hair} />
          {/* Shoulders, a navy top with a gold collar line */}
          <path d="M6.5 41c.8-6.6 6.3-10.2 13.5-10.2S32.7 34.4 33.5 41z" fill={COLORS.navy} />
          <path d="M17.4 30.8 20 34l2.6-3.2" stroke={COLORS.goldGlow} strokeWidth="1" />
          <path d="M17.2 26.5h5.6v4.6c0 1.2-1.3 2.2-2.8 2.2s-2.8-1-2.8-2.2z" fill={COLORS.skinShade} />
          {/* Face and fringe */}
          <ellipse cx="20" cy="20.6" rx="7.6" ry="8.6" fill={COLORS.skin} />
          <path d="M12.3 19.2c.6-5.6 4-9 8.2-9 4.6 0 7.6 3.4 7.4 8.4-3.6-.4-6.9-2.2-8.6-4.8-1.4 2.7-3.9 4.6-7 5.4z" fill={COLORS.hair} />
          <g className="origin-center [transform-box:fill-box] motion-safe:animate-blink">
            <ellipse cx="17.1" cy="21.4" rx="1.05" ry="1.35" fill={COLORS.ink} />
            <ellipse cx="22.9" cy="21.4" rx="1.05" ry="1.35" fill={COLORS.ink} />
          </g>
          <circle cx="15.3" cy="24.2" r="1.3" fill={COLORS.cheek} opacity="0.45" />
          <circle cx="24.7" cy="24.2" r="1.3" fill={COLORS.cheek} opacity="0.45" />
          <path d="M17.7 25.3c1.3 1.15 3.3 1.15 4.6 0" stroke={COLORS.mouth} strokeWidth="1.15" strokeLinecap="round" />
          {/* Headset */}
          <path d="M11.4 21.2a8.6 8.6 0 0 1 17.2 0" stroke={COLORS.navy} strokeWidth="1.5" />
          <rect x="9.8" y="19.4" width="3.1" height="5.4" rx="1.55" fill={COLORS.navy} />
          <rect x="27.1" y="19.4" width="3.1" height="5.4" rx="1.55" fill={COLORS.navy} />
          <path d="M28.6 24.6c0 2.9-2.3 4.4-5.2 4.4" stroke={COLORS.navy} strokeWidth="1.15" strokeLinecap="round" />
          <circle cx="22.9" cy="29" r="1.05" fill={COLORS.navy} />
        </g>
      </svg>
      {online && (
        <span className="absolute -right-0.5 -bottom-0.5 size-3 rounded-full border-2 border-white bg-[#22a55b]" />
      )}
    </span>
  );
}
