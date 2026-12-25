import { type KeyboardEvent, type PointerEvent, useRef } from "react";
import { Icon } from "@/components/ui/icon";
import { cn } from "@/lib/cn";
import { clampWidth, type ColumnKey, COLUMNS, MAX_COLUMN_WIDTH, type SortKey, type TableSort } from "./table-view";

// Plain language, no em-dashes.
const TEXT = { resize: (label: string) => `Resize ${label}` } as const;

/** How far one arrow key press resizes a column. */
const KEY_STEP = 16;

/** Numbers (Rank, Score) are right-aligned, and so are the row buttons; text is left-aligned. */
export const RIGHT_ALIGNED: ReadonlySet<ColumnKey> = new Set(["rank", "score", "actions"]);

/**
 * One column's heading: its name, a sort button when it can be sorted (the arrow shows which way,
 * and a faint one on hover that it can be), and a line on its right edge that resizes it by dragging
 * or with the arrow keys. While dragging, only the column itself is resized (`onDrag`); the table's
 * state changes once, at the end (`onResize`), so a long list stays quick.
 */
export function ColumnHeader({
  column,
  sort,
  className,
  hideLabel,
  onSort,
  onDrag,
  onResize,
}: {
  column: ColumnKey;
  sort: TableSort;
  className?: string;
  /** Too narrow for its name: screen readers still hear it. */
  hideLabel?: boolean;
  onSort: (key: SortKey) => void;
  onDrag: (key: ColumnKey, width: number) => void;
  onResize: (key: ColumnKey, width: number) => void;
}) {
  const ref = useRef<HTMLTableCellElement>(null);
  const drag = useRef<{ x: number; from: number; to: number } | null>(null);
  const { label, sort: sortKey, min } = COLUMNS[column];
  const active = sortKey !== undefined && sort.key === sortKey;
  const right = RIGHT_ALIGNED.has(column);

  const measured = () => ref.current?.offsetWidth ?? min;
  const resizeProps = {
    onPointerDown: (event: PointerEvent<HTMLSpanElement>) => {
      if (event.button !== 0) return;
      event.preventDefault();
      event.currentTarget.setPointerCapture(event.pointerId);
      drag.current = { x: event.clientX, from: measured(), to: measured() };
    },
    onPointerMove: (event: PointerEvent<HTMLSpanElement>) => {
      if (!drag.current) return;
      drag.current.to = clampWidth(column, drag.current.from + event.clientX - drag.current.x);
      onDrag(column, drag.current.to);
    },
    // Fires after a release and after a cancelled drag, so a resize is never left half done.
    onLostPointerCapture: () => {
      const done = drag.current;
      drag.current = null;
      if (done && done.to !== done.from) onResize(column, done.to);
    },
    onKeyDown: (event: KeyboardEvent<HTMLSpanElement>) => {
      const by = event.key === "ArrowRight" ? KEY_STEP : event.key === "ArrowLeft" ? -KEY_STEP : 0;
      if (by === 0) return;
      event.preventDefault();
      onResize(column, measured() + by);
    },
  };

  return (
    <th
      ref={ref}
      scope="col"
      aria-sort={active ? (sort.direction === "asc" ? "ascending" : "descending") : undefined}
      className={cn("border-b border-sand bg-ivory p-0 text-[13px] font-bold tracking-[0.06em] text-muted uppercase", className)}
    >
      {sortKey ? (
        <button
          type="button"
          onClick={() => onSort(sortKey)}
          className={cn(
            "group/sort flex min-h-11 w-full cursor-pointer items-center gap-1 px-3 text-left font-bold tracking-[0.06em] uppercase transition-colors hover:text-ink",
            right && "justify-end",
            active && "text-ink",
          )}
        >
          <span className="min-w-0 leading-tight">{label}</span>
          <Icon
            name={active && sort.direction === "desc" ? "arrowDown" : "arrowUp"}
            size={13}
            strokeWidth={2.5}
            className={cn("shrink-0", !active && "opacity-0 group-hover/sort:opacity-50 group-focus-visible/sort:opacity-50", right && !active && "-ml-4")}
          />
        </button>
      ) : (
        <span className={cn("flex min-h-11 items-center px-3 leading-tight", right && "justify-end")}>
          <span className={hideLabel ? "sr-only" : undefined}>{label}</span>
        </span>
      )}
      {column !== "actions" && (
        <span
          role="separator"
          aria-orientation="vertical"
          aria-label={TEXT.resize(label)}
          aria-valuemin={min}
          aria-valuemax={MAX_COLUMN_WIDTH}
          tabIndex={0}
          {...resizeProps}
          className="group/resize absolute inset-y-0 right-0 flex w-2.5 cursor-col-resize touch-none justify-end focus-visible:outline-offset-[-3px]"
        >
          <span aria-hidden="true" className="my-3 block w-px bg-sand transition-colors group-hover/resize:w-0.5 group-hover/resize:bg-navy group-active/resize:w-0.5 group-active/resize:bg-navy" />
        </span>
      )}
    </th>
  );
}
