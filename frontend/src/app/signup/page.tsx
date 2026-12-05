"use client";

import { PendingLabel } from "@/components/loading";

import Link from "next/link";
import { FormEvent, useState } from "react";
import { useRouter } from "next/navigation";
import { setToken } from "@/lib/auth";

export default function SignupPage() {
  const router = useRouter();
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    setLoading(true);

    const form = new FormData(event.currentTarget);

    const payload = {
      first_name: form.get("first_name"),
      last_name: form.get("last_name"),
      username: form.get("username"),
      email: form.get("email"),
      password: form.get("password"),
    };

    try {
      const response = await fetch("/api/auth/signup", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });

      const data = await response.json();

      if (!response.ok) {
        setError(data.error || "Unable to create account");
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
        <h1 className="text-2xl font-semibold text-slate-900">
          Create account
        </h1>

        <form onSubmit={handleSubmit} className="mt-6 space-y-4">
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

          {error && <p className="text-sm text-red-600">{error}</p>}

          <button
            type="submit"
            disabled={loading}
            className="ui-button ui-button-primary w-full"
            aria-busy={loading}
          >
            {loading ? <PendingLabel>Creating account...</PendingLabel> : "Sign up"}
          </button>
        </form>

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
