/**
 * Every way to reach one business, once each: what the file has and what Find contacts found, for
 * the Results table, its filters and Copy emails. Built from the ranked row and the result as they
 * are; nothing is guessed, completed or corrected.
 *
 * - An email or phone in both the file and the result is one method, marked as in the file too.
 * - `trust` says how far to rely on it: `verified` (published on the company's own website, or on
 *   two independent ones), `unverified` (a lead, or evidence short of that), or `file` (it came
 *   with the file and nobody has checked it). A file's email is never called verified on its own.
 * - The website isn't a contact method: it doesn't reach anyone by itself.
 *
 * Pure: no React, no I/O.
 */
import {
  type ContactRoute,
  type DiscoverySource,
  RESULT_WORDS,
  type ResultEnvelope,
  ROUTE_KIND_WORDS,
  ROUTE_VALUE_KINDS,
  routeSource,
  routeVerification,
} from "../../discovery";

export type MethodKind = "email" | "phone" | "page";
export type Trust = "verified" | "unverified" | "file";

export type ContactMethod = {
  /** The same for two spellings of one address or number. */
  key: string;
  kind: MethodKind;
  value: string;
  trust: Trust;
  /** "Personal", "General inbox", "Phone". Null for a file's email: the file doesn't say whose it is. */
  type: string | null;
  /** A general inbox, as the search classed it. */
  generalInbox: boolean;
  /** "Dana Ruiz, Owner", when the page names the person. */
  person: string | null;
  /** The value is in the uploaded file. */
  inFile: boolean;
  /** The page it was found on. */
  sourceUrl: string | null;
  /** "Historical": the evidence label, for a found method. */
  evidence: string | null;
};

/** Digits only, without an extension or a leading US country code, so "+1 (602) 555-0142" is "602-555-0142". */
function phoneKey(value: string): string {
  const digits = value.replace(/\s*(?:x|ext\.?|extension)\s*\d+\s*$/i, "").replace(/\D/g, "");
  return digits.length === 11 && digits.startsWith("1") ? digits.slice(1) : digits;
}

/** The same page with or without "https://", a capital in the host or a last "/". */
function pageKey(value: string): string {
  const [, host = "", path = ""] = /^(?:https?:\/\/)?([^/?#]*)(.*)$/i.exec(value.trim()) ?? [];
  return `${host.toLowerCase()}${path.replace(/\/$/, "")}`;
}

function methodKey(kind: MethodKind, value: string): string {
  const part = kind === "email" ? value.trim().toLowerCase() : kind === "phone" ? phoneKey(value) : pageKey(value);
  return `${kind}:${part}`;
}

const KIND_OF_VALUE = { email: "email", phone: "phone", https_url: "page" } as const satisfies Record<string, MethodKind>;

function foundMethod(route: ContactRoute, result: ResultEnvelope): ContactMethod {
  const kind = KIND_OF_VALUE[ROUTE_VALUE_KINDS[route.routeType]];
  const person = [route.recipientName, route.recipientRole].filter((part) => part !== null).join(", ");
  return {
    key: methodKey(kind, route.value),
    kind,
    value: route.value,
    trust: routeVerification(route, result),
    type: ROUTE_KIND_WORDS[route.routeType],
    generalInbox: route.routeType === "general",
    person: person === "" ? null : person,
    inFile: false,
    sourceUrl: routeSource(route, result)?.url ?? null,
    evidence: RESULT_WORDS.evidenceLabel(route.evidenceLabel),
  };
}

const fileMethod = (kind: MethodKind, value: string): ContactMethod => ({
  key: methodKey(kind, value),
  kind,
  value,
  trust: "file",
  type: null,
  generalInbox: false,
  person: null,
  inFile: true,
  sourceUrl: null,
  evidence: null,
});

const TRUST_ORDER: Record<Trust, number> = { verified: 0, file: 1, unverified: 2 };

/**
 * The business's contact methods: verified first, then the file's own, then the unverified. Within
 * each, the order the result gives them, which starts with the route to use first.
 */
export function contactMethods(row: DiscoverySource, result: ResultEnvelope | null): ContactMethod[] {
  const methods = new Map<string, ContactMethod>();
  if (result) {
    const byId = new Map(result.routes.map((route) => [route.routeId, route]));
    const ids = [result.primaryRouteId, ...result.otherRouteIds, ...result.leadIds, ...byId.keys()];
    for (const id of new Set(ids)) {
      const route = id === null ? undefined : byId.get(id);
      if (route === undefined) continue;
      const method = foundMethod(route, result);
      if (!methods.has(method.key)) methods.set(method.key, method);
    }
  }
  const { email, phone } = row.record.normalized;
  for (const [kind, text] of [["email", email], ["phone", phone]] as const) {
    if (!text.known) continue;
    const method = fileMethod(kind, text.value);
    const found = methods.get(method.key);
    methods.set(method.key, found ? { ...found, inFile: true } : method);
  }
  // The sort is stable, so methods with the same trust keep their order.
  return [...methods.values()].sort((a, b) => TRUST_ORDER[a.trust] - TRUST_ORDER[b.trust]);
}

/** The one or two methods a row shows before it is opened: the best email, then the best phone, else the first of any kind. */
export function headlineMethods(methods: readonly ContactMethod[]): ContactMethod[] {
  const picked = [methods.find((method) => method.kind === "email"), methods.find((method) => method.kind === "phone")].filter(
    (method) => method !== undefined,
  );
  return picked.length > 0 ? picked : methods.slice(0, 1);
}

/** One plain address: anything else in a file's email column isn't put on the clipboard as one. */
const ONE_ADDRESS = /^[^\s,;<>@]+@[^\s,;<>@]+$/;

/**
 * The addresses Copy emails takes, once each, and how many unverified ones it leaves for the user to
 * check first. An address that was in the file is always taken: the user already had it.
 */
export function emailsToCopy(businesses: readonly (readonly ContactMethod[])[]): { emails: string[]; unverified: number } {
  const emails = new Map<string, string>();
  const unverified = new Set<string>();
  for (const method of businesses.flat()) {
    if (method.kind !== "email" || !ONE_ADDRESS.test(method.value.trim())) continue;
    if (method.trust === "unverified" && !method.inFile) unverified.add(method.key);
    else if (!emails.has(method.key)) emails.set(method.key, method.value.trim());
  }
  return { emails: [...emails.values()], unverified: [...unverified].filter((key) => !emails.has(key)).length };
}
