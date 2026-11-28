import { type Budget, type Client, type QuotaNamespace, type Refusal, charge, exhaust, secondsToReset } from "./quota";

interface RateLimitBinding {
  limit(options: { key: string }): Promise<{ success: boolean }>;
}

interface UsageDataset {
  writeDataPoint(point: { blobs: string[]; doubles: number[] }): void;
}

interface SnapshotObject {
  uploaded: Date;
  text(): Promise<string>;
}

interface SnapshotBucket {
  get(key: string): Promise<SnapshotObject | null>;
  put(key: string, value: string): Promise<unknown>;
}

export interface CacheLike {
  match(request: Request): Promise<Response | undefined>;
  put(request: Request, response: Response): Promise<void>;
}

export interface RequestContext {
  cache?: CacheLike;
  waitUntil?: (promise: Promise<unknown>) => void;
}

export interface Env {
  ALLOWED_EXTENSION_ORIGIN?: string;
  ALLOWED_SITE_ORIGINS?: string;
  DAILY_UNITS?: string;
  EXTENSION_IP_UNITS?: string;
  LOAD_RATE_LIMIT?: RateLimitBinding;
  QUOTA?: QuotaNamespace;
  SEARCH_RATE_LIMIT?: RateLimitBinding;
  SITE_IP_UNITS?: string;
  SITE_SHARE?: string;
  SNAPSHOTS?: SnapshotBucket;
  USAGE?: UsageDataset;
  YOUTUBE_API_KEY?: string;
}

declare const caches: { default: CacheLike };

interface RouteDefinition {
  method: string;
  ttl?: number;
  snapshot?: boolean;
  limiter: "SEARCH_RATE_LIMIT" | "LOAD_RATE_LIMIT";
  parse(parameters: URLSearchParams): Record<string, string> | string;
}

const VIDEO_ID_PATTERN = /^[A-Za-z0-9_-]{11}$/;
const CHANNEL_ID_PATTERN = /^UC[A-Za-z0-9_-]{22}$/;
const HANDLE_PATTERN = /^[A-Za-z0-9._-]{3,30}$/;
const COMMENT_ID_PATTERN = /^[A-Za-z0-9_-]{10,100}$/;
const EXTENSION_ORIGIN_PREFIX = "chrome-extension://";
const MAX_VIDEO_IDS = 50;
const HOUR = 3600;
const SNAPSHOT_MS = 24 * HOUR * 1000;
const THREADS = { maxResults: "100", order: "time", part: "snippet,replies", textFormat: "plainText" };

function responseHeaders(origin?: string): Headers {
  const headers = new Headers({
    "Cache-Control": "no-store",
    "Content-Type": "application/json; charset=utf-8",
    "X-Content-Type-Options": "nosniff",
  });

  if (origin) {
    headers.set("Access-Control-Allow-Origin", origin);
    headers.set("Access-Control-Allow-Methods", "GET, OPTIONS");
    headers.set("Access-Control-Allow-Headers", "Content-Type, X-Extension-Id");
    headers.set("Access-Control-Expose-Headers", "Retry-After, X-Fetched-At");
    headers.set("Access-Control-Max-Age", "86400");
    headers.set("Vary", "Origin");
  }

  return headers;
}

function errorResponse(status: number, message: string, reason: string, origin?: string): Response {
  return new Response(
    JSON.stringify({
      error: {
        code: status,
        errors: [{ domain: "global", message, reason }],
        message,
      },
    }),
    { headers: responseHeaders(origin), status },
  );
}

function invalidQuery(parameters: URLSearchParams, allowed: readonly string[], required: readonly string[]): boolean {
  for (const [name] of parameters) {
    if (!allowed.includes(name)) {
      return true;
    }
  }

  for (const name of allowed) {
    const count = parameters.getAll(name).length;
    if (count > 1 || (required.includes(name) && count !== 1)) {
      return true;
    }
  }

  return false;
}

function exactlyOnePresent(parameters: URLSearchParams, names: readonly string[]): boolean {
  return names.filter((name) => parameters.getAll(name).length === 1).length === 1;
}

