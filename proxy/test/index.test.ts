import { expect, test } from "bun:test";
import { type CacheLike, type Env, handleRequest } from "../src/index";
import { Quota, type QuotaNamespace } from "../src/quota";

const extensionId = "test-extension-id";
const origin = `chrome-extension://${extensionId}`;
const videoId = "dQw4w9WgXcQ";
const channelId = "UC_x5XG1OV2P6uZZ5FSM9Ttw";

function environment(overrides: Partial<Env> = {}): Env {
  return {
    ALLOWED_EXTENSION_ORIGIN: origin,
    SEARCH_RATE_LIMIT: { limit: async () => ({ success: true }) },
    YOUTUBE_API_KEY: "server-only-key",
    ...overrides,
  };
}

function extensionRequest(path: string, options: RequestInit = {}): Request {
  const headers = new Headers(options.headers);
  headers.set("X-Extension-Id", extensionId);
  headers.set("CF-Connecting-IP", "203.0.113.1");

  return new Request(`https://proxy.example${path}`, { ...options, headers });
}

test("forwards a fixed, encoded commentThreads request and preserves its JSON response", async () => {
  const seenUrls: URL[] = [];
  const upstreamBody = JSON.stringify({ items: [{ id: "thread-1" }], nextPageToken: "next" });
  const fetcher: typeof fetch = async (input) => {
    seenUrls.push(new URL(input instanceof Request ? input.url : input.toString()));
    return new Response(upstreamBody, { headers: { "Content-Type": "application/json" } });
  };

  const response = await handleRequest(
    extensionRequest(`/yt/commentThreads?videoId=${videoId}&searchTerms=space%20%26%20time&pageToken=opaque%3Dtoken`),
    environment(),
    fetcher,
  );

  expect(response.status).toBe(200);
  expect(await response.text()).toBe(upstreamBody);
  expect(response.headers.get("Access-Control-Allow-Origin")).toBe(origin);
  expect(response.headers.get("Cache-Control")).toBe("no-store");
  expect(seenUrls).toHaveLength(1);
  expect(seenUrls[0].pathname).toBe("/youtube/v3/commentThreads");
  expect(seenUrls[0].searchParams.get("part")).toBe("snippet,replies");
  expect(seenUrls[0].searchParams.get("maxResults")).toBe("100");
  expect(seenUrls[0].searchParams.get("order")).toBe("time");
  expect(seenUrls[0].searchParams.get("textFormat")).toBe("plainText");
  expect(seenUrls[0].searchParams.get("searchTerms")).toBe("space & time");
  expect(seenUrls[0].searchParams.get("pageToken")).toBe("opaque=token");
  expect(seenUrls[0].searchParams.get("videoId")).toBe(videoId);
  expect(seenUrls[0].searchParams.get("allThreadsRelatedToChannelId")).toBeNull();
  expect(seenUrls[0].searchParams.get("key")).toBe("server-only-key");
  expect(upstreamBody).not.toContain("server-only-key");
});

test("forwards channel commentThreads as allThreadsRelatedToChannelId", async () => {
  const seenUrls: URL[] = [];
  const response = await handleRequest(
    extensionRequest(`/yt/commentThreads?channelId=${channelId}&searchTerms=hello`),
    environment(),
    async (input) => {
      seenUrls.push(new URL(input instanceof Request ? input.url : input.toString()));
      return new Response("{}", { headers: { "Content-Type": "application/json" } });
    },
  );

  expect(response.status).toBe(200);
  expect(seenUrls[0].searchParams.get("allThreadsRelatedToChannelId")).toBe(channelId);
  expect(seenUrls[0].searchParams.get("videoId")).toBeNull();
  expect(seenUrls[0].searchParams.get("searchTerms")).toBe("hello");
});

test("rejects mixed or invalid commentThreads filters without fetching", async () => {
  let fetchCount = 0;
  const fetcher: typeof fetch = async () => {
    fetchCount += 1;
    return new Response();
  };

  const mixed = await handleRequest(
    extensionRequest(`/yt/commentThreads?videoId=${videoId}&channelId=${channelId}&searchTerms=hello`),
    environment(),
    fetcher,
  );
  expect(mixed.status).toBe(400);

  const invalidChannel = await handleRequest(
    extensionRequest("/yt/commentThreads?channelId=not-a-channel&searchTerms=hello"),
    environment(),
    fetcher,
  );
  expect(invalidChannel.status).toBe(400);
  expect(fetchCount).toBe(0);
});

