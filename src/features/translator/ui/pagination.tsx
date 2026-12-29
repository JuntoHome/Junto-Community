"use client";

import { useId } from "react";
import { Icon } from "@/components/ui/icon";
import { cn } from "@/lib/cn";
import { needsPaging, PAGE_SIZES, type PageSize, pageCount, pageItems, showingText } from "./paging";

// Plain language, no em-dashes.
const TEXT = {
  nav: "Shortlist pages",
  previous: "Previous",
  next: "Next",
  page: (page: number) => `Page ${page}`,
  /** "Page 2 of 3", on a phone instead of the page buttons. */
  pageOf: (page: number, count: number) => `Page ${page} of ${count}`,
  rowsPerPage: "Rows per page",
} as const;

/** 44px square, the same border and colours as the row buttons. */
const square =
  "inline-flex size-11 cursor-pointer items-center justify-center rounded-lg border text-[15px] font-semibold transition-colors";
const idle = "border-sand bg-white text-ink hover:border-navy hover:bg-mist";
const current = "border-navy bg-navy text-white";
/** `aria-disabled`, not `disabled`, so focus stays on Next after it takes you to the last page. */
const blocked = "aria-disabled:cursor-not-allowed aria-disabled:opacity-50 aria-disabled:hover:border-sand aria-disabled:hover:bg-white";

/**
 * Under the shortlist: "Showing 1 to 10 of 25", Rows per page (10, 25, 50 or 100), then Previous, the
 * page numbers and Next. Rows per page is hidden when the whole list fits on the smallest page, the
 * page buttons while there is only one page, and on a phone "Page 2 of 3" stands in for the numbers.
 * Render only: the Results step holds the page and the size.
 */
export function Pagination({
  total,
  outOf,
  page,
  size,
  onPage,
  onSize,
}: {
  /** The rows that pass the filters. */
  total: number;
  /** Every row, filters or not. */
  outOf: number;
  page: number;
  size: PageSize;
  onPage: (page: number) => void;
  onSize: (size: PageSize) => void;
}) {
  const sizeId = useId();
  const count = pageCount(total, size);
  const go = (to: number) => {
    if (to >= 1 && to <= count && to !== page) onPage(to);
  };

  return (
    <div className="flex flex-col gap-4 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between">
      <div className="flex flex-wrap items-center gap-x-6 gap-y-2 text-[15px] text-muted">
        {/* Announced when the page or the size changes. */}
        <p aria-live="polite">{showingText(page, total, size, outOf)}</p>
        {needsPaging(outOf) && <div className="flex items-center gap-2">
          <label htmlFor={sizeId}>{TEXT.rowsPerPage}</label>
          <select
            id={sizeId}
            value={size}
            onChange={(event) => onSize(Number(event.target.value) as PageSize)}
            className="h-11 cursor-pointer rounded-lg border border-sand bg-white px-3 text-[15px] font-semibold text-ink transition-colors hover:border-navy focus:border-navy focus:ring-3 focus:ring-gold/50 focus:outline-none"
          >
            {PAGE_SIZES.map((option) => (
              <option key={option} value={option}>
                {option}
              </option>
            ))}
          </select>
        </div>}
      </div>

      {count > 1 && (
        <nav aria-label={TEXT.nav}>
          <ul className="flex items-center gap-2">
            <li>
              <button
                type="button"
                onClick={() => go(page - 1)}
                aria-disabled={page === 1 || undefined}
                className={cn(square, idle, blocked, "w-auto gap-1 px-3")}
              >
                <Icon name="chevronLeft" size={18} className="shrink-0" />
                <span className="max-sm:sr-only">{TEXT.previous}</span>
              </button>
            </li>
            {pageItems(page, count).map((item, i) =>
              item === "gap" ? (
                <li key={`gap-${i}`} aria-hidden="true" className="w-6 text-center text-muted max-sm:hidden">
                  …
                </li>
              ) : (
                <li key={item} className="max-sm:hidden">
                  <button
                    type="button"
                    onClick={() => go(item)}
                    aria-current={item === page ? "page" : undefined}
                    aria-label={TEXT.page(item)}
                    className={cn(square, item === page ? current : idle)}
                  >
                    {item}
                  </button>
                </li>
              ),
            )}
            <li className="px-2 text-[15px] whitespace-nowrap text-ink sm:hidden">{TEXT.pageOf(page, count)}</li>
            <li>
              <button
                type="button"
                onClick={() => go(page + 1)}
                aria-disabled={page === count || undefined}
                className={cn(square, idle, blocked, "w-auto gap-1 px-3")}
              >
                <span className="max-sm:sr-only">{TEXT.next}</span>
                <Icon name="chevronRight" size={18} className="shrink-0" />
              </button>
            </li>
          </ul>
        </nav>
      )}
    </div>
  );
}
