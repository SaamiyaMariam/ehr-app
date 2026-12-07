"use client";

import { CardSkeleton } from "@/components/loading";

import Link from "next/link";
import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";

import { clearToken, getToken } from "@/lib/auth";
import { apiFetch } from "@/lib/api";
import { Icon, type IconName } from "@/components/ui-icons";

const modules: { href: string; title: string; description: string; icon: IconName }[] = [
  { href: "/billing", title: "Billing", description: "Transactions, claims, payments and reports.", icon: "billing" },
  { href: "/patients", title: "Patients", description: "Add, view, and update patient records.", icon: "patients" },
  { href: "/users", title: "Users", description: "Add and manage your practice team.", icon: "users" },
  { href: "/payers", title: "Payers", description: "Manage payers and insurance billing details.", icon: "payers" },
  { href: "/settings/service-codes", title: "Service Codes", description: "Manage billing codes and standard rates.", icon: "codes" },
  { href: "/settings/billing", title: "Billing Settings", description: "Set billing defaults and your claim profile.", icon: "settings" },
];

type User = {
  id: string;
  first_name: string;
  last_name: string;
  username: string;
  email: string;
  workspace_name: string;
  is_course_admin?: boolean;
  access_expires_at?: string | null;
};

export default function DashboardPage() {
  const router = useRouter();
  const [user, setUser] = useState<User | null>(null);
  const [roleCount, setRoleCount] = useState<number | null>(null);

  useEffect(() => {
    async function loadUser() {
      const token = getToken();

      if (!token) {
        router.replace("/login");
        return;
      }

      const response = await apiFetch("/api/auth/me");

      if (!response.ok) {
        clearToken();
        router.replace("/login");
        return;
      }

      const me: User = await response.json();
      setUser(me);

      // New workspace owners have every role; legacy staff retain their
      // assigned permissions within the original practice.
      const rolesResponse = await apiFetch("/api/auth/me/roles");

      if (rolesResponse.ok) {
        setRoleCount((await rolesResponse.json()).length);
      }
    }

    loadUser();
  }, [router]);

  if (!user) {
    return (
      <main className="flex-1 bg-slate-100">
        <div className="mx-auto max-w-7xl px-6 py-10 sm:py-12">
          <div aria-hidden="true" className="mb-8 space-y-3">
            <span className="ui-skeleton block h-9 w-48" />
            <span className="ui-skeleton block h-4 w-2/3 max-w-sm" />
          </div>
          <CardSkeleton label="Loading your workspace" variant="module" />
        </div>
      </main>
    );
  }

  return (
    <main className="flex-1 bg-slate-100">
      <div className="mx-auto max-w-7xl px-6 py-10 sm:py-12">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <h1 className="text-3xl font-semibold text-slate-900">Dashboard</h1>
            <p className="mt-1 text-slate-500">
              Welcome, {user.first_name}. Choose a module to get started.
            </p>
          </div>
          <p className="inline-flex items-center gap-2 rounded-full border bg-white px-4 py-2 text-sm text-slate-600" data-testid="workspace-name">
            <span className="h-1.5 w-1.5 rounded-full bg-slate-400" aria-hidden="true" />
            {user.workspace_name}
          </p>
        </div>

        {user.is_course_admin && (
          <Link href="/course" className="ui-card ui-card-link mt-6 block p-5">
            <h2 className="text-lg font-semibold text-slate-900">Course Administration</h2>
            <p className="mt-1 text-sm text-slate-600">Invite students, copy signup links and manage course access.</p>
          </Link>
        )}
        {user.access_expires_at && <p className="mt-4 text-sm text-slate-600">Course access ends {new Date(user.access_expires_at).toLocaleString()}.</p>}

        {roleCount === 0 && (
          <div role="status" className="mt-6 rounded-lg bg-amber-50 p-4 text-sm text-amber-900" data-testid="no-role-notice">
            Your account has no role yet, so practice data is hidden. Ask a practice
            administrator to assign you a role.
          </div>
        )}

        <div className={`mt-8 grid gap-5 sm:grid-cols-2 lg:grid-cols-3 ${roleCount === 0 ? "hidden" : ""}`}>
          {modules.filter(module => module.href !== "/users" || user.is_course_admin).map((module) => (
            <Link key={module.href} href={module.href} className="ui-card ui-card-link module-card">
              <span className="module-icon mb-7"><Icon name={module.icon} width="23" height="23" /></span>
              <h2 className="text-lg font-semibold text-slate-900">{module.title}</h2>
              <p className="mt-2 max-w-xs text-sm leading-relaxed text-slate-500">{module.description}</p>
            </Link>
          ))}
        </div>
      </div>
    </main>
  );
}
