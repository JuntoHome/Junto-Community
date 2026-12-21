"use client";

import { useEffect, useReducer, useRef } from "react";
import {
  discoverOutcome,
  discoveryReducer,
  initialDiscoveryState,
  nextToStart,
  postDiscover,
  type SearchedBusiness,
  shouldWarnOnLeave,
  type ShownRow,
  type TickableRow,
} from "../../discovery";

/**
 * Find contacts (TR-66): the ticked businesses, the confirm box, and one request per business. A
 * thin wrapper: every rule is in `discovery/discovery-session.ts`. It lives in `TranslatorWizard`,
 * so Start over and a new file clear it through the remount, like the intro drafts. Nothing is
 * stored, logged or put in the URL.
 *
 * - **Requests.** Whenever the state changes it starts `nextToStart()`'s business, if any, so at
 *   most `BUSINESSES_AT_ONCE` run at once. Each request is `postDiscover()` with the request built
 *   when the row was ticked (`buildDiscoverRequest()`: exactly `{ business }`), its own request
 *   number and its own `AbortController`. Stop, and unmounting (Start over, a new file, leaving),
 *   abort every request; nothing is dispatched after an abort, and the reducer drops any line for
 *   a request that isn't the one searching.
 * - **Leaving the page.** While a run is going or a result isn't in a downloaded Excel file
 *   (`shouldWarnOnLeave()`), the browser asks before leaving or reloading (`beforeunload`): the
 *   results were paid for and live only here. The Export step calls `downloaded()` with the
 *   results the file was made from (TR-67), which clears it.
 */
export function useDiscovery() {
  const [state, dispatch] = useReducer(discoveryReducer, initialDiscoveryState);
  const controllers = useRef(new Map<string, AbortController>());
  const lastRequestId = useRef(0);

  // Starts the next queued business. Starting it changes the state, so this runs again and
  // starts the one after, until `nextToStart()` says no more may run.
  useEffect(() => {
    const recordId = nextToStart(state);
    const entry = recordId === null ? undefined : state.runs[recordId];
    if (recordId === null || entry?.status !== "queued") return;
    const requestId = ++lastRequestId.current;
    const controller = new AbortController();
    controllers.current.set(recordId, controller);
    dispatch({ type: "start", recordId, requestId });
    // No content is logged, whatever happens.
    void postDiscover(fetch, entry.request, controller.signal, (progress) =>
      dispatch({ type: "progress", recordId, requestId, ...progress }),
    ).then((result) => {
      if (controllers.current.get(recordId) === controller) controllers.current.delete(recordId);
      if (result.kind === "aborted" || controller.signal.aborted) return;
      dispatch({ ...discoverOutcome(result), recordId, requestId });
    });
  }, [state]);

  // Unmount (Start over, a new file, leaving the page): abort every request.
  useEffect(() => {
    const running = controllers.current;
    return () => {
      for (const controller of running.values()) controller.abort();
      running.clear();
    };
  }, []);

  const warnOnLeave = shouldWarnOnLeave(state);
  useEffect(() => {
    if (!warnOnLeave) return;
    const onBeforeUnload = (event: BeforeUnloadEvent) => {
      // Asks the browser to confirm. Browsers show their own words, never ours.
      event.preventDefault();
    };
    window.addEventListener("beforeunload", onBeforeUnload);
    return () => window.removeEventListener("beforeunload", onBeforeUnload);
  }, [warnOnLeave]);

  return {
    state,
    /** Ticks or unticks one row of the shortlist as shown. */
    toggle: (row: TickableRow, shown: readonly ShownRow[]) => dispatch({ type: "toggle", row, shown }),
    /** Try again or Search again on one row: ticks it and opens the confirm box. */
    retry: (row: TickableRow, shown: readonly ShownRow[]) => dispatch({ type: "retry", row, shown }),
    clearSelection: () => dispatch({ type: "clear-selection" }),
    /** Find contacts: opens the confirm box. */
    openConfirm: (shown: readonly ShownRow[]) => dispatch({ type: "open-confirm", shown }),
    cancelConfirm: () => dispatch({ type: "cancel-confirm" }),
    /** Find contacts in the confirm box: queues the ticked rows; the effect above starts them. */
    confirm: (shown: readonly ShownRow[]) => dispatch({ type: "confirm", shown }),
    /** The Excel file was downloaded, made from `searched` (TR-67): those results no longer warn on leaving. */
    downloaded: (searched: Readonly<Record<string, SearchedBusiness>>) => dispatch({ type: "downloaded", searched }),
    /** Stop: aborts every request and ends the run. */
    stop: () => {
      for (const controller of controllers.current.values()) controller.abort();
      controllers.current.clear();
      dispatch({ type: "stop" });
    },
  };
}

/** What the Results step gets from the wizard. */
export type Discovery = ReturnType<typeof useDiscovery>;
