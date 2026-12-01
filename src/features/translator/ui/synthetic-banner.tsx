/** Shown at the top of the Translator while Phase 1 runs on synthetic data only. */
export function SyntheticBanner() {
  return (
    <p
      role="note"
      className="rounded-xl border border-peach-border bg-peach-soft px-4 py-2 text-sm text-peach-text"
    >
      <strong className="font-bold text-ink">Synthetic demonstration.</strong> All companies and people are fictional.
    </p>
  );
}