test("rejects unknown, duplicate, and client-controlled upstream parameters without fetching", async () => {
  let fetchCount = 0;
  const fetcher: typeof fetch = async () => {
    fetchCount += 1;
    return new Response();
  };

  const response = await handleRequest(
    extensionRequest(`/yt/commentThreads?videoId=${videoId}&videoId=${videoId}&searchTerms=hello&key=leak`),
    environment(),
    fetcher,
  );

  expect(response.status).toBe(400);
  expect(fetchCount).toBe(0);
  expect(await response.text()).not.toContain("server-only-key");
});

test("rejects requests from other extensions and supports valid preflight", async () => {
  const foreignRequest = new Request(`https://proxy.example/yt/commentThreads?videoId=${videoId}&searchTerms=hello`, {
    headers: { "X-Extension-Id": "another-extension" },
  });
  const foreignResponse = await handleRequest(foreignRequest, environment());
  expect(foreignResponse.status).toBe(403);
  expect(foreignResponse.headers.get("Access-Control-Allow-Origin")).toBeNull();

  const preflight = await handleRequest(extensionRequest("/yt/commentThreads", { method: "OPTIONS" }), environment());
  expect(preflight.status).toBe(204);
  expect(preflight.headers.get("Access-Control-Allow-Origin")).toBe(origin);
  expect(preflight.headers.get("Vary")).toBe("Origin");
});

test("accepts any origin listed in a comma-separated ALLOWED_EXTENSION_ORIGIN", async () => {
  const productionId = "ecidemeccmgcmgaadfdaoajoalnbpgkl";
  const developmentId = "ibioeedijjmalffngabbjchjcpoakobn";
  const env = environment({
    ALLOWED_EXTENSION_ORIGIN: `chrome-extension://${productionId}, chrome-extension://${developmentId}`,
  });
  const fetcher: typeof fetch = async () =>
    new Response("{}", { headers: { "Content-Type": "application/json" } });

  for (const id of [productionId, developmentId]) {
    const response = await handleRequest(
      new Request(`https://proxy.example/yt/commentThreads?videoId=${videoId}&searchTerms=hello`, {
        headers: { "CF-Connecting-IP": "203.0.113.1", "X-Extension-Id": id },
      }),
      env,
      fetcher,
    );
    expect(response.status).toBe(200);
    expect(response.headers.get("Access-Control-Allow-Origin")).toBe(`chrome-extension://${id}`);
  }

  const rejected = await handleRequest(
    new Request(`https://proxy.example/yt/commentThreads?videoId=${videoId}&searchTerms=hello`, {
      headers: { "CF-Connecting-IP": "203.0.113.1", "X-Extension-Id": "not-listed" },
    }),
    env,
    fetcher,
  );
  expect(rejected.status).toBe(403);
});

test("returns a rate-limit response before calling YouTube and records aggregate telemetry", async () => {
  const points: Array<{ blobs: string[]; doubles: number[] }> = [];
  let fetchCount = 0;
  const response = await handleRequest(
    extensionRequest(`/yt/commentThreads?videoId=${videoId}&searchTerms=hello`),
    environment({
      SEARCH_RATE_LIMIT: { limit: async () => ({ success: false }) },
      USAGE: { writeDataPoint: (point) => points.push(point) },
    }),
    async () => {
      fetchCount += 1;
      return new Response();
    },
  );

  expect(response.status).toBe(429);
  expect(response.headers.get("Retry-After")).toBe("60");
  expect(fetchCount).toBe(0);
  expect(points).toEqual([{ blobs: ["rate_limited", "429"], doubles: [1] }]);
});

