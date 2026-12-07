"use client";

import { useEffect, useRef, useState } from "react";

export async function waitForServer(signal: AbortSignal) {
  while (!signal.aborted) {
    try {
      const response = await fetch("/api/server-status", {
        cache: "no-store",
        signal: AbortSignal.any([signal, AbortSignal.timeout(12_000)]),
      });
      if (response.ok && (await response.json()).ready === true) return;
    } catch {
      // Retry the readiness probe, never the authentication POST.
    }
    signal.throwIfAborted();
    await new Promise<void>((resolve) => {
      const finish = () => {
        clearTimeout(timer);
        signal.removeEventListener("abort", finish);
        resolve();
      };
      const timer = setTimeout(finish, 1_500);
      signal.addEventListener("abort", finish, { once: true });
      if (signal.aborted) finish();
    });
  }
  signal.throwIfAborted();
}

export function useAuthRequest() {
  const [phase, setPhase] = useState<"idle" | "checking" | "submitting">("idle");
  const [slow, setSlow] = useState(false);
  const [error, setError] = useState("");
  const active = useRef<AbortController | null>(null);

  useEffect(() => () => {
    active.current?.abort();
    active.current = null;
  }, []);

  async function submit(path: "/api/auth/login" | "/api/auth/signup", payload: object) {
    if (active.current) return null;
    const controller = new AbortController();
    active.current = controller;
    setError("");
    setSlow(false);
    setPhase("checking");
    const timer = setTimeout(() => setSlow(true), 5_000);
    let sent = false;
    try {
      await waitForServer(AbortSignal.any([controller.signal, AbortSignal.timeout(120_000)]));
      controller.signal.throwIfAborted();
      setPhase("submitting");
      sent = true;
      const response = await fetch(path, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
        signal: AbortSignal.any([controller.signal, AbortSignal.timeout(90_000)]),
      });
      const data = await response.json();
      if (!response.ok) {
        setError(typeof data.error === "string" ? data.error : "Unable to complete your request. Please try again.");
        return null;
      }
      if (typeof data.token !== "string" || !data.token) throw new Error("Missing session");
      return data as { token: string };
    } catch {
      if (!controller.signal.aborted) {
        setError(!sent
          ? "The server is taking longer than expected. Please try again shortly."
          : path === "/api/auth/signup"
            ? "We couldn't confirm your signup. Try signing in before submitting again."
            : "Unable to connect to the server. Please try signing in again.");
      }
      return null;
    } finally {
      clearTimeout(timer);
      if (active.current === controller) {
        active.current = null;
        setPhase("idle");
        setSlow(false);
      }
    }
  }

  return {
    submit, error, loading: phase !== "idle",
    message: slow && phase !== "idle"
      ? phase === "checking"
        ? "The server is starting up. This may take about a minute. Please keep this page open."
        : "Waiting for a response. Please keep this page open."
      : "",
  };
}
