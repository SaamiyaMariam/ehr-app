"use client";

import { PendingLabel } from "@/components/loading";

import Link from "next/link";
import { FormEvent, useState } from "react";
import { useRouter } from "next/navigation";
import { setToken } from "@/lib/auth";

export default function LoginPage() {
  const router = useRouter();
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    setLoading(true);

    const form = new FormData(event.currentTarget);

    try {
      const response = await fetch("/api/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          email: form.get("email"),
          password: form.get("password"),
        }),
      });

      const data = await response.json();

      if (!response.ok) {
        setError(data.error || "Unable to login");
        return;
      }

      setToken(data.token);
      router.push("/dashboard");
    } catch {
      setError("Unable to connect to the server");
    } finally {
      setLoading(false);
    }
  }

  return (
    <main className="flex min-h-screen items-center justify-center bg-slate-100 px-4 text-slate-900">
      <div className="ui-card w-full max-w-md p-8">
        <h1 className="text-2xl font-semibold text-slate-900">Login</h1>

        <p className="mt-2 text-sm text-slate-600">
          Sign in to the EHR application.
        </p>

        <form onSubmit={handleSubmit} className="mt-6 space-y-4">
          <div>
            <label htmlFor="login-email" className="mb-2 block text-sm font-medium text-slate-700">Email</label>
            <input
              id="login-email"
              name="email"
              autoComplete="email"
              type="email"
              placeholder="Email"
              required
              className="ui-input"
            />
          </div>
          <div>
            <label htmlFor="login-password" className="mb-2 block text-sm font-medium text-slate-700">Password</label>
            <input
              id="login-password"
              name="password"
              autoComplete="current-password"
              type="password"
              placeholder="Password"
              required
              className="ui-input"
            />
          </div>

          {error && <p className="text-sm text-red-600">{error}</p>}

          <button
            type="submit"
            disabled={loading}
            className="ui-button ui-button-primary w-full"
            aria-busy={loading}
          >
            {loading ? <PendingLabel>Signing in...</PendingLabel> : "Login"}
          </button>
        </form>

        <p className="mt-6 text-center text-sm text-slate-600">
          Don&apos;t have an account?{" "}
          <Link href="/signup" className="ui-text-link">
            Sign up
          </Link>
        </p>
      </div>
    </main>
  );
}
