import { describe, expect, it } from "vitest";
import { clampPage, needsPaging, pageCount, pageItems, pageOf, pageRange, showingText } from "./paging";

describe("shortlist paging", () => {
  it("counts pages, with one page for an empty list", () => {
    expect(pageCount(25, 10)).toBe(3);
    expect(pageCount(20, 10)).toBe(2);
    expect(pageCount(0, 10)).toBe(1);
  });

  it("keeps the page inside the list after rows are removed", () => {
    expect(clampPage(3, 20, 10)).toBe(2);
    expect(clampPage(0, 25, 10)).toBe(1);
    expect(clampPage(2, 25, 10)).toBe(2);
  });

  it("finds the page that holds a row", () => {
    expect(pageOf(0, 10)).toBe(1);
    expect(pageOf(9, 10)).toBe(1);
    expect(pageOf(10, 10)).toBe(2);
  });

  it("gives each page's rows and the range line", () => {
    expect(pageRange(1, 25, 10)).toEqual({ start: 0, end: 10 });
    expect(pageRange(3, 25, 10)).toEqual({ start: 20, end: 25 });
    expect(showingText(1, 25, 10)).toBe("Showing 1 to 10 of 25");
    expect(showingText(3, 25, 10)).toBe("Showing 21 to 25 of 25");
    expect(showingText(1, 0, 10)).toBe("Showing 0 of 0");
    expect(showingText(1, 12, 10, 40)).toBe("Showing 1 to 10 of 12 (filtered from 40)");
    expect(showingText(1, 40, 10, 40)).toBe("Showing 1 to 10 of 40");
  });

  it("shows controls only when there is more than one smallest page", () => {
    expect(needsPaging(10)).toBe(false);
    expect(needsPaging(11)).toBe(true);
  });

  it("lists every page up to 7, and skips with gaps beyond that", () => {
    expect(pageItems(2, 3)).toEqual([1, 2, 3]);
    expect(pageItems(5, 10)).toEqual([1, "gap", 4, 5, 6, "gap", 10]);
    expect(pageItems(1, 10)).toEqual([1, 2, 3, 4, "gap", 10]);
    expect(pageItems(10, 10)).toEqual([1, "gap", 7, 8, 9, 10]);
  });
});
