import { clearApiCache } from "@/lib/api-cache";

const TOKEN_KEY = "ehr_auth_token";

export function setToken(token: string) {
  clearApiCache(true);
  localStorage.setItem(TOKEN_KEY, token);
}

export function getToken() {
  return localStorage.getItem(TOKEN_KEY);
}

export function clearToken() {
  clearApiCache(true);
  localStorage.removeItem(TOKEN_KEY);
}
