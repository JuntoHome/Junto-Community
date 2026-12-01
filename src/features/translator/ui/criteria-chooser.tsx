"use client";

import type { ReactNode } from "react";

// The strings for the two ways to set the criteria, the chat and the form (TR-43). Plain language, no em-dashes.
export const CHOOSER_TEXT = {
  useForm: "Use the form instead",
  preferClicking: "Prefer clicking?",
  useChat: "Chat with AI instead",
  /** The chat card's heading and the line under it. */
  chatHeading: "Search assistant",
  chatKnows: "Knows the cities, industries and titles in your file",
  /** "499 businesses loaded" */
  loaded: (count: number) => `${count.toLocaleString("en-US")} ${count === 1 ? "business" : "businesses"} loaded`,
  /** The step's description, by mode. The chat's says where the criteria are, which depends on the width. */
  describe: {
    form: "Choose what you need with the form. Nothing is ranked until you confirm.",
    chat: {
      start: "Tell the assistant what you need. It builds your criteria",
      wide: "on the right.",
      narrow: "as you chat.",
      end: "Nothing is ranked until you confirm.",
    },
  },
} as const;

/**
 * A button that looks like a link. It switches the view inside the page and doesn't navigate,
 * so it is a `<button>`, not an `<a>`, for keyboard and screen reader users.
 */
export function SwitchLink({ onClick, children }: { onClick: () => void; children: ReactNode }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="min-h-11 cursor-pointer text-[length:inherit] font-semibold text-navy underline underline-offset-2 hover:text-navy-deep"
    >
      {children}
    </button>
  );
}
