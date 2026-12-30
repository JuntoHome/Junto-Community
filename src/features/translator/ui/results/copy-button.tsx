"use client";

import { useEffect, useState } from "react";
import { Icon } from "@/components/ui/icon";
import { cn } from "@/lib/cn";
import { copyText } from "./copy-text";
import { Tooltip } from "./tooltip";

// Plain language, no em-dashes.
const TEXT = {
  copy: { email: "Copy email", phone: "Copy phone", page: "Copy address" },
  copied: "Copied",
  failed: "Couldn't copy. Select the text instead.",
} as const;

/** How long "Copied" shows. */
const SHOWN_MS = 2000;

/** Copies one value: an icon with a tooltip that says "Copied" for a moment, also to screen readers. */
export function CopyButton({ value, kind }: { value: string; kind: keyof typeof TEXT.copy }) {
  const [state, setState] = useState<"idle" | "copied" | "failed">("idle");
  useEffect(() => {
    if (state === "idle") return;
    const timer = setTimeout(() => setState("idle"), SHOWN_MS);
    return () => clearTimeout(timer);
  }, [state]);

  return (
    <span className="group/tip relative inline-flex shrink-0">
      <button
        type="button"
        onClick={async () => setState((await copyText(value)) ? "copied" : "failed")}
        className={cn(
          "inline-flex size-7 cursor-pointer items-center justify-center rounded-md transition-colors hover:bg-mist hover:text-navy max-md:size-11",
          state === "copied" ? "text-green" : "text-muted",
        )}
      >
        <Icon name={state === "copied" ? "check" : "copy"} size={15} />
        <span className="sr-only">
          {TEXT.copy[kind]} {value}
        </span>
      </button>
      <Tooltip side="right" open={state !== "idle"}>
        {state === "idle" ? TEXT.copy[kind] : TEXT[state]}
      </Tooltip>
      <span role="status" className="sr-only">
        {state === "idle" ? "" : TEXT[state]}
      </span>
    </span>
  );
}
