import { clearToken, getToken } from "@/lib/auth";
import { cachedApiGet, clearApiCache } from "@/lib/api-cache";

export async function apiFetch(
  path: string,
  options: RequestInit = {},
) {
  const token = getToken();

  const headers = new Headers(options.headers);

  if (token) {
    headers.set("Authorization", `Bearer ${token}`);
  }

  if (options.body && !headers.has("Content-Type")) {
    headers.set("Content-Type", "application/json");
  }

  const request = {
    ...options,
    headers,
    cache: "no-store" as const,
  };
  const send = async () => {
    const response = await fetch(path, request);
    // Ignore responses belonging to a previous account after a login switch.
    if (response.status === 401 && token && getToken() === token) {
      clearToken();
      window.dispatchEvent(new Event("ehr-session-ended"));
    }
    return response;
  };
  if ((options.method || "GET").toUpperCase() === "GET") {
    return cachedApiGet(path, token, { ...options, headers }, send);
  }
  // Invalidate even after an ambiguous network failure: the write may have
  // reached the backend. Older in-flight reads cannot repopulate the cache.
  clearApiCache(true);
  try { return await send(); }
  finally { clearApiCache(true); }
}
