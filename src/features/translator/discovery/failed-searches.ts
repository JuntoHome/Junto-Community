/**
 * Capability: which searches in a trace gave no usable answer, even after their retry. Named
 * research uses it for the target status, the envelope for its explanation, and the screen to name
 * the gap. In a file of its own so the screen doesn't load the research loop.
 * This module is pure (no React, no I/O).
 */
import type { SearchTraceEntry } from "./types";

/**
 * True for a search that gave no usable answer, even after its retry: it failed, or the search ran
 * another query (TR-62). When a step has nothing else, research can't say "not found" (TR-68).
 */
export const isFailedSearch = (entry: SearchTraceEntry): boolean =>
  entry.query !== null && (entry.outcome === "failed" || entry.outcome === "query_changed");

/** The steps with no usable answer at all: every search they sent failed, after its retry. */
export function failedStages(trace: readonly SearchTraceEntry[]): SearchTraceEntry["stage"][] {
  const searches = trace.filter((entry) => entry.query !== null);
  return [...new Set(searches.map((entry) => entry.stage))].filter((stage) => searches.filter((entry) => entry.stage === stage).every(isFailedSearch));
}
