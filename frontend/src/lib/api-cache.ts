// Private records stay in memory, never localStorage or a shared browser cache.
// Changing account, logging out, edits, or returning to the tab discard them.
type Entry = { body: string; headers: [string, string][]; expires: number; bytes: number };
const entries = new Map<string, Entry>();
const pending = new Map<string, Promise<Response>>();
let session: string | null = null;
let revision = 0;
let size = 0;
const INVALIDATE_KEY = "ehr_cache_revision";

export function clearApiCache(broadcast = false) {
  revision++;
  entries.clear();
  pending.clear();
  size = 0;
  if (broadcast && typeof window !== "undefined") {
    try { localStorage.setItem(INVALIDATE_KEY, `${Date.now()}-${Math.random()}`); } catch { /* storage may be disabled */ }
  }
}

if (typeof window !== "undefined") {
  window.addEventListener("storage", (event) => {
    if (event.key === INVALIDATE_KEY || event.key === "ehr_auth_token" || event.key === null) clearApiCache();
  });
  window.addEventListener("focus", () => clearApiCache());
}

function ttl(path: string) {
  // Financial searches, balances, ledgers, and documents always go to the API.
  // Reference data and basic navigation lists can be reused briefly.
  if (/^\/api\/(service-codes|payers|clinicians)(\/[^/?]+)?$/.test(path)) return 30_000;
  if (/^\/api\/(patients|users)(\/[^/?]+)?$/.test(path)
    || /^\/api\/users\/[^/?]+\/roles$/.test(path)
    || path === "/api/auth/me" || path === "/api/auth/me/roles") return 15_000;
  return 0;
}

export async function cachedApiGet(path: string, token: string | null, options: RequestInit, send: () => Promise<Response>) {
  if (token !== session) {
    clearApiCache();
    session = token;
  }
  // Caller-owned abort signals and explicit refreshes keep their own request.
  if (options.cache === "no-store" || options.cache === "reload") clearApiCache();
  if (!token || options.signal || options.cache === "no-store" || options.cache === "reload"
    || !path.startsWith("/api/")) return send();
  const key = JSON.stringify([path, Array.from(new Headers(options.headers).entries())]);
  const hit = entries.get(key);
  if (hit && hit.expires > Date.now()) return new Response(hit.body, { headers: hit.headers });
  if (hit) { entries.delete(key); size -= hit.bytes; }
  const existing = pending.get(key);
  if (existing) return (await existing).clone();
  const startedAt = revision;
  const duration = ttl(path);
  const request = (async () => {
    const response = await send();
    if (response.status === 401 || response.status === 403) clearApiCache();
    if (duration && response.status === 200 && response.headers.get("content-type")?.includes("application/json")
      && !response.headers.has("set-cookie")) {
      const body = await response.clone().text();
      // Bound the cache to 64 responses / approximately 4 MB of string storage.
      const bytes = body.length * 2;
      if (bytes <= 512_000 && revision === startedAt && token === session) {
        for (const [oldKey, old] of entries) {
          if (old.expires <= Date.now() || entries.size >= 64 || size + bytes > 4_000_000) {
            entries.delete(oldKey); size -= old.bytes;
          }
        }
        const headers = new Headers(response.headers);
        headers.delete("content-length");
        headers.delete("content-encoding");
        entries.set(key, { body, bytes, headers: Array.from(headers.entries()), expires: Date.now() + duration });
        size += bytes;
      }
    }
    return response;
  })();
  pending.set(key, request);
  try { return (await request).clone(); }
  finally { if (pending.get(key) === request) pending.delete(key); }
}
