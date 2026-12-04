"use client";

import { BackLink } from "@/components/record-actions";

import { useRouter } from "next/navigation";

import PatientForm from "@/components/patient-form";
import { apiFetch } from "@/lib/api";
import { clearToken } from "@/lib/auth";
import { Patient, emptyPatient } from "@/types/patient";

export default function NewPatientPage() {
  const router = useRouter();

  async function createPatient(patient: Patient) {
    const response = await apiFetch("/api/patients", {
      method: "POST",
      body: JSON.stringify(patient),
    });

    if (response.status === 401) {
      clearToken();
      router.replace("/login");
      return;
    }

    const data = await response.json();

    if (!response.ok) {
      throw new Error(
        data.error || `Unable to create patient (${response.status})`
      );
    }

    if (!data.id) {
      throw new Error("Patient created but server did not return an ID");
    }

    router.push("/patients");
  }

  return (
    <main className="flex-1 bg-slate-100">
      <div className="mx-auto max-w-5xl px-6 py-8">
        <BackLink href="/patients">Patients</BackLink>
        <h1 className="text-2xl font-semibold text-slate-900">
          Add New Patient
        </h1>

        <p className="mt-1 text-sm text-slate-500">
          Enter the patient information below.
        </p>

        <div className="mt-6">
          <PatientForm
            initialPatient={emptyPatient}
            submitLabel="Create Patient"
            onSubmit={createPatient}
          />
        </div>
      </div>
    </main>
  );
}
