import { Icon } from "@/components/ui/icon";
import { FALLBACK_TEXT } from "../ai";

/**
 * Shown at the top of the Translator while the TR-50 failure simulation is on (`?aiFail=1`, never
 * in production), so nobody mistakes a simulated failure for a real one.
 */
export function SimulationBanner() {
  return (
    <p role="note" className="flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-[13px] leading-5 font-medium text-red-700">
      <Icon name="alert" size={16} className="mt-0.5 shrink-0 text-red-600" />
      <span>{FALLBACK_TEXT.simulationBanner}</span>
    </p>
  );
}
