/** Shown at the top of the Translator while Phase 1 runs on synthetic data only. */
export function SyntheticBanner() {
  return (
    <p
      role="note"
      className="flex w-fit max-w-full items-center gap-2 rounded-full border border-peach-border bg-peach-soft px-3.5 py-1.5 text-[13px] text-peach-text"
    >
      <span aria-hidden="true" className="size-1.5 shrink-0 rounded-full bg-gold" />
      <span>
        <strong className="font-semibold text-ink">Synthetic demonstration.</strong> All companies and people are fictional.
      </span>
    </p>
  );
}
