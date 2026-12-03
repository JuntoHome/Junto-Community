"use client";

import { type RefObject, useLayoutEffect } from "react";

/** The smallest height the chat card gets, in pixels, so it stays usable on a short screen. */
export const FIT_MIN_HEIGHT = 440;
/** The space left under the card at the bottom of the window, in pixels. */
export const FIT_GAP = 20;

/**
 * The height that makes an element starting `top` pixels down the page end `gap` pixels above the
 * bottom of a window `viewportHeight` pixels tall, never less than `min`.
 */
export function fitHeight(viewportHeight: number, top: number, { gap = FIT_GAP, min = FIT_MIN_HEIGHT } = {}): number {
  return Math.max(min, Math.floor(viewportHeight - top - gap));
}

/**
 * Sizes the element so it runs from where it starts on the page to just above the bottom of the
 * window, so the whole chat (the conversation, "Your search" and the message box) fits on screen
 * without scrolling the page, whatever the browser's toolbars and the content above take. It
 * measures again when the window or the visible area (a phone's toolbars) resizes, and when the
 * page above changes height (a note, a banner). On a very short screen it keeps `FIT_MIN_HEIGHT`
 * and the page scrolls. The height is set on the element directly, so nothing re-renders.
 */
export function useFitToViewport(ref: RefObject<HTMLElement | null>, enabled = true): void {
  useLayoutEffect(() => {
    const element = ref.current;
    if (!enabled || !element) return;
    const fit = () => {
      const viewportHeight = window.visualViewport?.height ?? window.innerHeight;
      const top = element.getBoundingClientRect().top + window.scrollY;
      const height = `${fitHeight(viewportHeight, top)}px`;
      if (element.style.height !== height) element.style.height = height;
    };
    fit();
    window.addEventListener("resize", fit);
    window.visualViewport?.addEventListener("resize", fit);
    // The page above can change height without a resize. Setting the same height again does
    // nothing, so watching the body can't loop.
    const observer = new ResizeObserver(fit);
    observer.observe(document.body);
    return () => {
      window.removeEventListener("resize", fit);
      window.visualViewport?.removeEventListener("resize", fit);
      observer.disconnect();
    };
  }, [ref, enabled]);
}
