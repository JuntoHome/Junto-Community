/**
 * Capability: the body the browser sends to `/api/translator/discover` (TR-65).
 * Input: the parsed JSON (unknown).
 * Output: exactly one business, its six fields checked by `discoveryInputSchema`, or a refusal.
 * Privacy: one business per request, the six fields only. Any other key (a record ID, rows, a
 * second business) is refused. It never logs or keeps what it reads.
 * This module is pure (zod only, no React, no I/O).
 */
import { z } from "zod";
import { discoveryInputSchema } from "./schema";

/**
 * Largest request body, in bytes (8 KB). The largest valid body is under 4 KB even with every
 * character JSON-escaped (five fields of 120 characters at 6 bytes each, a 261-character website).
 */
export const DISCOVER_MAX_BODY_BYTES = 8 * 1024;

/** The request: `{ business }` and nothing else. */
export const discoverRequestSchema = z.strictObject({ business: discoveryInputSchema });

export type DiscoverRequest = z.infer<typeof discoverRequestSchema>;
