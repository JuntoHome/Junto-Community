/** The Translator's five steps, in order, with the heading and description shown above each one. */
export const STEPS = [
  {
    id: "upload",
    label: "Upload",
    heading: "Turn a contact list into your shortlist",
    // With the AI on, the Upload step's hero uses UPLOAD_HERO's wording instead.
    description:
      "Open a workbook of business contacts, choose what you need, and get a ranked, explained shortlist to download. Your file stays in your browser.",
  },
  {
    id: "preview",
    label: "Preview",
    heading: "Preview your file",
    description: "Check what was read from the workbook before you set your criteria.",
  },
  // The Criteria step shows its own description: it depends on whether the chat or the form is open.
  { id: "criteria", label: "Criteria", heading: "Set up your search", description: null },
  {
    id: "results",
    label: "Results",
    heading: "Results",
    description: "Check your criteria and your ranked shortlist, then continue to export.",
  },
  {
    id: "export",
    label: "Export",
    heading: "Export your shortlist",
    description: "Download the shortlist and how it was made as an Excel file.",
  },
] as const;

export type StepId = (typeof STEPS)[number]["id"];

/** The Upload step's hero: the badge above the heading and the line under it, with the AI on or off. */
export const UPLOAD_HERO = {
  badge: { ai: "AI search assistant", off: "Data Axle Translator" },
  description: {
    ai: "Open a workbook of business contacts, tell the assistant who you're looking for, and get a ranked, explained shortlist to download. Your file stays in your browser.",
    off: STEPS[0].description,
  },
} as const;

/** A step can be opened once every step before it is done. Upload is always open. */
export function isStepAvailable(id: StepId, done: ReadonlySet<StepId>): boolean {
  const index = STEPS.findIndex((step) => step.id === id);
  return STEPS.slice(0, index).every((step) => done.has(step.id));
}
