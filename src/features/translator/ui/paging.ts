/**
 * The shortlist's pages (Results step): which rows a page holds, how many pages there are, and
 * which page numbers the controls show. Pure: no React, no I/O.
 */

/** The page sizes offered, smallest first. The smallest is the default. */
export const PAGE_SIZES = [10, 25, 50, 100] as const;
export type PageSize = (typeof PAGE_SIZES)[number];
export const DEFAULT_PAGE_SIZE: PageSize = PAGE_SIZES[0];

/** At least 1, so an empty list still has one (empty) page. */
export function pageCount(total: number, size: number): number {
  return Math.max(1, Math.ceil(total / size));
}

/** `page` kept between 1 and the last page, so removing rows never leaves an empty page showing. */
export function clampPage(page: number, total: number, size: number): number {
  return Math.min(Math.max(1, page), pageCount(total, size));
}

/** The 1-based page that holds the row at `index` (0-based). */
export function pageOf(index: number, size: number): number {
  return Math.floor(index / size) + 1;
}

/** The rows a page holds, as `[start, end)` indexes into the list. */
export function pageRange(page: number, total: number, size: number): { start: number; end: number } {
  const start = (clampPage(page, total, size) - 1) * size;
  return { start, end: Math.min(start + size, total) };
}

/**
 * "Showing 11 to 20 of 25". Uses "to", like the rest of the Translator's text. With filters,
 * `outOf` is the whole list: "Showing 1 to 10 of 12 (filtered from 40)".
 */
export function showingText(page: number, total: number, size: number, outOf = total): string {
  const { start, end } = pageRange(page, total, size);
  const showing = total === 0 ? "Showing 0 of 0" : `Showing ${start + 1} to ${end} of ${total}`;
  return outOf === total ? showing : `${showing} (filtered from ${outOf})`;
}

/** Rows per page is shown only when there is more than the smallest page size to page through. */
export function needsPaging(total: number): boolean {
  return total > PAGE_SIZES[0];
}

/**
 * The page buttons to show: every page when there are 7 or fewer, otherwise the first, the last
 * and the current page with its neighbours, with "gap" where pages are skipped.
 * 10 pages on page 5: 1, gap, 4, 5, 6, gap, 10.
 */
export function pageItems(page: number, count: number): (number | "gap")[] {
  if (count <= 7) return Array.from({ length: count }, (_, i) => i + 1);
  const wanted = new Set([1, count, page - 1, page, page + 1].filter((p) => p >= 1 && p <= count));
  // Near either end, show three pages in a row so the list doesn't jump about.
  if (page <= 3) [2, 3, 4].forEach((p) => wanted.add(p));
  if (page >= count - 2) [count - 3, count - 2, count - 1].forEach((p) => wanted.add(p));
  const sorted = [...wanted].sort((a, b) => a - b);
  return sorted.flatMap((p, i) => (i > 0 && p - sorted[i - 1] > 1 ? ["gap" as const, p] : [p]));
}
