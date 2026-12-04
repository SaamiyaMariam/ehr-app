"use client";

import { BackLink } from "@/components/record-actions";

import { useRouter } from "next/navigation";

import ServiceCodeForm from "@/components/service-code-form";
import { apiFetch } from "@/lib/api";
import { clearToken } from "@/lib/auth";
import { ServiceCode, emptyServiceCode } from "@/types/service-code";

export default function NewServiceCodePage() {
  const router = useRouter();

  async function createServiceCode(serviceCode: ServiceCode) {
    const response = await apiFetch("/api/service-codes", {
      method: "POST",
      body: JSON.stringify(serviceCode),
    });

    if (response.status === 401) {
      clearToken();
      router.replace("/login");
      return;
    }

    const data = await response.json();

    if (!response.ok) {
      throw new Error(
        data.error || `Unable to create service code (${response.status})`,
      );
    }

    router.push("/settings/service-codes");
  }

  return (
    <main className="flex-1 bg-slate-100">
      <div className="mx-auto max-w-5xl px-6 py-8">
        <BackLink href="/settings/service-codes">Service Codes</BackLink>
        <h1 className="text-2xl font-semibold text-slate-900">
          Add Service Code
        </h1>

        <div className="mt-6">
          <ServiceCodeForm
            initialServiceCode={emptyServiceCode}
            submitLabel="Create Service Code"
            onSubmit={createServiceCode}
          />
        </div>
      </div>
    </main>
  );
}
