import { existsSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, it } from "vitest";
import * as discovery from "./index";

const HERE = dirname(fileURLToPath(import.meta.url));

/** Every module `source` imports or re-exports: `from "x"`, `import "x"` and `import("x")`. */
function importsOf(source: string): string[] {
  const found = [
    ...source.matchAll(/\bfrom\s+["']([^"']+)["']/g),
    ...source.matchAll(/\bimport\s+["']([^"']+)["']/g),
    ...source.matchAll(/\bimport\(\s*["']([^"']+)["']\s*\)/g),
  ];
  return found.map((match) => match[1]);
}

/** The file a relative import points at, or null for a package. */
function resolveImport(from: string, specifier: string): string | null {
  if (!specifier.startsWith(".")) return null;
  const base = resolve(dirname(from), specifier);
  for (const candidate of [base, `${base}.ts`, `${base}.tsx`, resolve(base, "index.ts")]) {
    if (candidate.match(/\.tsx?$/) && existsSync(candidate)) return candidate;
  }
  throw new Error(`Can't resolve "${specifier}" from ${from}`);
}

/** Every file reachable from `entry` through relative imports, and every module they name. */
function importGraph(entry: string) {
  const files = new Set<string>();
  const specifiers = new Set<string>();
  const queue = [entry];
  while (queue.length > 0) {
    const file = queue.pop() as string;
    if (files.has(file)) continue;
    files.add(file);
    for (const specifier of importsOf(readFileSync(file, "utf8"))) {
      specifiers.add(specifier);
      const next = resolveImport(file, specifier);
      if (next) queue.push(next);
    }
  }
  return { files: [...files], specifiers: [...specifiers] };
}

const FORBIDDEN = [/fetch-page/, /ai\/client/, /^openai/, /^server-only$/, /^next\//, /^react/];

it("index.ts imports nothing that does I/O: no fetch-page, ai/client, openai or server-only, even indirectly", () => {
  const { files, specifiers } = importGraph(resolve(HERE, "index.ts"));
  // The check really follows the graph: it reaches the schema and the Phase 2 guardrails.
  expect(files.some((file) => file.endsWith("schema.ts"))).toBe(true);
  expect(files.some((file) => file.endsWith("guardrails.ts"))).toBe(true);
  for (const specifier of specifiers) {
    for (const pattern of FORBIDDEN) expect(specifier, `${specifier} matches ${pattern}`).not.toMatch(pattern);
  }
  for (const file of files) {
    const source = readFileSync(file, "utf8");
    expect(source, file).not.toMatch(/process\.env/);
    expect(source, file).not.toMatch(/\bfetch\(/);
  }
});

it("the check would catch a forbidden import", () => {
  const source = 'import "server-only";\nimport { x } from "../ai/client";\nexport * from "./fetch-page";\nconst m = import("openai");';
  expect(importsOf(source)).toEqual(["../ai/client", "./fetch-page", "server-only", "openai"]);
});

it("index.ts exports only pure helpers, the words, the per-run cap, the screen's rules and postDiscover", () => {
  expect(Object.keys(discovery).sort()).toEqual([
    "BUSINESSES_AT_ONCE",
    "DISCOVERY_TEXT",
    "DISCOVER_ROUTE",
    "EVIDENCE_LABEL_WORDS",
    "FIELDS_TEXT",
    "MAX_BUSINESSES_PER_RUN",
    "PATHWAY_STATUS_WORDS",
    "RESEARCH_STAGE_WORDS",
    "RESULT_WORDS",
    "ROUTE_KIND_WORDS",
    "ROUTE_SCOPE_WORDS",
    "ROUTE_TYPE_WORDS",
    "ROUTE_VALUE_KINDS",
    "SEARCH_STATES",
    "SEARCH_STATE_WORDS",
    "TARGET_STATUS_WORDS",
    "VERIFICATION_WORDS",
    "buildDiscoverRequest",
    "confirmItems",
    "discoverOutcome",
    "discoveryReducer",
    "failedBusinesses",
    "findContactsBar",
    "initialDiscoveryState",
    "introContactOf",
    "isRunning",
    "nextToStart",
    "pickDiscoveryFields",
    "postDiscover",
    "resultCardView",
    "resultKind",
    "resultSearchState",
    "resultStatusText",
    "routeSource",
    "routeVerification",
    "rowDiscovery",
    "runProgress",
    "searchCoverage",
    "searchState",
    "searchedBusinesses",
    "shouldWarnOnLeave",
    "statusView",
    "stillSearching",
    "usesTestDomains",
    "withoutWebsite",
  ]);
  expect(discovery.MAX_BUSINESSES_PER_RUN).toBe(10);
  expect(discovery.BUSINESSES_AT_ONCE).toBe(3);
});