function youtubeRequest(path: string, parameters: Record<string, string>, apiKey: string): URL {
  const url = new URL(`https://www.googleapis.com/youtube/v3/${path}`);

  for (const [name, value] of Object.entries(parameters)) {
    url.searchParams.set(name, value);
  }
  url.searchParams.set("key", apiKey);

  return url;
}

function recordUsage(env: Env, endpoint: string, status: number, client?: Client, source?: string): void {
  env.USAGE?.writeDataPoint({
    blobs: [endpoint, String(status), ...(client ? [client, source ?? "youtube"] : [])],
    doubles: [1],
  });
}

function parseVideoIds(value: string): string[] | null {
  const ids = value.split(",");
  if (ids.length === 0 || ids.length > MAX_VIDEO_IDS) {
    return null;
  }

  for (const id of ids) {
    if (!VIDEO_ID_PATTERN.test(id)) {
      return null;
    }
  }

  return ids;
}

function threadTarget(parameters: URLSearchParams): Record<string, string> | null {
  const videoId = parameters.get("videoId")?.trim();
  const channelId = parameters.get("channelId")?.trim();
  if (videoId != null) {
    return VIDEO_ID_PATTERN.test(videoId) ? { videoId } : null;
  }

  return channelId != null && CHANNEL_ID_PATTERN.test(channelId) ? { allThreadsRelatedToChannelId: channelId } : null;
}

function pageToken(parameters: URLSearchParams): Record<string, string> | null {
  const token = parameters.get("pageToken");
  if (token === null) {
    return {};
  }

  return token && token.length <= 1024 ? { pageToken: token } : null;
}

const ROUTES: Record<string, RouteDefinition> = {
  "/yt/commentThreads": {
    method: "commentThreads",
    ttl: HOUR,
    limiter: "SEARCH_RATE_LIMIT",
    parse(parameters) {
      if (
        invalidQuery(parameters, ["videoId", "channelId", "searchTerms", "pageToken"], ["searchTerms"]) ||
        !exactlyOnePresent(parameters, ["videoId", "channelId"])
      ) {
        return "Use one videoId or channelId with searchTerms; pageToken is optional.";
      }

      const target = threadTarget(parameters);
      const token = pageToken(parameters);
      const searchTerms = parameters.get("searchTerms")?.trim();
      if (!target || !token || !searchTerms || searchTerms.length > 200) {
        return "The video ID, channel ID, keyword, or page token is invalid.";
      }

      return { ...THREADS, ...target, searchTerms, ...token };
    },
  },
  // Every thread, newest first, for loading a whole video or channel (the site's "Load all").
  "/yt/threads": {
    method: "commentThreads",
    snapshot: true,
    limiter: "LOAD_RATE_LIMIT",
    parse(parameters) {
      if (
        invalidQuery(parameters, ["videoId", "channelId", "pageToken"], []) ||
        !exactlyOnePresent(parameters, ["videoId", "channelId"])
      ) {
        return "Use one videoId or channelId; pageToken is optional.";
      }

      const target = threadTarget(parameters);
      const token = pageToken(parameters);
      if (!target || !token) {
        return "The video ID, channel ID, or page token is invalid.";
      }

      return { ...THREADS, ...target, ...token };
    },
  },
  // All replies to one comment, beyond the five a thread includes.
  "/yt/comments": {
    method: "comments",
    ttl: HOUR,
    limiter: "SEARCH_RATE_LIMIT",
    parse(parameters) {
      const parentId = parameters.get("parentId")?.trim();
      const token = pageToken(parameters);
      if (
        invalidQuery(parameters, ["parentId", "pageToken"], ["parentId"]) ||
        !parentId ||
        !COMMENT_ID_PATTERN.test(parentId) ||
        !token
      ) {
        return "Use one valid parentId; pageToken is optional.";
      }

      return { maxResults: "100", part: "snippet", parentId, textFormat: "plainText", ...token };
    },
  },
  "/yt/channels": {
    method: "channels",
    ttl: 6 * HOUR,
    limiter: "SEARCH_RATE_LIMIT",
    parse(parameters) {
      if (invalidQuery(parameters, ["id", "forHandle"], []) || !exactlyOnePresent(parameters, ["id", "forHandle"])) {
        return "Use one channel id or forHandle.";
      }

      const channelId = parameters.get("id")?.trim();
      const forHandle = parameters.get("forHandle")?.trim();
      if ((channelId != null && !CHANNEL_ID_PATTERN.test(channelId)) || (forHandle != null && !HANDLE_PATTERN.test(forHandle))) {
        return "The channel ID or handle is invalid.";
      }

      return { part: "snippet,statistics", ...(channelId ? { id: channelId } : { forHandle: forHandle! }) };
    },
  },
  "/yt/videos": {
    method: "videos",
    ttl: HOUR,
    limiter: "SEARCH_RATE_LIMIT",
    parse(parameters) {
      if (invalidQuery(parameters, ["id"], ["id"])) {
        return "Use one or more video ids.";
      }

      const rawIds = parameters.get("id")?.trim();
      const videoIds = rawIds ? parseVideoIds(rawIds) : null;
      if (!videoIds) {
        return "The video ID list is invalid.";
      }

      return { id: videoIds.join(","), part: "snippet,statistics" };
    },
  },
};

