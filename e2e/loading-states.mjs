// Delayed requests verify that loading feedback appears and clears correctly.
// Every write uses fictional records in a newly registered private workspace.
import {
  BASE, PASSWORD, api, assert, createServiceCode, getAdmin, launch, must, recorder, signup, today,
} from "./lib.mjs";

const r = recorder("Loading states");
const user = await signup("Loading QA");
const { browser, page, problems } = await launch();
const releases = [];
let patient;
let service;

async function pause(path, method = "GET") {
  let resume;
  const ready = new Promise((resolve) => { resume = resolve; });
  releases.push(resume);
  const match = (url) => url.pathname === path;
  const handler = async (route) => {
    if (route.request().method() === method) await ready;
    await route.continue();
  };
  await page.route(match, handler);
  return { resume, remove: () => page.unroute(match, handler) };
}

try {
  await r.step("Sign-in keeps an accessible button name and shows a pending spinner", async () => {
    const auth = await pause("/api/auth/login", "POST");
    const me = await pause("/api/auth/me");
    await page.goto(`${BASE}/login`);
    await page.getByLabel("Email", { exact: true }).fill(user.email);
    await page.getByLabel("Password", { exact: true }).fill(PASSWORD);
    await page.getByRole("button", { name: "Login", exact: true }).click();
    const button = page.getByRole("button", { name: "Signing in...", exact: true });
    await button.waitFor();
    assert(await button.isDisabled(), "sign-in must stay disabled while pending");
    assert(await button.locator('[aria-hidden="true"]').isVisible(), "pending spinner is visible");
    auth.resume();
    await page.waitForURL(/\/dashboard$/);
    await page.getByRole("status").filter({ hasText: "Loading your workspace" }).waitFor();
    await page.screenshot({ path: "artifacts/loading-dashboard.png", fullPage: true });
    me.resume();
    await page.getByRole("heading", { name: "Dashboard", exact: true }).waitFor();
    await auth.remove();
    await me.remove();
  });

  await r.step("Patient skeleton clears to the empty state after the response", async () => {
    const pending = await pause("/api/patients");
    await page.goto(`${BASE}/patients`);
    const status = page.getByRole("status").filter({ hasText: "Loading patients" });
    await status.waitFor();
    await page.screenshot({ path: "artifacts/loading-patients.png", fullPage: true });
    pending.resume();
    await page.getByText("No patients yet.", { exact: true }).waitFor();
    assert(await status.count() === 0, "the loading status must clear");
    await pending.remove();
  });

  await r.step("Saving shows a disabled spinner button and then the saved patient", async () => {
    await page.getByRole("link", { name: "Add Patient", exact: true }).click();
    const field = (label) => page.locator(`xpath=//label[starts-with(normalize-space(.), "${label}")]/following-sibling::input[1]`).first();
    await field("First name").fill("E2E");
    await field("Last name").fill("Loading QA Patient");
    const pending = await pause("/api/patients", "POST");
    await page.getByRole("button", { name: "Create Patient", exact: true }).click();
    const button = page.getByRole("button", { name: "Saving...", exact: true });
    await button.waitFor();
    assert(await button.isDisabled(), "save must stay disabled while pending");
    assert(await button.locator('[aria-hidden="true"]').isVisible(), "save spinner is visible");
    pending.resume();
    await page.waitForURL(/\/patients$/);
    await page.getByRole("link", { name: /^Edit patient/ }).waitFor();
    await pending.remove();
    patient = (await must(api("GET", "/api/patients", user.token)))[0];
    service = await createServiceCode(user, "150.00");
    await must(api("POST", `/api/patients/${patient.id}/charges`, user.token, {
      clinician_id: user.id, service_code_id: service.id, date_of_service: today(),
      units: 1, place_of_service: "11", billing_method: "direct",
    }));
  });

  await r.step("Initial and filtered billing searches show loaders, then matching results", async () => {
    const initial = await pause("/api/billing/transactions");
    await page.goto(`${BASE}/billing`);
    await page.getByRole("status").filter({ hasText: "Loading transactions" }).waitFor();
    initial.resume();
    await page.locator("table tbody tr").filter({ hasText: service.code }).waitFor();
    await initial.remove();
    await page.selectOption("#f-clinician_id", user.id);
    const pending = await pause("/api/billing/transactions");
    await page.getByRole("button", { name: "Search", exact: true }).click();
    const button = page.getByRole("button", { name: "Searching...", exact: true });
    await button.waitFor();
    assert(await button.isDisabled(), "search must stay disabled while pending");
    await page.getByRole("status").filter({ hasText: "Loading transactions" }).waitFor();
    await page.screenshot({ path: "artifacts/loading-search.png", fullPage: true });
    pending.resume();
    await page.locator("table tbody tr").filter({ hasText: service.code }).waitFor();
    await pending.remove();
  });

  await r.step("A failed search stops loading and supports retrying the same filters", async () => {
    const match = (url) => url.pathname === "/api/billing/transactions";
    await page.route(match, (route) => route.fulfill({
      status: 500, contentType: "application/json",
      body: JSON.stringify({ error: "E2E temporary search failure" }),
    }));
    await page.fill("#f-patient", "E2E unmatched name");
    await page.getByRole("button", { name: "Search", exact: true }).click();
    await page.getByRole("alert").filter({ hasText: "E2E temporary search failure" }).waitFor();
    assert(await page.getByRole("button", { name: "Search", exact: true }).isEnabled(), "search must recover after failure");
    assert(await page.getByRole("status").filter({ hasText: "Loading transactions" }).count() === 0, "failed search must clear its loader");
    await page.unroute(match);
    await page.getByRole("button", { name: "Search", exact: true }).click();
    await page.getByText("No billing transactions match these filters.", { exact: true }).waitFor();
    assert(await page.getByRole("alert").filter({ hasText: "E2E temporary search failure" }).count() === 0, "retry must clear the previous error");
  });

  await r.step("Mobile loaders fit the viewport and honor reduced motion", async () => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.setViewportSize({ width: 390, height: 844 });
    const pending = await pause("/api/patients");
    await page.goto(`${BASE}/patients`);
    await page.getByRole("status").filter({ hasText: "Loading patients" }).waitFor();
    for (const selector of [".ui-skeleton", ".ui-spinner"]) {
      assert(await page.locator(selector).first().evaluate((el) => getComputedStyle(el).animationName) === "none", `${selector} must respect reduced motion`);
    }
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), "mobile loader must fit the viewport");
    await page.screenshot({ path: "artifacts/loading-mobile.png", fullPage: true });
    pending.resume();
    await page.getByRole("link", { name: /^Edit patient/ }).waitFor();
    await pending.remove();
    const admin = await getAdmin();
    await page.evaluate(token => localStorage.setItem("ehr_auth_token", token), admin.token);
    const detail = await pause(`/api/users/${admin.id}`);
    await page.goto(`${BASE}/users/${admin.id}`);
    await page.getByRole("status").filter({ hasText: "Loading user" }).waitFor();
    await page.screenshot({ path: "artifacts/loading-ring-mobile.png", fullPage: true });
    detail.resume();
    await page.getByRole("heading", { name: "Roles", exact: true }).waitFor();
    await detail.remove();
  });
} finally {
  releases.forEach((release) => release());
  await browser.close();
}
r.finish(problems);
