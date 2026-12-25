import type { ReactNode } from "react";
import type { RowDiscovery } from "../../discovery";
import type { Text } from "../../normalize/types";
import { ResultCard, type UseForIntro } from "../discovery/result-card";
import { Method } from "./contact-cell";
import type { TableRow } from "./table-rows";

// Every string the details show. Plain language, no em-dashes.
const TEXT = {
  contacts: "Ways to contact them",
  /** Beside a search result, which lists what it found: only what the file adds. */
  fileContacts: "Also in your file",
  none: "No email or phone number in your file.",
  notSearched: "Select this business and choose Find contacts to look for some.",
  about: "From your file",
  location: "Location",
  industry: "Industry",
  employees: "Employees",
  website: "Website",
  executives: "Other executives",
  recordId: "Record ID",
  sourceRow: "Row in your file",
  duplicates: "Repeated as",
  sameCompany: "Same company name",
  rank: (rank: number) => `Also at rank ${rank}`,
  whatVerifiedMeans: "Verified means it is published on the company's own website, or on two independent ones. No test email is sent.",
} as const;

const known = (text: Text): string | null => (text.known ? text.value : null);

/**
 * A row's details, opened under it: every way to contact the business and the file's own facts about
 * it. After a search that is the result card, with only the contacts the file adds beside it, so
 * nothing is listed twice. A fact the file doesn't have is left out. The website from the file is
 * plain text: nothing from a spreadsheet becomes a link.
 */
export function RowDetails({ row, info, intro }: { row: TableRow; info: RowDiscovery | null; intro?: UseForIntro }) {
  const { record } = row.row;
  const r = record.normalized;
  const result = info?.result ?? null;
  const methods = result ? row.methods.filter((method) => method.trust === "file") : row.methods;
  const executives = r.otherExecutives.flatMap(({ name, title }) => [name, title].filter((part) => part !== null).join(", ") || []);
  const facts: [label: string, value: string | null][] = [
    [TEXT.sameCompany, row.sameCompanyAsRank === null ? null : TEXT.rank(row.sameCompanyAsRank)],
    [TEXT.location, row.location],
    [TEXT.industry, known(r.industry)],
    [TEXT.employees, employeesText(row)],
    [TEXT.website, known(r.website)],
    [TEXT.executives, executives.join("; ") || null],
    [TEXT.recordId, r.recordId],
    [TEXT.sourceRow, String(record.sourceRow)],
    [TEXT.duplicates, record.duplicateIds.join(", ") || null],
  ];

  return (
    <div className="@container min-w-0">
      <div className="grid min-w-0 gap-3 @4xl:grid-cols-[minmax(0,1fr)_20rem]">
        <div className="flex min-w-0 flex-col gap-3">
          {result && <ResultCard company={row.company ?? row.id} view={result} intro={intro} />}
          {(!result || methods.length > 0) && (
            <Box heading={result ? TEXT.fileContacts : TEXT.contacts}>
              {methods.length > 0 ? (
                <ul className="grid gap-3 @2xl:grid-cols-2">
                  {methods.map((method) => (
                    <li key={method.key} className="min-w-0">
                      <Method method={method} full />
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="text-[15px] text-muted">
                  {TEXT.none} {info?.state === "not-started" && info.canTick ? TEXT.notSearched : ""}
                </p>
              )}
            </Box>
          )}
          {result && <p className="px-1 text-sm text-muted">{TEXT.whatVerifiedMeans}</p>}
        </div>
        <Box heading={TEXT.about}>
          <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-1.5 text-[15px]">
            {facts.map(([label, value]) =>
              value === null ? null : (
                <div key={label} className="contents">
                  <dt className="text-muted">{label}</dt>
                  <dd className="wrap-anywhere text-ink">{value}</dd>
                </div>
              ),
            )}
          </dl>
        </Box>
      </div>
    </div>
  );
}

/** "42", or the file's size range ("10 to 19"), or null. */
export function employeesText(row: TableRow): string | null {
  const { employees, employeeRange } = row.row.record.normalized;
  if (employees.known && employees.source === "actual") return employees.count.toLocaleString("en-US");
  return known(employeeRange);
}

function Box({ heading, children }: { heading: string; children: ReactNode }) {
  return (
    <section className="flex min-w-0 flex-col gap-3 self-start rounded-2xl border border-sand bg-white p-4 shadow-soft">
      <h4 className="text-[13px] font-bold tracking-[0.08em] text-muted uppercase">{heading}</h4>
      {children}
    </section>
  );
}
