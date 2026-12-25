"use client";

import { useSyncExternalStore } from "react";
import type { TableRoom } from "./table-view";

/** From these widths up: the table (Tailwind's `md`), then its wider columns. */
const ROOMS = [
  { query: "(min-width: 100rem)", room: "wide" },
  { query: "(min-width: 90rem)", room: "regular" },
  { query: "(min-width: 48rem)", room: "compact" },
] as const satisfies readonly { query: string; room: TableRoom }[];

function subscribe(onChange: () => void): () => void {
  const lists = ROOMS.map(({ query }) => window.matchMedia(query));
  for (const list of lists) list.addEventListener("change", onChange);
  return () => {
    for (const list of lists) list.removeEventListener("change", onChange);
  };
}

const read = (): TableRoom | "cards" => ROOMS.find(({ query }) => window.matchMedia(query).matches)?.room ?? "cards";

/** How the shortlist is shown at this window size: as cards on a phone, else a table with this much room. Only one is rendered. */
export function useTableRoom(): TableRoom | "cards" {
  return useSyncExternalStore(subscribe, read, () => "compact");
}
