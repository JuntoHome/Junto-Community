import "server-only";

/**
 * Capability: a PDF's text as a plain HTML page, one paragraph per line, so `page-text.ts` and the
 * evidence check read a PDF by the same rules as a web page. Many member directories, public
 * records and small companies' own documents exist only as PDFs.
 * Input: the PDF's bytes (already capped by `fetch-page.ts`) and a check for the page's time limit.
 * Output: the HTML of its first `fetching.pdfPages` pages, or null when it has no text we can read
 * (a scan, a damaged or locked file).
 * Privacy and safety: works in memory, runs no script from the file, never throws and never logs.
 */
import { DISCOVERY_LIMITS } from "./limits";

const { fetching } = DISCOVERY_LIMITS;

export type PdfReader = (bytes: Uint8Array, stopped: () => boolean) => Promise<string | null>;

const escapeHtml = (text: string) => text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

/** One line of a PDF's text layer. */
type TextItem = { str: string; hasEOL: boolean };
const isTextItem = (item: object): item is TextItem => "str" in item;

export const readPdf: PdfReader = async (bytes, stopped) => {
  try {
    // Loaded on the first PDF only: most businesses' research reads none.
    const { getDocumentProxy } = await import("unpdf");
    const pdf = await getDocumentProxy(bytes, { verbosity: 0 });
    try {
      const lines: string[] = [];
      for (let number = 1; number <= Math.min(pdf.numPages, fetching.pdfPages) && !stopped(); number++) {
        const page = await pdf.getPage(number);
        const { items } = await page.getTextContent();
        const text = items.map((item) => (isTextItem(item) ? `${item.str}${item.hasEOL ? "\n" : ""}` : "")).join("");
        lines.push(...text.split("\n"));
        page.cleanup();
      }
      const shown = lines.map((line) => line.trim()).filter((line) => line !== "");
      return shown.length === 0 ? null : `<html><body>${shown.map((line) => `<p>${escapeHtml(line)}</p>`).join("")}</body></html>`;
    } finally {
      await pdf.loadingTask.destroy();
    }
  } catch {
    return null;
  }
};