test("proxies video metadata, channel lookups, and preserves YouTube API errors", async () => {
  const urls: URL[] = [];
  const errorBody = JSON.stringify({ error: { errors: [{ reason: "commentsDisabled" }] } });
  const videoResponse = await handleRequest(
    extensionRequest(`/yt/videos?id=${videoId}`),
    environment(),
    async (input) => {
      urls.push(new URL(input instanceof Request ? input.url : input.toString()));
      return new Response(errorBody, { headers: { "Content-Type": "application/json" }, status: 403 });
    },
  );

  expect(videoResponse.status).toBe(403);
  expect(await videoResponse.text()).toBe(errorBody);
  expect(urls[0].pathname).toBe("/youtube/v3/videos");
  expect(urls[0].searchParams.get("part")).toBe("snippet,statistics");
  expect(urls[0].searchParams.get("id")).toBe(videoId);

  const batchIds = `${videoId},abcdefghijk`;
  const batchResponse = await handleRequest(
    extensionRequest(`/yt/videos?id=${batchIds}`),
    environment(),
    async (input) => {
      urls.push(new URL(input instanceof Request ? input.url : input.toString()));
      return new Response("{}", { headers: { "Content-Type": "application/json" } });
    },
  );
  expect(batchResponse.status).toBe(200);
  expect(urls[1].searchParams.get("id")).toBe(batchIds);

  const channelResponse = await handleRequest(
    extensionRequest("/yt/channels?forHandle=openai"),
    environment(),
    async (input) => {
      urls.push(new URL(input instanceof Request ? input.url : input.toString()));
      return new Response("{}", { headers: { "Content-Type": "application/json" } });
    },
  );
  expect(channelResponse.status).toBe(200);
  expect(urls[2].pathname).toBe("/youtube/v3/channels");
  expect(urls[2].searchParams.get("part")).toBe("snippet,statistics");
  expect(urls[2].searchParams.get("forHandle")).toBe("openai");

  const byIdResponse = await handleRequest(
    extensionRequest(`/yt/channels?id=${channelId}`),
    environment(),
    async (input) => {
      urls.push(new URL(input instanceof Request ? input.url : input.toString()));
      return new Response("{}", { headers: { "Content-Type": "application/json" } });
    },
  );
  expect(byIdResponse.status).toBe(200);
  expect(urls[3].searchParams.get("id")).toBe(channelId);
});

test("rejects invalid channel and video batch requests without fetching", async () => {
  let fetchCount = 0;
  const fetcher: typeof fetch = async () => {
    fetchCount += 1;
    return new Response();
  };

  expect((await handleRequest(extensionRequest("/yt/channels?id=bad&forHandle=openai"), environment(), fetcher)).status).toBe(400);
  expect((await handleRequest(extensionRequest("/yt/channels?forHandle=ab"), environment(), fetcher)).status).toBe(400);
  expect((await handleRequest(extensionRequest("/yt/videos?id=not-a-video-id"), environment(), fetcher)).status).toBe(400);
  expect(fetchCount).toBe(0);
});

test("does not expose configuration when the upstream is unreachable or a secret is absent", async () => {
  const networkResponse = await handleRequest(
    extensionRequest(`/yt/commentThreads?videoId=${videoId}&searchTerms=hello`),
    environment(),
    async () => {
      throw new TypeError("offline");
    },
  );
  expect(networkResponse.status).toBe(502);
  expect(await networkResponse.text()).not.toContain("server-only-key");

  const missingSecretResponse = await handleRequest(
    extensionRequest(`/yt/commentThreads?videoId=${videoId}&searchTerms=hello`),
    environment({ YOUTUBE_API_KEY: undefined }),
    async () => new Response(),
  );
  expect(missingSecretResponse.status).toBe(500);
  expect(await missingSecretResponse.text()).not.toContain("server-only-key");
});

function memoryQuota(): QuotaNamespace {
  const rows = new Map<string, number>();
  const quota = new Quota({
    storage: {
      sql: {
        exec(query: string, ...bindings: unknown[]) {
          if (query.startsWith("SELECT units")) {
            const [day, key] = bindings as [string, string];
            const units = rows.get(`${day}|${key}`);
            return { toArray: () => (units === undefined ? [] : [{ units }]) };
          }
          if (query.startsWith("INSERT INTO usage")) {
            const [day, key, units] = bindings as [string, string, number];
            rows.set(`${day}|${key}`, units);
          } else if (query.startsWith("DELETE FROM usage")) {
            const [day] = bindings as [string];
            for (const composite of [...rows.keys()]) {
              if (!composite.startsWith(`${day}|`)) rows.delete(composite);
            }
          }
          return { toArray: () => [] };
        },
      },
    },
  });

  return {
    idFromName: (name) => name,
    get: () => ({
      fetch: (input, init) => quota.fetch(new Request(input, init)),
    }),
  };
}