function identify(request: Request, env: Env): { client: Client; origin: string } | null {
  const extensionId = request.headers.get("X-Extension-Id")?.trim() ?? "";
  if (extensionId) {
    const origin = `${EXTENSION_ORIGIN_PREFIX}${extensionId}`;
    const allowed = (env.ALLOWED_EXTENSION_ORIGIN ?? "").split(",").map((part) => part.trim());
    return allowed.includes(origin) ? { client: "extension", origin } : null;
  }

  const origin = request.headers.get("Origin") ?? "";
  const sites = (env.ALLOWED_SITE_ORIGINS ?? "").split(",").map((part) => part.trim());
  return origin && sites.includes(origin) ? { client: "site", origin } : null;
}

function budget(env: Env): Budget {
  const number = (value: string | undefined, fallback: number): number =>
    value && Number.isFinite(Number(value)) ? Number(value) : fallback;
  return {
    daily: number(env.DAILY_UNITS, 10000),
    siteShare: number(env.SITE_SHARE, 0.9),
    perIp: {
      extension: number(env.EXTENSION_IP_UNITS, 2000),
      site: number(env.SITE_IP_UNITS, 400),
    },
  };
}

function cacheKey(url: URL): Request {
  const key = new URL(url.pathname, url.origin);
  for (const [name, value] of [...url.searchParams].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))) {
    key.searchParams.append(name, value);
  }
  return new Request(key.toString());
}

async function snapshotKey(url: URL): Promise<string> {
  const target = url.searchParams.get("videoId") ?? url.searchParams.get("channelId");
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(url.searchParams.get("pageToken") ?? ""));
  return `threads/${target}/${[...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("")}`;
}

function jsonResponse(body: string, status: number, origin: string, fetchedAt: Date, contentType?: string | null): Response {
  const headers = responseHeaders(origin);
  headers.set("Content-Type", contentType ?? "application/json; charset=utf-8");
  headers.set("X-Fetched-At", fetchedAt.toISOString());
  return new Response(body, { headers, status });
}

function limitResponse(reason: Refusal, origin: string, now: Date): Response {
  const wait = secondsToReset(now);
  const hours = Math.max(1, Math.round(wait / HOUR));
  const message =
    reason === "dailyLimitExceeded"
      ? `Today's shared YouTube search budget is used up. It resets at midnight Pacific Time, in about ${hours} h.`
      : `You've reached today's search limit from this connection. It resets at midnight Pacific Time, in about ${hours} h.`;
  const response = errorResponse(429, message, reason, origin);
  response.headers.set("Retry-After", String(wait));
  return response;
}

