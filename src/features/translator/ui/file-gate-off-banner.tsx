import { Icon } from "@/components/ui/icon";

/**
 * Shown at the top of the Translator while the file gate is
 * switched off (`TRANSLATOR_FILE_GATE=off`), so nobody forgets that any workbook can be loaded.
 */
export function FileGateOffBanner() {
  return (
    <p role="note" className="flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-[13px] leading-5 font-medium text-red-700">
      <Icon name="alert" size={16} className="mt-0.5 shrink-0 text-red-600" />
      <span>Test mode: the file check is off, so any workbook can be loaded. Use test files only.</span>
    </p>
  );
}
