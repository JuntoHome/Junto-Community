"use client";

import { type ReactNode, useEffect, useId, useRef, useState } from "react";
import { buttonClasses } from "@/components/ui/button";
import { Icon, type IconName } from "@/components/ui/icon";
import { cn } from "@/lib/cn";

/**
 * A button that opens a small panel under it (Columns, Export). Esc closes it and gives focus back
 * to the button; a click or a Tab outside closes it too. The panel is ordinary buttons and tick
 * boxes, so Tab moves through it. A choice that ends it (an export) has `data-closes-menu`. While
 * `disabled` it is only `aria-disabled`, so focus that came back to it stays.
 */
export function Menu({ label, icon, disabled, children }: { label: string; icon: IconName; disabled?: boolean; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const panelId = useId();

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: PointerEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener("pointerdown", onPointerDown);
    return () => document.removeEventListener("pointerdown", onPointerDown);
  }, [open]);

  const close = () => {
    setOpen(false);
    buttonRef.current?.focus();
  };

  return (
    <div
      ref={rootRef}
      className="relative max-sm:flex-1"
      onKeyDown={(event) => {
        if (event.key !== "Escape" || !open) return;
        event.stopPropagation();
        close();
      }}
      onBlur={(event) => {
        // Focus went somewhere else on the page, not out of the window or to nothing.
        if (event.relatedTarget && !rootRef.current?.contains(event.relatedTarget)) setOpen(false);
      }}
    >
      <button
        ref={buttonRef}
        type="button"
        aria-disabled={disabled || undefined}
        onClick={() => {
          if (!disabled) setOpen(!open);
        }}
        aria-expanded={open}
        aria-controls={panelId}
        className={buttonClasses("subtle", "xs", "w-full cursor-pointer px-3! aria-disabled:cursor-default aria-disabled:opacity-50")}
      >
        <Icon name={icon} size={16} className="shrink-0" />
        {label}
        <Icon name="chevronDown" size={14} className={cn("shrink-0 text-muted transition-transform motion-reduce:transition-none", open && "rotate-180")} />
      </button>
      <div
        id={panelId}
        role="group"
        aria-label={label}
        hidden={!open}
        // The choice's own handler has run by now.
        onClick={(event) => {
          if ((event.target as Element).closest("[data-closes-menu]")) close();
        }}
        className="absolute top-full right-0 z-40 mt-1.5 w-72 max-w-[calc(100vw-3rem)] rounded-xl border border-sand bg-white p-2 shadow-card max-sm:right-auto max-sm:left-0 max-sm:group-last/toolbar:right-0"
      >
        {open && children}
      </div>
    </div>
  );
}
