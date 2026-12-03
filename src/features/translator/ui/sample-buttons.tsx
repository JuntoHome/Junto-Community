"use client";

import { useState } from "react";
import { Icon } from "@/components/ui/icon";
import { cn } from "@/lib/cn";
import { logTranslatorError } from "./log-error";
import { SAMPLE_WORKBOOKS, XLSX_MIME_TYPE, type SampleWorkbook } from "./samples";

const LOAD_FAILED = "The sample couldn't be loaded. Refresh the page and try again.";
const LOADING = "Loading sample...";

/** Fetches a bundled sample and turns it into a `File`, so it can take the same path as an upload. */
async function fetchSample(sample: SampleWorkbook): Promise<File> {
  const response = await fetch(sample.path);
  if (!response.ok) throw new Error(`Sample request failed with status ${response.status}`);
  const blob = await response.blob();
  return new File([blob], sample.fileName, { type: XLSX_MIME_TYPE });
}

/**
 * One card per bundled sample: an icon, the title, how many fictional records, and an arrow. A
 * loaded sample is handed to `onWorkbook`, the same entry point an uploaded file uses.
 */
export function SampleButtons({ onWorkbook }: { onWorkbook: (file: File) => void }) {
  const [loadingId, setLoadingId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function load(sample: SampleWorkbook) {
    setLoadingId(sample.id);
    setError(null);
    let file: File;
    try {
      file = await fetchSample(sample);
    } catch {
      logTranslatorError("sample-load-failed");
      setError(LOAD_FAILED);
      return;
    } finally {
      setLoadingId(null);
    }
    // Outside the try: a problem with the workbook itself is reported by onWorkbook, not as a failed download.
    onWorkbook(file);
  }

  return (
    <div className="flex flex-col gap-3">
      <div className="grid gap-3 sm:grid-cols-2">
        {SAMPLE_WORKBOOKS.map((sample, index) => {
          const isLoading = loadingId === sample.id;
          return (
            <button
              key={sample.id}
              type="button"
              onClick={() => load(sample)}
              disabled={loadingId !== null}
              aria-busy={isLoading}
              className="group flex min-h-18 w-full cursor-pointer items-center gap-3.5 rounded-2xl border border-sand/80 bg-white p-3.5 text-left shadow-soft transition hover:-translate-y-0.5 hover:border-navy/30 hover:shadow-card disabled:cursor-not-allowed disabled:opacity-60 disabled:hover:translate-y-0 motion-reduce:transition-none motion-reduce:hover:translate-y-0"
            >
              <span
                aria-hidden="true"
                className={cn(
                  "flex size-11 shrink-0 items-center justify-center rounded-xl",
                  index === 0 ? "bg-sage text-green" : "bg-mist text-navy",
                )}
              >
                <Icon name="sheet" size={22} />
              </span>
              <span className="min-w-0 flex-1">
                <span className="block text-[15px] leading-snug font-semibold text-navy">{sample.title}</span>
                <span className="mt-0.5 block text-sm leading-snug text-muted">{isLoading ? LOADING : sample.detail}</span>
              </span>
              <Icon
                name="arrowRight"
                size={18}
                className="shrink-0 text-subtle transition group-hover:translate-x-0.5 group-hover:text-navy motion-reduce:transition-none"
              />
            </button>
          );
        })}
      </div>
      <p role="status" aria-live="polite" className="text-[15px] font-medium text-red-700 empty:hidden">
        {error ?? ""}
      </p>
    </div>
  );
}
