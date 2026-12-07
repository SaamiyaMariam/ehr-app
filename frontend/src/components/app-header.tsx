"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { apiFetch } from "@/lib/api";
import { clearToken, getToken } from "@/lib/auth";
import { Icon } from "@/components/ui-icons";
import Image from "next/image";
import logo from "./sharp-digital-academy-logo2.png";

export default function AppHeader() {
  const pathname = usePathname();
  const router = useRouter();
  const [username, setUsername] = useState("");
  const [courseAdmin, setCourseAdmin] = useState(false);
  const [courseExpiry, setCourseExpiry] = useState<string | null>(null);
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
          if (!cancelled) {
            setUsername(user.username);
            setCourseAdmin(Boolean(user.is_course_admin));
            setCourseExpiry(user.access_expires_at || null);
          }
        }
      } catch {
        // Keep Logout available if the API is temporarily unreachable.
      }
    }
    loadUser();
    return () => { cancelled = true; };
  }, [pathname, publicPage, router]);

  useEffect(() => {
    const endSession = () => {
      setUsername("");
      setCourseAdmin(false);
      router.replace("/login");
    };
    window.addEventListener("ehr-session-ended", endSession);
    return () => window.removeEventListener("ehr-session-ended", endSession);
  }, [router]);

  useEffect(() => {
    if (publicPage || !courseExpiry) return;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout>;
    async function checkExpiry() {
      try {
        const response = await apiFetch("/api/auth/me", { cache: "no-store" });
        if (cancelled || response.status === 401) return;
        if (response.ok) {
          const me = await response.json();
          if (cancelled) return;
          const updated = me.access_expires_at || null;
          setCourseExpiry(updated);
          // Long courses exceed the browser timer limit; re-arm until expiry.
          if (updated === courseExpiry) schedule();
          return;
        }
      } catch { /* Retry a read if the connection is temporarily unavailable. */ }
      if (!cancelled) timer = setTimeout(checkExpiry, 60_000);
    }
    function schedule() {
      const remaining = new Date(courseExpiry!).getTime() - Date.now();
      const delay = remaining > 0 ? Math.min(remaining + 100, 2_147_000_000) : 60_000;
      timer = setTimeout(checkExpiry, delay);
    }
    const remaining = new Date(courseExpiry).getTime() - Date.now();
    if (remaining <= 0) timer = setTimeout(checkExpiry, 0);
    else schedule();
    return () => { cancelled = true; clearTimeout(timer); };
  }, [courseExpiry, publicPage]);

  if (publicPage) return null;

  return (
    <header className="app-header">
      <div className="mx-auto flex max-w-7xl items-center justify-between gap-4 px-6 py-4">
        <Link href="/dashboard" className="app-brand shrink-0" aria-label="EHR dashboard">
          <Image
            src={logo}
            alt="Sharp Digital Academy"
            width={40}
            height={40}
            className="h-10 w-auto shrink-0 object-contain"
          />
          EHR
          <span className="ml-3 hidden border-l pl-4 text-xs font-normal tracking-normal text-slate-500 sm:block">Practice workspace</span>
        </Link>
        <div className="flex min-w-0 items-center gap-3 sm:gap-4">
          {courseAdmin && <Link href="/course" className="ui-text-link text-sm">Course Admin</Link>}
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
