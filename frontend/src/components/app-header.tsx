"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { apiFetch } from "@/lib/api";
import { clearToken, getToken } from "@/lib/auth";
import { Icon } from "@/components/ui-icons";

export default function AppHeader() {
  const pathname = usePathname();
  const router = useRouter();
  const [username, setUsername] = useState("");
  const publicPage = pathname === "/" || pathname === "/login" || pathname === "/signup";

  useEffect(() => {
    if (publicPage) return;
    let cancelled = false;
    async function loadUser() {
      if (!getToken()) {
        router.replace("/login");
        return;
      }
      try {
        const response = await apiFetch("/api/auth/me");
        if (cancelled) return;
        if (response.status === 401) {
          clearToken();
          setUsername("");
          router.replace("/login");
          return;
        }
        if (response.ok) {
          const user = await response.json();
          if (!cancelled) setUsername(user.username);
        }
      } catch {
        // Keep Logout available if the API is temporarily unreachable.
      }
    }
    loadUser();
    return () => { cancelled = true; };
  }, [pathname, publicPage, router]);

  if (publicPage) return null;

  return (
    <header className="app-header">
      <div className="mx-auto flex max-w-7xl items-center justify-between gap-4 px-6 py-4">
        <Link href="/dashboard" className="app-brand shrink-0" aria-label="EHR dashboard">
          <span className="brand-mark"><Icon name="plus" width="19" height="19" /></span>
          EHR
          <span className="ml-3 hidden border-l pl-4 text-xs font-normal tracking-normal text-slate-500 sm:block">Practice workspace</span>
        </Link>
        <div className="flex min-w-0 items-center gap-3 sm:gap-4">
          <span className="header-avatar hidden sm:grid" aria-hidden="true">{username.slice(0, 2).toUpperCase()}</span>
          <span className="truncate text-sm text-slate-700" title={username}>{username}</span>
          <button
            type="button"
            className="ui-button ui-button-secondary shrink-0"
            onClick={() => {
              clearToken();
              setUsername("");
              router.replace("/login");
            }}
          >
            Logout
          </button>
        </div>
      </div>
    </header>
  );
}