test("accepts configured site origins and proxies /yt/threads and /yt/comments", async () => {
  const seenUrls: URL[] = [];
  let loadLimiterCalls = 0;
  const fetcher: typeof fetch = async (input) => {
    seenUrls.push(new URL(input instanceof Request ? input.url : input.toString()));
    return new Response(JSON.stringify({ items: [] }), { headers: { "Content-Type": "application/json" } });
  };
  const env = environment({
    ALLOWED_SITE_ORIGINS: "https://incredible.tools, http://localhost:4173",
    LOAD_RATE_LIMIT: {
      limit: async () => {
        loadLimiterCalls += 1;
        return { success: true };
      },
    },
  });

  const threadsRes = await handleRequest(
    new Request(`https://proxy.example/yt/threads?videoId=${videoId}`, {
      headers: { Origin: "https://incredible.tools", "CF-Connecting-IP": "203.0.113.2" },
    }),
    env,
    fetcher,
  );
  expect(threadsRes.status).toBe(200);
  expect(threadsRes.headers.get("Access-Control-Allow-Origin")).toBe("https://incredible.tools");
  expect(threadsRes.headers.get("Access-Control-Expose-Headers")).toBe("Retry-After, X-Fetched-At");
  expect(threadsRes.headers.get("X-Fetched-At")).toBeTruthy();
  expect(loadLimiterCalls).toBe(1);
  expect(seenUrls[0].pathname).toBe("/youtube/v3/commentThreads");
  expect(seenUrls[0].searchParams.get("videoId")).toBe(videoId);
  expect(seenUrls[0].searchParams.get("searchTerms")).toBeNull();

  const commentsRes = await handleRequest(
    new Request("https://proxy.example/yt/comments?parentId=Ugw1234567890", {
      headers: { Origin: "https://incredible.tools", "CF-Connecting-IP": "203.0.113.2" },
    }),
    env,
    fetcher,
  );
  expect(commentsRes.status).toBe(200);
  expect(seenUrls[1].pathname).toBe("/youtube/v3/comments");
  expect(seenUrls[1].searchParams.get("parentId")).toBe("Ugw1234567890");
  expect(seenUrls[1].searchParams.get("part")).toBe("snippet");

  const badParent = await handleRequest(
    new Request("https://proxy.example/yt/comments?parentId=bad", {
      headers: { Origin: "https://incredible.tools" },
    }),
    env,
    fetcher,
  );
  expect(badParent.status).toBe(400);
});

