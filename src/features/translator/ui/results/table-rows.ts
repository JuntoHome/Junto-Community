/**
 * One flat record per shortlist row for the Results table: what its search, filters and sorting
 * read, worked out once. Built from the ranking result and the Find contacts state, and changes
 * neither: the rank, score and reasons stay exactly as ranking gave them.
 *
 * Pure and deterministic: no React, no I/O.
 */
import {
  type DiscoveryState,
  resultKind,
  type ResultEnvelope,
  type ResultKind,
  type SearchState,
  searchState,
} from "../../discovery";
import { matchKey } from "../../normalize/match-key";
import type { Text } from "../../normalize/types";
import type { ShortlistRow } from "../../ranking";
import { type ContactMethod, contactMethods } from "./contact-methods";

/** What a business's contacts hold. A business can be in several, except `none`. */
export const CONTACT_GROUPS = ["verified", "unverified", "general", "none"] as const;
export type ContactGroup = (typeof CONTACT_GROUPS)[number];

/** The states "Search incomplete" stands for: some steps got no answer, or the search failed. */
export const INCOMPLETE_STATES: readonly SearchState[] = ["partial", "failed"];

export type TableRow = {
  id: string;
  row: ShortlistRow;
  rank: number;
  score: number;
  company: string | null;
  contact: string | null;
  title: string | null;
  /** "Phoenix, AZ", or the one part that is known. */
  location: string | null;
  methods: ContactMethod[];
  groups: ReadonlySet<ContactGroup>;
  state: SearchState;
  /** What the search found, once it has a result. */
  outcome: ResultKind | null;
  /** The best-ranked other row with the same company name, or null. */
  sameCompanyAsRank: number | null;
  /** The business was in the latest Find contacts run. */
  inLatestRun: boolean;
  /** Everything the search box looks through, as match keys, one value per line. */
  searchText: string;
  /** Each phone number's digits, one per line, so a number is found however it is typed. */
  phoneDigits: string;
};

const known = (text: Text): string | null => (text.known ? text.value : null);

function contactGroups(methods: readonly ContactMethod[]): ReadonlySet<ContactGroup> {
  const groups = new Set<ContactGroup>();
  for (const method of methods) {
    if (method.kind === "email" && method.trust === "verified") groups.add("verified");
    if (method.trust === "unverified") groups.add("unverified");
    if (method.generalInbox) groups.add("general");
  }
  if (methods.length === 0) groups.add("none");
  return groups;
}

/** The rows for `shortlist`, in its order. `discovery` is null when Find contacts is off. */
export function tableRows(shortlist: readonly ShortlistRow[], discovery: DiscoveryState | null): TableRow[] {
  // Rows with the same company name, to point out: a branch, or the same business listed twice.
  const ranksByCompany = new Map<string, number[]>();
  for (const { rank, record } of shortlist) {
    const { company } = record.normalized;
    if (company.known) ranksByCompany.set(matchKey(company.value), [...(ranksByCompany.get(matchKey(company.value)) ?? []), rank]);
  }
  const latestRun = new Set(discovery?.runOrder);

  return shortlist.map((row) => {
    const r = row.record.normalized;
    const run = discovery?.runs[r.recordId];
    const result: ResultEnvelope | null = run?.status === "done" ? run.result : null;
    const methods = contactMethods(row, result);
    const company = known(r.company);
    const contact = known(r.name);
    const title = known(r.title);
    const location = [known(r.city), known(r.state)].filter((part) => part !== null).join(", ") || null;
    const website = known(r.website);
    const sameName = company === null ? [] : (ranksByCompany.get(matchKey(company)) ?? []).filter((rank) => rank !== row.rank);
    const searched = [company, contact, title, location, website, r.recordId, ...methods.flatMap(({ value, person }) => [value, person])];
    return {
      id: r.recordId,
      row,
      rank: row.rank,
      score: row.displayScore,
      company,
      contact,
      title,
      location,
      methods,
      groups: contactGroups(methods),
      state: searchState(run),
      outcome: result === null ? null : resultKind(result),
      sameCompanyAsRank: sameName.length > 0 ? Math.min(...sameName) : null,
      inLatestRun: latestRun.has(r.recordId),
      searchText: searched.flatMap((value) => (value === null ? [] : [matchKey(value)])).join("\n"),
      phoneDigits: methods.flatMap(({ kind, value }) => (kind === "phone" ? [value.replace(/\D/g, "")] : [])).join("\n"),
    };
  });
}

/**
 * How many businesses are in each contact group, and how many were searched fully or not: the
 * figures on the quick filters, which are the shortlist's contact summary too. Of the whole
 * shortlist, whatever the filters show.
 */
export type TableCounts = Record<ContactGroup, number> & { completed: number; incomplete: number };

export function tableCounts(rows: readonly TableRow[]): TableCounts {
  const count = (test: (row: TableRow) => boolean) => rows.filter(test).length;
  return {
    verified: count((row) => row.groups.has("verified")),
    unverified: count((row) => row.groups.has("unverified")),
    general: count((row) => row.groups.has("general")),
    none: count((row) => row.groups.has("none")),
    completed: count((row) => row.state === "completed"),
    incomplete: count((row) => INCOMPLETE_STATES.includes(row.state)),
  };
}
