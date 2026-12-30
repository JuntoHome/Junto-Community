/**
 * Capability: the job words contact discovery knows (TR-61), in one list: they set a job title apart
 * from a name (`names.ts`) and show that a page gives the person another role (`evidence-check.ts`).
 * This module is pure.
 */

/** Job words: one right after the person's name that isn't the row's title means the page gives another role (T13). */
export const ROLE_WORDS = Object.freeze([
  "owner", "founder", "cofounder", "president", "ceo", "cfo", "coo", "cto", "chair", "chairman", "chairwoman",
  "director", "manager", "principal", "partner", "treasurer", "secretary", "officer", "supervisor", "coordinator",
  "administrator", "vp", "foreman", "superintendent", "executive", "controller", "accountant", "engineer", "buyer",
  "broker", "assistant", "associate", "representative", "specialist", "consultant", "analyst", "clerk",
]);
