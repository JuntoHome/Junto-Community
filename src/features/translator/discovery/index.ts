/**
 * What the Translator's UI may use from `discovery/` (PHASE3-CODE-GUIDE.md, section 2): types,
 * pure helpers, the screen's rules (`discovery-session.ts`, TR-66) and `postDiscover()`, which
 * reaches the network only through the `fetch` it is given, like `postAi()`. Never export
 * `fetch-page.ts` (server only), anything that calls OpenAI, or the route's handler from here.
 * `index.test.ts` checks the import graph.
 */
import { DISCOVERY_LIMITS } from "./limits";

export {
  type DiscoverySource,
  FIELDS_TEXT,
  pickDiscoveryFields,
  type PickedDiscoveryFields,
} from "./fields";
export {
  ROUTE_KIND_WORDS,
  routeVerification,
  type SearchCoverage,
  searchCoverage,
  type Verification,
  VERIFICATION_WORDS,
} from "./contact-quality";
export {
  EVIDENCE_LABEL_WORDS,
  PATHWAY_STATUS_WORDS,
  RESEARCH_STAGE_WORDS,
  ROUTE_SCOPE_WORDS,
  ROUTE_TYPE_WORDS,
  ROUTE_VALUE_KINDS,
  TARGET_STATUS_WORDS,
} from "./schema";
export type * from "./types";
export {
  BUSINESSES_AT_ONCE,
  buildDiscoverRequest,
  type BusinessRun,
  confirmItems,
  type ConfirmItem,
  type DiscoverOutcome,
  discoverOutcome,
  type DiscoveryAction,
  discoveryReducer,
  type DiscoveryState,
  DISCOVERY_TEXT,
  type FailedBusiness,
  failedBusinesses,
  findContactsBar,
  type FindContactsBar,
  initialDiscoveryState,
  type IntroContact,
  introContactOf,
  isRunning,
  nextToStart,
  resultCardView,
  type ResultCardView,
  resultKind,
  type ResultKind,
  RESULT_WORDS,
  routeSource,
  type RouteSource,
  type RouteView,
  rowDiscovery,
  type RowDiscovery,
  resultSearchState,
  resultStatusText,
  runProgress,
  SEARCH_STATE_WORDS,
  SEARCH_STATES,
  type SearchState,
  searchState,
  type SearchedBusiness,
  searchedBusinesses,
  type ShownRow,
  shouldWarnOnLeave,
  statusView,
  type StatusView,
  stillSearching,
  type TickableRow,
  usesTestDomains,
  withoutWebsite,
} from "./discovery-session";
export {
  DISCOVER_ROUTE,
  type DiscoverFailureKind,
  type DiscoveryProgress,
  postDiscover,
  type PostDiscoverResult,
} from "./post-discover";
export type { DiscoverRequest } from "./request-schema";

/** Most businesses the user may tick for one run of Find contacts. */
export const MAX_BUSINESSES_PER_RUN = DISCOVERY_LIMITS.run.businessesPerRun;
