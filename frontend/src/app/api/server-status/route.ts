// A short, uncached probe avoids holding the hosting proxy open for a full
// cold start. Only this read-only request is retried by the sign-in screens.
export async function GET(request: Request) {
  const base = (process.env.API_BASE_URL || "http://localhost:8080").replace(/\/+$/, "");
  let ready = false;
  try {
    const response = await fetch(`${base}/health`, {
      cache: "no-store",
      signal: AbortSignal.any([request.signal, AbortSignal.timeout(8_000)]),
    });
    const data = await response.json();
    ready = response.ok && data.status === "ok" && data.database === "connected";
  } catch {
    // A sleeping backend can return a startup page, time out, or be unavailable.
  }
  return Response.json({ ready }, {
    status: ready ? 200 : 503,
    headers: { "Cache-Control": "no-store" },
  });
}
