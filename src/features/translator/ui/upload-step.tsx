import { Icon, type IconName } from "@/components/ui/icon";
import type { WorkbookFileInput } from "../import/check-file";
import { FileUpload } from "./file-upload";
import { SampleButtons } from "./sample-buttons";

// Plain language, no em-dashes.
const TEXT = {
  sampleHeading: "No file handy? Start with a sample",
  safetyHeading: "What happens to your file",
} as const;

/** What happens to a file, as badges under the samples. */
const SAFETY: readonly { icon: IconName; text: string }[] = [
  { icon: "lock", text: "Stays in your browser" },
  { icon: "check", text: "JCA demo workbooks only" },
  { icon: "refresh", text: "Nothing is saved" },
];

/**
 * The Upload step, under the wizard's welcome heading: one centred column with the drop zone,
 * the bundled samples as cards, and what happens to a file as small badges. Every way in hands
 * the workbook to `onWorkbook` (the wizard's `handleWorkbook`).
 */
export function UploadStep({ onWorkbook, error }: { onWorkbook: (input: WorkbookFileInput) => void; error: string | null }) {
  return (
    <div className="mx-auto flex w-full max-w-3xl flex-col gap-8">
      <FileUpload onFiles={onWorkbook} error={error} />
      <section aria-labelledby="upload-sample" className="flex flex-col gap-3">
        <h3 id="upload-sample" className="flex items-center gap-3 text-sm font-semibold text-muted">
          <span aria-hidden="true" className="h-px flex-1 bg-sand" />
          {TEXT.sampleHeading}
          <span aria-hidden="true" className="h-px flex-1 bg-sand" />
        </h3>
        <SampleButtons onWorkbook={onWorkbook} />
      </section>
      <section aria-labelledby="upload-safety">
        <h3 id="upload-safety" className="sr-only">
          {TEXT.safetyHeading}
        </h3>
        <ul className="flex flex-wrap justify-center gap-2">
          {SAFETY.map(({ icon, text }) => (
            <li
              key={text}
              className="inline-flex items-center gap-2 rounded-full border border-sand/80 bg-white/70 px-3 py-1.5 text-[13px] text-slate"
            >
              <Icon name={icon} size={14} className="shrink-0 text-green" />
              {text}
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}
