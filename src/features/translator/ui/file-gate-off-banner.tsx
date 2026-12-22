/**
 * Shown at the top of the Translator instead of the synthetic banner while the file gate is
 * switched off (`TRANSLATOR_FILE_GATE=off`), so nobody takes the page for the synthetic-only demo.
 */
export function FileGateOffBanner() {
  return (
    <p role="note" className="rounded-xl border border-red-700 bg-red-50 px-4 py-2 text-sm font-medium text-red-800">
      Test mode: the file check is off, so any workbook can be loaded. Use test files only.
    </p>
  );
}
