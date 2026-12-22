import type { Metadata } from "next";
import { AdminPage } from "@/components/admin/admin-page";
import { aiEnabled, aiFailureSimulationAllowed, discoveryEnabled, fileGateEnabled } from "@/features/translator/ai/client";
import { FileGateOffBanner } from "@/features/translator/ui/file-gate-off-banner";
import { SimulationBanner } from "@/features/translator/ui/simulation-banner";
import { SyntheticBanner } from "@/features/translator/ui/synthetic-banner";
import { TranslatorSession } from "@/features/translator/ui/translator-session";
import { requireAdmin } from "@/lib/auth";

export const metadata: Metadata = { title: "Data Axle Translator" };

export default async function TranslatorPage({ searchParams }: { searchParams: Promise<{ aiFail?: string | string[] }> }) {
  await requireAdmin();
  // TR-50 test mode: `?aiFail=1` makes every chat message fail, never in production. Read here,
  // so the environment stays in ai/client.ts; the flag carries no data.
  const { aiFail } = await searchParams;
  const simulateAiFailure = aiFailureSimulationAllowed() && aiFail === "1";
  // `TRANSLATOR_FILE_GATE=off` lets any workbook in, for client testing; the UI gets a boolean.
  const fileGate = fileGateEnabled();

  return (
    // The wizard shows each step's own heading and description (ui/steps.ts).
    <AdminPage title="Data Axle Translator" headerHidden>
      <div className="flex flex-col gap-4">
        {/* Outside the session, so it stays on every step and through Start over. */}
        {fileGate ? <SyntheticBanner /> : <FileGateOffBanner />}
        {simulateAiFailure && <SimulationBanner />}
        {/* Read on the server (only ai/client.ts reads the environment); the UI gets booleans. */}
        <TranslatorSession
          aiEnabled={aiEnabled()}
          discoveryEnabled={discoveryEnabled()}
          simulateAiFailure={simulateAiFailure}
          fileGateEnabled={fileGate}
        />
      </div>
    </AdminPage>
  );
}
