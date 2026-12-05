// Browser-level cache checks; all API responses and writes are mocked.
import { BASE, assert, launch, recorder } from "./lib.mjs";
const r = recorder("Navigation cache");
const { browser, context, page, problems } = await launch();
const calls = new Map();
const records = [{ id: "00000000-0000-4000-8000-000000000001", first_name: "Cached", last_name: "Patient", preferred_name: "", date_of_birth: "", email: "", mobile_phone: "" }];
await context.addInitScript(() => { localStorage.setItem("ehr_auth_token", "session-a"); });
await page.route("**/api/**", async (route) => {
  const request = route.request();
  const path = new URL(request.url()).pathname;
  const key = `${request.method()} ${path}`;
  calls.set(key, (calls.get(key) || 0) + 1);
  const b = request.headers().authorization === "Bearer session-b";
  if (path === "/api/server-status") return route.fulfill({ json: { ready: true } });
  if (path === "/api/auth/login") return route.fulfill({ json: { token: "session-b" } });
  if (path === "/api/auth/me") {
    return route.fulfill({ json: { id: b ? "b" : "a", first_name: "Cache", last_name: "Test", username: "cache-test", email: "cache@example.test", workspace_name: "Cache workspace" } });
  }
  if (path.endsWith("/roles")) return route.fulfill({ json: [{ key: "practice_administrator" }] });
  if (path === "/api/clinicians") return route.fulfill({ json: [] });
  if (path === "/api/patients") {
    if (request.method() === "POST") {
      records.push({ ...records[0], id: "00000000-0000-4000-8000-000000000002", first_name: "Fresh", last_name: "Patient" });
      return route.fulfill({ status: 201, json: records[1] });
    }
    return route.fulfill({ json: b ? [] : records });
  }
  return route.fulfill({ status: 500, json: { error: "Unexpected test request" } });
});
try {
  await r.step("Header and dashboard share the session request; repeat navigation reuses the patient list", async () => {
    await page.goto(`${BASE}/dashboard`);
    await page.getByRole("heading", { name: "Dashboard", exact: true }).waitFor();
    assert(calls.get("GET /api/auth/me") === 1, "header/dashboard should use a single session request");
    await page.getByRole("link", { name: /^Patients/ }).click();
    await page.getByText("Cached Patient", { exact: true }).waitFor();
    await page.getByRole("link", { name: "EHR dashboard", exact: true }).click();
    await page.getByRole("link", { name: /^Patients/ }).click();
    await page.getByText("Cached Patient", { exact: true }).waitFor();
    assert(calls.get("GET /api/patients") === 1, "repeat navigation should not fetch the list again within TTL");
  });
  await r.step("Creating a patient invalidates cached lists before returning", async () => {
    await page.getByRole("link", { name: "Add Patient", exact: true }).click();
    const field = (label) => page.locator(`xpath=//label[starts-with(normalize-space(.), "${label}")]/following-sibling::input[1]`).first();
    await field("First name").fill("Fresh"); await field("Last name").fill("Patient");
    await page.getByRole("button", { name: "Create Patient", exact: true }).click();
    await page.getByText("Fresh Patient", { exact: true }).waitFor();
    assert(calls.get("GET /api/patients") === 2, "post-write navigation must get fresh records");
  });
  await r.step("Logging out and signing in as another account never shows previous records", async () => {
    await page.getByRole("button", { name: "Logout", exact: true }).click();
    await page.getByLabel("Email", { exact: true }).fill("other@example.test");
    await page.getByLabel("Password", { exact: true }).fill("Fictional-password-123");
    await page.getByRole("button", { name: "Login", exact: true }).click();
    await page.getByRole("link", { name: /^Patients/ }).click();
    await page.getByText("No patients yet.", { exact: true }).waitFor();
    assert(!await page.getByText("Cached Patient", { exact: true }).count(), "foreign workspace records appeared");
    const values = await page.evaluate(() => Object.keys(localStorage).map((key) => localStorage.getItem(key)).join(" "));
    assert(!values.includes("Cached Patient") && !values.includes("Fresh Patient"), "patient data must not persist in localStorage");
  });
} finally { await context.close(); await browser.close(); }
r.finish(problems);
