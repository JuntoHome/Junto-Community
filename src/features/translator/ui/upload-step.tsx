import type { WorkbookFileInput } from "../import/check-file";
import { FileUpload } from "./file-upload";

/**
 * The Upload step, under the wizard's welcome heading: one centred column with the drop zone.
 * Every way in hands the workbook to `onWorkbook` (the wizard's `handleWorkbook`).
 */
export function UploadStep({ onWorkbook, error }: { onWorkbook: (input: WorkbookFileInput) => void; error: string | null }) {
  return (
    <div className="mx-auto flex w-full max-w-3xl flex-col gap-8">
      <FileUpload onFiles={onWorkbook} error={error} />
    </div>
  );
}
