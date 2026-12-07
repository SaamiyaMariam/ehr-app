"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { ReactNode, useEffect, useState } from "react";
import { apiFetch } from "@/lib/api";
import { LoadingState } from "@/components/loading";

// Guard the entire Users subtree, including direct /users/new and detail URLs.
// The API separately checks the operator-granted course administrator flag.
export default function UsersLayout({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const [access, setAccess] = useState<{ path: string; allowed: boolean; error?: string } | null>(null);

  useEffect(() => {
    let cancelled = false;
    async function check() {
      try {
        const response = await apiFetch("/api/auth/me", { cache: "no-store" });
        if (!response.ok) throw new Error("Unable to verify administrator access. Sign in again or refresh to retry.");
        const me = await response.json();
        if (!cancelled) setAccess({ path: pathname, allowed: Boolean(me.is_course_admin) });
      } catch (err) {
        if (!cancelled) setAccess({ path: pathname, allowed: false, error: err instanceof Error ? err.message : "Unable to verify access." });
      }
    }
    check();
    return () => { cancelled = true; };
  }, [pathname]);

  if (!access || access.path !== pathname) {
    return <main className="flex flex-1 items-center justify-center"><LoadingState label="Checking administrator access" /></main>;
  }
  if (!access.allowed) {
    return <main className="flex-1 bg-slate-100"><div className="mx-auto max-w-3xl px-6 py-10">
      <h1 className="text-2xl font-semibold text-slate-900">Administrator access required</h1>
      <p role="alert" className="mt-3 text-slate-600">{access.error || "Only the course administrator can access Users."}</p>
      <Link href="/dashboard" className="ui-button ui-button-secondary mt-6">Back to dashboard</Link>
    </div></main>;
  }
  return children;
}
