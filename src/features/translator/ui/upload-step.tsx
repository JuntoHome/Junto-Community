import { Icon } from "@/components/ui/icon";
import type { WorkbookFileInput } from "../import/check-file";
import { FileUpload } from "./file-upload";
import { SampleButtons } from "./sample-buttons";
import { stepCard } from "./step-card";

// Plain language, no em-dashes.
const TEXT = {
  choose: "Choose a contacts workbook from your computer.",
  sampleHeading: "Try a sample",
  sample: "Or try the Translator with a bundled workbook of fictional records.",
  safetyHeading: "What happens to your file",
  safety: [
    "It is read in your browser and never uploaded.",
    "Only the JCA demo workbooks are accepted for now.",
    "Nothing is saved. Start over, a refresh or closing the tab clears it.",
  ],
} as const;

const heading = "font-serif text-xl font-bold text-navy";

/**
 * The Upload step: the file picker and drop zone, and beside them the bundled samples and what
 * happens to a file. Every way in hands the workbook to `onWorkbook` (the wizard's `handleWorkbook`).
 */
export function UploadStep({ onWorkbook, error }: { onWorkbook: (input: WorkbookFileInput) => void; error: string | null }) {
  return (
    <div className="grid gap-4 md:gap-5 lg:grid-cols-[minmax(0,1fr)_22rem] xl:gap-6">
      <div className={`${stepCard} flex flex-col gap-5`}>
        <p className="text-base text-muted">{TEXT.choose}</p>
        <FileUpload onFiles={onWorkbook} error={error} />
      </div>
      <div className="flex flex-col gap-4 md:gap-5 md:max-lg:grid md:max-lg:grid-cols-2">
        <section aria-labelledby="upload-sample" className={`${stepCard} flex flex-col gap-3`}>
          <h3 id="upload-sample" className={heading}>
            {TEXT.sampleHeading}
          </h3>
          <p className="text-base text-muted">{TEXT.sample}</p>
          <SampleButtons onWorkbook={onWorkbook} />
        </section>
        <section aria-labelledby="upload-safety" className={`${stepCard} flex flex-col gap-3`}>
          <h3 id="upload-safety" className={heading}>
            {TEXT.safetyHeading}
          </h3>
          <ul className="flex flex-col gap-2.5 text-[15px] text-ink">
            {TEXT.safety.map((line) => (
              <li key={line} className="flex items-start gap-2.5">
                <span aria-hidden="true" className="mt-0.5 flex size-5 shrink-0 items-center justify-center rounded-full bg-sage text-green">
                  <Icon name="check" size={13} />
                </span>
                {line}
              </li>
            ))}
          </ul>
        </section>
      </div>
    </div>
  );
}
