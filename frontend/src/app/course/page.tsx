"use client";

import Link from "next/link";
import { FormEvent, useCallback, useEffect, useState } from "react";
import { apiFetch } from "@/lib/api";
import { PendingLabel } from "@/components/loading";

type Invitation = {
  id: string; email: string; access_days: number; expires_at: string;
  created_at: string; status: "pending" | "accepted" | "expired" | "revoked";
};
type Student = {
  id: string; email: string; first_name: string; last_name: string;
  access_expires_at: string | null; disabled: boolean; status: string;
};
type NewLink = { email: string; url: string };

function dateTime(value: string | null) {
  return value ? new Date(value).toLocaleString() : "No expiry set";
}
function localDateTime(value: string | null) {
  if (!value) return "";
  const date = new Date(value);
  return new Date(date.getTime() - date.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
}

async function request(path: string, options?: RequestInit) {
  const response = await apiFetch(path, { ...options, cache: "no-store" });
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || "Unable to complete your request.");
  return data;
}

export default function CoursePage() {
  const [allowed, setAllowed] = useState(false);
  const [loading, setLoading] = useState(true);
  const [invitations, setInvitations] = useState<Invitation[]>([]);
  const [students, setStudents] = useState<Student[]>([]);
  const [duration, setDuration] = useState("7");
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [newLink, setNewLink] = useState<NewLink | null>(null);
  const [query, setQuery] = useState("");

  const load = useCallback(async (search = "") => {
    const suffix = "?q=" + encodeURIComponent(search);
    const [invites, accounts] = await Promise.all([
      request("/api/course/invitations" + suffix), request("/api/course/students" + suffix),
    ]);
    setInvitations(invites); setStudents(accounts);
  }, []);

  useEffect(() => {
    let cancelled = false;
    async function start() {
      try {
        const me = await request("/api/auth/me");
        if (cancelled) return;
        if (!me.is_course_admin) throw new Error("Course administrator access is required. Contact your system operator if you need this permission.");
        setAllowed(true);
        await load();
      } catch (err) {
        if (!cancelled) setError(err instanceof Error ? err.message : "Unable to load course administration.");
      } finally { if (!cancelled) setLoading(false); }
    }
    start();
    return () => { cancelled = true; };
  }, [load]);

  async function act(key: string, action: () => Promise<void>) {
    if (busy) return;
    setBusy(key); setError(""); setNotice("");
    try { await action(); await load(query); }
    catch (err) { setError(err instanceof Error ? err.message : "Unable to complete your request."); }
    finally { setBusy(""); }
  }

  function showLink(data: { invitation: Invitation; signup_path: string }) {
    setNewLink({ email: data.invitation.email, url: new URL(data.signup_path, window.location.origin).toString() });
    setNotice("Invitation saved. Copy the link below and email it to the student.");
  }

  async function invite(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const values = new FormData(form);
    await act("invite", async () => {
      setNewLink(null);
      showLink(await request("/api/course/invitations", { method: "POST", body: JSON.stringify({
        email: values.get("email"), access_days: Number(values.get("access_days")),
      }) }));
      form.reset(); setDuration("7");
    });
  }

  async function updateStudent(id: string, body: object) {
    await act(id, async () => {
      await request(`/api/course/students/${id}`, { method: "PATCH", body: JSON.stringify(body) });
      setNotice("Student access updated.");
    });
  }

  async function deleteStudent(student: Student) {
    if (!window.confirm(`Delete the student registration for ${student.email}? Their login will stop working. Their old training workspace will be preserved. You can then create a fresh signup link for the same email.`)) return;
    await act(student.id, async () => {
      await request(`/api/course/students/${student.id}`, { method: "DELETE" });
      if (newLink?.email === student.email) setNewLink(null);
      setNotice(`Student registration deleted. You can create a new signup link for ${student.email}.`);
    });
  }

  return <main className="flex-1 bg-slate-100">
    <div className="mx-auto max-w-7xl px-4 py-8 sm:px-6">
      <Link href="/dashboard" className="ui-text-link text-sm">Back to dashboard</Link>
      <h1 className="mt-4 text-2xl font-semibold text-slate-900">Course Administration</h1>
      <p className="mt-2 text-sm text-slate-600">Save a student&apos;s email, choose their access period, then send their personal signup link yourself.</p>
      {loading && <p role="status" className="mt-6"><PendingLabel>Loading course administration...</PendingLabel></p>}
      {error && <p role="alert" className="mt-5 rounded-lg bg-red-50 p-4 text-sm text-red-700">{error}</p>}
      {notice && <p role="status" className="mt-5 rounded-lg bg-emerald-50 p-4 text-sm text-emerald-800">{notice}</p>}
      {allowed && <>
        <section className="ui-card mt-6 p-5 sm:p-6" aria-labelledby="invite-heading">
          <h2 id="invite-heading" className="text-lg font-semibold">Invite a student</h2>
          <p className="mt-1 text-sm text-slate-600">Course access starts when they create their account. Signup links are valid for 7 days and work only with the saved email.</p>
          <form onSubmit={invite} className="mt-5 flex flex-wrap items-end gap-4">
            <div className="min-w-56 flex-1"><label htmlFor="student-email" className="mb-2 block text-sm font-medium">Student email</label><input id="student-email" name="email" type="email" autoComplete="off" required maxLength={254} className="ui-input" placeholder="adam@gmail.com" /></div>
            <div><label htmlFor="student-duration" className="mb-2 block text-sm font-medium">Course access</label><select id="student-duration" name={duration === "custom" ? undefined : "access_days"} value={duration} onChange={e => setDuration(e.target.value)} className="ui-input"><option value="7">1 week (7 days)</option><option value="30">30 days</option><option value="custom">Custom duration</option></select></div>
            {duration === "custom" && <div><label htmlFor="student-custom-days" className="mb-2 block text-sm font-medium">Days</label><input id="student-custom-days" name="access_days" type="number" min={1} max={3650} required className="ui-input w-28" /></div>}
            <button className="ui-button ui-button-primary" disabled={!!busy}>{busy === "invite" ? <PendingLabel>Creating...</PendingLabel> : "Create signup link"}</button>
          </form>
          <p className="mt-3 text-xs text-slate-500">Creating another invitation for the same email replaces any previous pending link.</p>
        </section>
        {newLink && <section className="ui-card mt-5 border-indigo-200 p-5" aria-labelledby="copy-heading">
          <h2 id="copy-heading" className="font-semibold">Signup link for {newLink.email}</h2>
          <p className="mt-1 text-sm text-slate-600">Copy this link into your email. It is shown here until you leave this page; you can generate a new link later.</p>
          <div className="mt-3 flex flex-wrap gap-3"><input aria-label="Student signup link" readOnly value={newLink.url} onFocus={e => e.target.select()} className="ui-input min-w-0 flex-1" /><button type="button" className="ui-button ui-button-secondary" onClick={async () => { try { await navigator.clipboard.writeText(newLink.url); setNotice("Signup link copied."); } catch { setNotice("Select the link and copy it manually."); } }}>Copy link</button></div>
        </section>}
        <form className="mt-8 flex flex-wrap items-end gap-3" onSubmit={event => { event.preventDefault(); void act("search", async () => {}); }}>
          <div className="w-full sm:w-80"><label htmlFor="course-search" className="mb-2 block text-sm font-medium">Find a student or invitation by email</label><input id="course-search" type="search" value={query} onChange={e => setQuery(e.target.value)} className="ui-input" /></div><button className="ui-button ui-button-secondary" disabled={!!busy}>Search / refresh</button>
        </form>
        <section className="mt-6" aria-labelledby="invitations-heading">
          <h2 id="invitations-heading" className="text-lg font-semibold">Invitations</h2>
          <p className="mt-1 text-xs text-slate-500">Showing the latest 500 matching invitations. Generating a new link invalidates the previous one.</p>
          <div className="ui-card mt-3 max-h-[36rem] overflow-auto"><table className="w-full text-left text-sm"><thead className="sticky top-0 border-b bg-slate-50"><tr><th className="p-4">Email</th><th className="p-4">Access</th><th className="p-4">Link expires</th><th className="p-4">Status</th><th className="p-4">Actions</th></tr></thead><tbody>
            {invitations.map(item => <tr key={item.id} className="border-b last:border-0"><td className="p-4">{item.email}</td><td className="p-4">{item.access_days} days</td><td className="p-4 whitespace-nowrap">{dateTime(item.expires_at)}</td><td className="p-4 capitalize">{item.status}</td><td className="p-4"><div className="flex gap-2">
              {(item.status === "pending" || item.status === "expired") && <><button type="button" className="ui-button ui-button-secondary whitespace-nowrap" disabled={!!busy} onClick={() => void act(item.id, async () => { setNewLink(null); showLink(await request(`/api/course/invitations/${item.id}/regenerate`, { method: "POST" })); })}>Generate new link</button><button type="button" className="ui-button ui-button-secondary" disabled={!!busy} onClick={() => void act(item.id, async () => { await request(`/api/course/invitations/${item.id}/revoke`, { method: "POST" }); if (newLink?.email === item.email) setNewLink(null); setNotice("Invitation revoked."); })}>Revoke</button></>}
            </div></td></tr>)}
            {!invitations.length && <tr><td colSpan={5} className="p-6 text-center text-slate-500">No invitations found.</td></tr>}
          </tbody></table></div>
        </section>
        <section className="mt-8" aria-labelledby="students-heading">
          <h2 id="students-heading" className="text-lg font-semibold">Students</h2>
          <p className="mt-1 text-sm text-slate-600">Access stops automatically at expiry, including for logged-in students. Dates use your browser&apos;s timezone. Existing accounts without an expiry remain active until you set one.</p>
          <p className="mt-1 text-xs text-slate-500">Showing the latest 500 matching accounts. Search by email to find a specific student.</p>
          <div className="ui-card mt-3 max-h-[36rem] overflow-auto"><table className="w-full text-left text-sm"><thead className="sticky top-0 border-b bg-slate-50"><tr><th className="p-4">Student</th><th className="p-4">Status</th><th className="p-4">Access ends</th><th className="p-4">Manage access</th></tr></thead><tbody>
            {students.map(student => <tr key={student.id} className="border-b last:border-0"><td className="p-4"><p className="font-medium">{student.first_name} {student.last_name}</p><p className="mt-1 text-slate-600">{student.email}</p></td><td className="p-4 capitalize">{student.status}</td><td className="p-4 whitespace-nowrap">{dateTime(student.access_expires_at)}</td><td className="p-4 min-w-80">
              <form className="flex flex-wrap items-center gap-2" onSubmit={event => { event.preventDefault(); const value = new FormData(event.currentTarget).get("expiry") as string; void updateStudent(student.id, { access_expires_at: new Date(value).toISOString() }); }}><input key={student.access_expires_at} aria-label={`Expiry for ${student.email}`} name="expiry" type="datetime-local" defaultValue={localDateTime(student.access_expires_at)} required className="ui-input w-auto" /><button className="ui-button ui-button-secondary" disabled={!!busy}>Save expiry</button></form>
              <div className="mt-2 flex flex-wrap gap-2"><button type="button" className="ui-button ui-button-secondary" disabled={!!busy} onClick={() => void updateStudent(student.id, { access_days: 7, disabled: false })}>7 days from now</button><button type="button" className="ui-button ui-button-secondary" disabled={!!busy} onClick={() => void updateStudent(student.id, { access_days: 30, disabled: false })}>30 days from now</button><button type="button" className="ui-button ui-button-secondary" disabled={!!busy} onClick={() => void updateStudent(student.id, { disabled: !student.disabled })}>{student.disabled ? "Enable" : "Disable"}</button></div>
              <button type="button" className="ui-button ui-button-secondary mt-2 text-red-700" disabled={!!busy} onClick={() => void deleteStudent(student)}>Delete student</button>
            </td></tr>)}
            {!students.length && <tr><td colSpan={4} className="p-6 text-center text-slate-500">No student accounts found.</td></tr>}
          </tbody></table></div>
        </section>
      </>}
    </div>
  </main>;
}
