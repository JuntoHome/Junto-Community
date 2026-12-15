/**
 * What the Translator's UI may use from `discovery/` (PHASE3-CODE-GUIDE.md, section 2): types and
 * pure helpers only. Never export `fetch-page.ts` (server only), anything that calls OpenAI, or
 * the route's handler from here. `index.test.ts` checks the import graph.
 */
import { DISCOVERY_LIMITS } from "./limits";

export {
  type DiscoverySource,
  FIELDS_TEXT,
  pickDiscoveryFields,
  type PickedDiscoveryFields,
} from "./fields";
export {
  EVIDENCE_LABEL_WORDS,
  PATHWAY_STATUS_WORDS,
  RESEARCH_STAGE_WORDS,
  ROUTE_SCOPE_WORDS,
  ROUTE_TYPE_WORDS,
  TARGET_STATUS_WORDS,
} from "./schema";
export type * from "./types";

/** Most businesses the user may tick for one run of Find contacts. */
export const MAX_BUSINESSES_PER_RUN = DISCOVERY_LIMITS.run.businessesPerRun;
