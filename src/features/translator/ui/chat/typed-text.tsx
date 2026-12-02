"use client";

import { useEffect, useRef, useState } from "react";

/** The shortest and longest a reply takes to type out, in milliseconds. */
const MIN_TYPING_MS = 500;
const MAX_TYPING_MS = 2400;
/** Time per character before the limits above. */
const MS_PER_CHAR = 16;

/** How long `text` takes to type out: about 16 ms a character, from half a second to 2.4 seconds. */
export function typingDuration(text: string): number {
  return Math.min(MAX_TYPING_MS, Math.max(MIN_TYPING_MS, text.length * MS_PER_CHAR));
}

/** The part of `text` shown `elapsed` ms into typing it: whole characters, never past the end. */
export function typedPrefix(text: string, elapsed: number): string {
  const share = Math.min(1, Math.max(0, elapsed / typingDuration(text)));
  return text.slice(0, Math.ceil(text.length * share));
}

const prefersReducedMotion = () =>
  typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;

/**
 * The assistant's reply, written out as if someone were typing it, with a blinking caret. Only
 * the look: the full text is there for screen readers from the start (the typed copy is hidden
 * from them), and the chat's live region still reads the whole reply once. With reduced motion,
 * or when `animate` is false, the text shows at once. A click shows the rest straight away.
 * `onProgress` runs as the text grows (to keep it in view) and `onDone` once, when it is all shown.
 */
export function TypedText({
  text,
  animate,
  onProgress,
  onDone,
}: {
  text: string;
  animate: boolean;
  onProgress?: () => void;
  onDone?: () => void;
}) {
  const [shown, setShown] = useState(() => (animate && !prefersReducedMotion() ? "" : text));
  // `animate` turning false (a newer reply arrived) shows the rest at once.
  const finished = !animate || shown.length >= text.length;
  // The latest callbacks, so the animation doesn't restart when the parent re-renders.
  const callbacks = useRef({ onProgress, onDone });
  useEffect(() => {
    callbacks.current = { onProgress, onDone };
  });

  useEffect(() => {
    if (finished) {
      callbacks.current.onDone?.();
      return;
    }
    const start = performance.now() - (shown.length / text.length) * typingDuration(text);
    let frame = requestAnimationFrame(function tick(now) {
      const next = typedPrefix(text, now - start);
      setShown(next);
      callbacks.current.onProgress?.();
      if (next.length < text.length) frame = requestAnimationFrame(tick);
    });
    return () => cancelAnimationFrame(frame);
    // Runs again only when it finishes (or the text changes), not on every character.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [finished, text]);

  if (finished) return <>{text}</>;
  return (
    <span onClick={() => setShown(text)} className="cursor-text">
      <span className="sr-only">{text}</span>
      <span aria-hidden="true">
        {shown}
        <span className="ml-0.5 inline-block h-[1.05em] w-[2px] translate-y-[3px] rounded-full bg-navy/70 motion-safe:animate-pulse" />
      </span>
    </span>
  );
}