test("serves fresh R2 snapshots for /yt/threads and edge cache entries for /yt/videos", async () => {
  const snapshots = new Map<string, { body: string; uploaded: Date }>();
  const edgeCache = new Map<string, Response>();
  const cache: CacheLike = {
    async match(request) {
      return edgeCache.get(request.url)?.clone();
    },
    async put(request, response) {
      edgeCache.set(request.url, response.clone());
    },
  };
  const pending: Promise<unknown>[] = [];
  const points: Array<{ blobs: string[]; doubles: number[] }> = [];
  let fetchCount = 0;
  const fetcher: typeof fetch = async () => {
    fetchCount += 1;
    return new Response(JSON.stringify({ fetchCount }), { headers: { "Content-Type": "application/json" } });
  };
  const env = environment({
    LOAD_RATE_LIMIT: { limit: async () => ({ success: true }) },
    SNAPSHOTS: {
      async get(key) {
        const entry = snapshots.get(key);
        return entry ? { uploaded: entry.uploaded, text: async () => entry.body } : null;
      },
      async put(key, value) {
        snapshots.set(key, { body: value, uploaded: new Date() });
      },
    },
    USAGE: { writeDataPoint: (point) => points.push(point) },
  });
  const context = { cache, waitUntil: (promise: Promise<unknown>) => void pending.push(promise) };

  const firstThread = await handleRequest(extensionRequest(`/yt/threads?videoId=${videoId}`), env, fetcher, context);
  expect(firstThread.status).toBe(200);
  await Promise.all(pending.splice(0));

  const secondThread = await handleRequest(extensionRequest(`/yt/threads?videoId=${videoId}`), env, fetcher, context);
  expect(secondThread.status).toBe(200);
  expect(await secondThread.text()).toBe(JSON.stringify({ fetchCount: 1 }));
  expect(fetchCount).toBe(1);

  const firstVideo = await handleRequest(extensionRequest(`/yt/videos?id=${videoId}`), env, fetcher, context);
  expect(firstVideo.status).toBe(200);
  await Promise.all(pending.splice(0));

  const secondVideo = await handleRequest(extensionRequest(`/yt/videos?id=${videoId}`), env, fetcher, context);
  expect(secondVideo.status).toBe(200);
  expect(await secondVideo.text()).toBe(JSON.stringify({ fetchCount: 2 }));
  expect(fetchCount).toBe(2);

  expect(points.map((p) => p.blobs)).toEqual([
    ["commentThreads", "200", "extension", "youtube"],
    ["commentThreads", "200", "extension", "snapshot"],
    ["videos", "200", "extension", "youtube"],
    ["videos", "200", "extension", "cache"],
  ]);
});

test("enforces per-IP and daily site budgets via QUOTA and marks daily budget exhausted on 403 quotaExceeded", async () => {
  const quota = memoryQuota();
  const pending: Promise<unknown>[] = [];
  const env = environment({
    ALLOWED_SITE_ORIGINS: "https://incredible.tools",
    DAILY_UNITS: "2",
    SITE_SHARE: "0.5",
    SITE_IP_UNITS: "1",
    EXTENSION_IP_UNITS: "2",
    QUOTA: quota,
  });
  const okFetcher: typeof fetch = async () =>
    new Response("{}", { headers: { "Content-Type": "application/json" } });

  // 1st site request consumes 1 unit (total=1, which hits siteShare 0.5 * 2 = 1).
  const firstSite = await handleRequest(
    new Request(`https://proxy.example/yt/videos?id=${videoId}`, {
      headers: { Origin: "https://incredible.tools", "CF-Connecting-IP": "198.51.100.1" },
    }),
    env,
    okFetcher,
  );
  expect(firstSite.status).toBe(200);

  // 2nd site request (even from another IP) is rejected by dailyLimitExceeded.
  const secondSite = await handleRequest(
    new Request(`https://proxy.example/yt/videos?id=${videoId}`, {
      headers: { Origin: "https://incredible.tools", "CF-Connecting-IP": "198.51.100.2" },
    }),
    env,
    okFetcher,
  );
  expect(secondSite.status).toBe(429);
  expect(secondSite.headers.get("Retry-After")).toBeTruthy();
  expect(await secondSite.text()).toContain("dailyLimitExceeded");

  // Extension still gets its remaining reserve until its per-IP cap hits.
  const firstExt = await handleRequest(extensionRequest(`/yt/videos?id=${videoId}`), env, okFetcher);
  expect(firstExt.status).toBe(200);

  const secondExt = await handleRequest(
    extensionRequest(`/yt/videos?id=${videoId}`),
    env,
    async () =>
      new Response(JSON.stringify({ error: { errors: [{ reason: "quotaExceeded" }] } }), {
        headers: { "Content-Type": "application/json" },
        status: 403,
      }),
    { waitUntil: (promise) => void pending.push(promise) },
  );
  expect(secondExt.status).toBe(403);
  await Promise.all(pending.splice(0));

  // Same extension IP is now at EXTENSION_IP_UNITS (2), so next request is userDailyLimitExceeded.
  const thirdExt = await handleRequest(extensionRequest(`/yt/videos?id=${videoId}`), env, okFetcher);
  expect(thirdExt.status).toBe(429);
  expect(await thirdExt.text()).toContain("userDailyLimitExceeded");
});