export async function handleRequest(
  request: Request,
  env: Env,
  fetcher: typeof fetch = fetch,
  context: RequestContext = {},
): Promise<Response> {
  const url = new URL(request.url);
  const caller = identify(request, env);
  if (!caller) {
    return errorResponse(403, "This origin is not allowed to use the proxy.", "forbidden");
  }

  const { client, origin } = caller;
  const route = Object.hasOwn(ROUTES, url.pathname) ? ROUTES[url.pathname] : undefined;
  if (request.method === "OPTIONS") {
    if (!route) {
      return errorResponse(404, "Route not found.", "notFound", origin);
    }

    return new Response(null, { headers: responseHeaders(origin), status: 204 });
  }

  if (request.method !== "GET") {
    return errorResponse(405, "Only GET requests are supported.", "methodNotAllowed", origin);
  }

  if (!route) {
    return errorResponse(404, "Route not found.", "notFound", origin);
  }

  const parameters = route.parse(url.searchParams);
  if (typeof parameters === "string") {
    return errorResponse(400, parameters, "invalidParameter", origin);
  }

  if (!env.YOUTUBE_API_KEY) {
    return errorResponse(500, "The proxy is not configured.", "backendError", origin);
  }

  const limiter = env[route.limiter] ?? env.SEARCH_RATE_LIMIT;
  if (!limiter) {
    return errorResponse(500, "The proxy is not configured.", "backendError", origin);
  }

  // Local Wrangler requests do not supply this Cloudflare header; production requests do.
  const clientKey = request.headers.get("CF-Connecting-IP") ?? "local-development";
  const { success } = await limiter.limit({ key: clientKey });
  if (!success) {
    recordUsage(env, "rate_limited", 429);
    const response = errorResponse(429, "Too many requests. Please try again in a minute.", "rateLimitExceeded", origin);
    response.headers.set("Retry-After", "60");
    return response;
  }

  const now = new Date();
  const later = (promise: Promise<unknown>): void => {
    const logged = promise.catch((error) => console.error("background task failed", error));
    if (context.waitUntil) context.waitUntil(logged);
  };

  const key = route.snapshot
    ? env.SNAPSHOTS
      ? await snapshotKey(url)
      : null
    : route.ttl && context.cache
      ? cacheKey(url)
      : null;

  try {
    if (typeof key === "string") {
      const stored = await env.SNAPSHOTS!.get(key);
      if (stored && now.getTime() - stored.uploaded.getTime() < SNAPSHOT_MS) {
        recordUsage(env, route.method, 200, client, "snapshot");
        return jsonResponse(await stored.text(), 200, origin, stored.uploaded);
      }
    } else if (key) {
      const cached = await context.cache!.match(key);
      if (cached) {
        recordUsage(env, route.method, 200, client, "cache");
        return jsonResponse(
          await cached.text(),
          200,
          origin,
          new Date(cached.headers.get("X-Fetched-At") ?? now),
          cached.headers.get("Content-Type"),
        );
      }
    }
  } catch (error) {
    console.error("cache read failed", error);
  }

  const limits = budget(env);
  if (env.QUOTA) {
    let refusal: Refusal | null = null;
    try {
      refusal = await charge(env.QUOTA, client, clientKey, limits, now);
    } catch (error) {
      console.error("quota check failed", error);
    }
    if (refusal) {
      recordUsage(env, refusal, 429, client);
      return limitResponse(refusal, origin, now);
    }
  }

  let upstream: Response;
  try {
    upstream = await fetcher(youtubeRequest(route.method, parameters, env.YOUTUBE_API_KEY), {
      headers: {
        Accept: "application/json",
        "Cache-Control": "no-store",
      },
    });
  } catch (error) {
    if (error instanceof TypeError) {
      return errorResponse(502, "YouTube could not be reached.", "backendError", origin);
    }

    throw error;
  }

  const body = await upstream.text();
  recordUsage(env, route.method, upstream.status, client);
  if (env.QUOTA && upstream.status === 403 && body.includes('"quotaExceeded"')) {
    later(exhaust(env.QUOTA, limits, now));
  }

  if (upstream.ok && key) {
    if (typeof key === "string") {
      later(env.SNAPSHOTS!.put(key, body));
    } else {
      const copy = new Response(body, {
        headers: {
          "Cache-Control": `public, max-age=${route.ttl}`,
          "Content-Type": upstream.headers.get("Content-Type") ?? "application/json; charset=utf-8",
          "X-Fetched-At": now.toISOString(),
        },
      });
      later(context.cache!.put(key, copy));
    }
  }

  return jsonResponse(body, upstream.status, origin, now, upstream.headers.get("Content-Type"));
}

export default {
  fetch(request: Request, env: Env, context: { waitUntil(promise: Promise<unknown>): void }): Promise<Response> {
    return handleRequest(request, env, fetch, {
      cache: caches.default,
      waitUntil: (promise) => context.waitUntil(promise),
    });
  },
};
