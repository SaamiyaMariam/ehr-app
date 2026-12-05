"use client";

import { PendingLabel } from "@/components/loading";

import Link from "next/link";
import { FormEvent } from "react";
import { useRouter } from "next/navigation";
import { setToken } from "@/lib/auth";
import { useAuthRequest } from "@/lib/use-auth-request";

export default function LoginPage() {
  const router = useRouter();
  const { submit, error, loading, message } = useAuthRequest();

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const data = await submit("/api/auth/login", {
      email: form.get("email"), password: form.get("password"),
    });
    if (data) {
      setToken(data.token);
      router.push("/dashboard");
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

          {error && <p role="alert" className="text-sm text-red-600">{error}</p>}
          {message && <p role="status" className="text-sm text-slate-600">{message}</p>}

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
