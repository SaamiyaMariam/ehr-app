"use client";

import { PendingLabel } from "@/components/loading";

import Link from "next/link";
import { FormEvent, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { setToken } from "@/lib/auth";
import { useAuthRequest, waitForServer } from "@/lib/use-auth-request";

export default function SignupPage() {
  const router = useRouter();
  const { submit, error, loading, message } = useAuthRequest();
  const [invitation, setInvitation] = useState<{ email: string; access_days: number } | null>(null);
  const [invitationToken, setInvitationToken] = useState("");
  const [checking, setChecking] = useState(true);
  const [invitationError, setInvitationError] = useState("");

  useEffect(() => {
    let controller: AbortController | null = null;
    // URL fragments are not sent to the web server or included in referrers.
    async function checkInvitation() {
      controller?.abort();
      const request = new AbortController();
      controller = request;
      const token = new URLSearchParams(window.location.hash.slice(1)).get("invite") || "";
      setInvitation(null);
      setInvitationError("");
      setChecking(true);
      if (!token) {
        setInvitationError("Signup is by invitation only. Use the personal link provided by your course administrator.");
        setChecking(false);
        return;
      }
      try {
        await waitForServer(AbortSignal.any([request.signal, AbortSignal.timeout(120_000)]));
        const response = await fetch("/api/auth/invitations/resolve", {
          method: "POST", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ token }), cache: "no-store",
          signal: AbortSignal.any([request.signal, AbortSignal.timeout(90_000)]),
        });
        const data = await response.json();
        if (!response.ok) throw new Error(data.error || "Unable to check your invitation.");
        setInvitationToken(token);
        setInvitation({ email: data.email, access_days: data.access_days });
      } catch (err) {
        if (!request.signal.aborted) setInvitationError(err instanceof Error ? err.message : "Unable to check your invitation. Refresh to try again.");
      } finally {
        if (!request.signal.aborted) setChecking(false);
      }
    }
    checkInvitation();
    window.addEventListener("hashchange", checkInvitation);
    return () => {
      controller?.abort();
      window.removeEventListener("hashchange", checkInvitation);
    };
  }, []);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!invitation) return;
    const form = new FormData(event.currentTarget);

    const payload = {
      first_name: form.get("first_name"),
      last_name: form.get("last_name"),
      username: form.get("username"),
      email: form.get("email"),
      password: form.get("password"),
      invitation_token: invitationToken,
    };

    const data = await submit("/api/auth/signup", payload);
    if (data) {
      setToken(data.token);
      router.push("/dashboard");
    }
  }

  return (
    <main className="flex min-h-screen items-center justify-center bg-slate-100 px-4 text-slate-900">
      <div className="ui-card w-full max-w-md p-8">
        <h1 className="text-2xl font-semibold text-slate-900">
          Create account
        </h1>

        {checking && <p role="status" className="mt-6 text-sm text-slate-600"><PendingLabel>Checking your invitation...</PendingLabel></p>}
        {invitationError && <p role="alert" className="mt-6 rounded-lg bg-amber-50 p-4 text-sm text-amber-900">{invitationError}</p>}
        {invitation && <p className="mt-3 text-sm text-slate-600">Your course access lasts {invitation.access_days} days from account creation.</p>}

        {invitation && <form onSubmit={handleSubmit} className="mt-6 space-y-4">
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label htmlFor="signup-first" className="mb-2 block text-sm font-medium text-slate-700">First name</label>
              <input
                id="signup-first"
                name="first_name"
                autoComplete="given-name"
                placeholder="First name"
                required
                className="ui-input min-w-0"
              />
            </div>
            <div>
              <label htmlFor="signup-last" className="mb-2 block text-sm font-medium text-slate-700">Last name</label>
              <input
                id="signup-last"
                name="last_name"
                autoComplete="family-name"
                placeholder="Last name"
                required
                className="ui-input min-w-0"
              />
            </div>
          </div>
          <div>
            <label htmlFor="signup-username" className="mb-2 block text-sm font-medium text-slate-700">Username</label>
            <input
              id="signup-username"
              name="username"
              autoComplete="username"
              placeholder="Username"
              required
              className="ui-input"
            />
          </div>
          <div>
            <label htmlFor="signup-email" className="mb-2 block text-sm font-medium text-slate-700">Email</label>
            <input
              id="signup-email"
              name="email"
              value={invitation.email}
              readOnly
              autoComplete="email"
              type="email"
              placeholder="Email"
              required
              className="ui-input"
            />
          </div>
          <div>
            <label htmlFor="signup-password" className="mb-2 block text-sm font-medium text-slate-700">Password</label>
            <input
              id="signup-password"
              name="password"
              autoComplete="new-password"
              type="password"
              placeholder="Password"
              minLength={8}
              required
              className="ui-input"
            />
          </div>

          {error && <p role="alert" className="text-sm text-red-600">{error}</p>}
          {message && <p role="status" className="text-sm text-slate-600">{message}</p>}

          <button
            type="submit"
            disabled={loading}
            className="ui-button ui-button-primary w-full"
            aria-busy={loading}
          >
            {loading ? <PendingLabel>Creating account...</PendingLabel> : "Sign up"}
          </button>
        </form>}

        <p className="mt-6 text-center text-sm text-slate-600">
          Already have an account?{" "}
          <Link href="/login" className="ui-text-link">
            Login
          </Link>
        </p>
      </div>
    </main>
  );
}
