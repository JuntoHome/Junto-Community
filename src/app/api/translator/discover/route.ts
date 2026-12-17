import { createWebSearchCall, discoveryEnabled, discoveryModel } from "@/features/translator/ai/client";
import { createPageFetcher } from "@/features/translator/discovery/fetch-page";
import { DISCOVER_REQUESTS_PER_WINDOW, handleDiscoverRequest } from "@/features/translator/discovery/handle-discover-request";
import { getAdmin } from "@/lib/auth";
import { isRateLimited } from "@/lib/rate-limit";

// The Translator's only server entry point for contact discovery (Phase 3, TR-65): one business per
// request, researched on the web and streamed back as NDJSON lines. Admins only: getAdmin(), not
// requireAdmin(), so a logged-out fetch gets a 401 JSON reply instead of the login page's HTML.
// All checks and the order they run in are in handleDiscoverRequest
// (features/translator/discovery/handle-discover-request.ts). Keeps nothing between requests and
// logs only `translator_ai_discover_<code>`.
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
// One business has 120 s (DISCOVERY_LIMITS.time.businessTimeoutMs), named research and the Next
// Best Option together. The extra 30 s build, check and send the result after the limit, so a
// business stopped at its time limit still gets its result line before Vercel ends the request.
export const maxDuration = 150;

export function POST(request: Request) {
  return handleDiscoverRequest(request, {
    getAdmin,
    discoveryEnabled,
    webSearch: createWebSearchCall(),
    fetchPage: createPageFetcher(),
    // Only requests that went through count, so the limit lifts as the 10 minutes move on.
    rateLimit: (userId) =>
      isRateLimited(`translator-discover:${userId}`, DISCOVER_REQUESTS_PER_WINDOW, Date.now(), { countRefused: false }),
    now: () => new Date().toISOString(),
    model: discoveryModel(),
  });
}
