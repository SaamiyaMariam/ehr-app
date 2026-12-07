// Shared helpers for the real-browser checks. Data is seeded through the HTTP
// API (clearly named "E2E ..." records); money screens are then driven
// through the UI in an installed Chrome (no browser download needed).

import { chromium } from "playwright-core";
import { mkdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

export const BASE = process.env.E2E_BASE ?? "http://localhost:3000";
export const API = process.env.E2E_API ?? "http://localhost:8080";

const here = path.dirname(fileURLToPath(import.meta.url));
export const ARTIFACTS = path.join(here, "artifacts");
mkdirSync(ARTIFACTS, { recursive: true });

export const PASSWORD = "E2e-Password-123!";

let counter = 0;
export function uid(prefix = "") {
  counter += 1;
  return `${prefix}${Date.now().toString(36)}${counter}`;
}

export async function api(method, route, token, body) {
  const response = await fetch(API + route, {
    method,
    headers: {
      ...(body ? { "Content-Type": "application/json" } : {}),
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });

  const text = await response.text();
  let json = {};
  try {
    json = text ? JSON.parse(text) : {};
  } catch {
    json = { raw: text };
  }

  return { status: response.status, json };
}

export async function must(promise, ...okStatuses) {
  const result = await promise;
  const ok = okStatuses.length ? okStatuses : [200, 201];
  if (!ok.includes(result.status)) {
    throw new Error(`API call failed (${result.status}): ${JSON.stringify(result.json)}`);
  }
  return result.json;
}

// ---------------------------------------------------------------------
// Users
// ---------------------------------------------------------------------

let courseAdminPromise;
export function getCourseAdmin() {
  courseAdminPromise ??= (async () => {
    if (process.env.E2E_COURSE_ADMIN_TOKEN) return process.env.E2E_COURSE_ADMIN_TOKEN;
    if (!process.env.E2E_COURSE_ADMIN_EMAIL || !process.env.E2E_COURSE_ADMIN_PASSWORD) {
      throw new Error("Invitation-only signup requires E2E_COURSE_ADMIN_TOKEN or E2E_COURSE_ADMIN_EMAIL and E2E_COURSE_ADMIN_PASSWORD for an operator-provisioned test course administrator.");
    }
    const login = await must(api("POST", "/api/auth/login", null, {
      email: process.env.E2E_COURSE_ADMIN_EMAIL, password: process.env.E2E_COURSE_ADMIN_PASSWORD,
    }));
    return login.token;
  })();
  return courseAdminPromise;
}

export async function inviteEmail(email, accessDays = 30) {
  return must(api("POST", "/api/course/invitations", await getCourseAdmin(), { email, access_days: accessDays }));
}

export async function signup(label) {
  const name = uid(label.toLowerCase().replace(/[^a-z0-9]/g, ""));
  const email = `${name}@example.test`;
  const invitation = await inviteEmail(email);

  const json = await must(
    api("POST", "/api/auth/signup", null, {
      first_name: "E2E",
      last_name: label,
      username: name,
      email,
      password: PASSWORD,
      invitation_token: new URLSearchParams(invitation.signup_path.split("#")[1]).get("invite"),
    }),
  );

  return { token: json.token, id: json.user.id, email, name: `E2E ${label}` };
}

// Each invited signup owns a private, full-access practice. Course permission
// is provisioned separately and cannot be assigned through practice roles.
let adminPromise;

export function getAdmin() {
  adminPromise ??= (async () => {
    const token = await getCourseAdmin();
    const me = await must(api("GET", "/api/auth/me", token));
    return { token, id: me.id, email: me.email, name: `${me.first_name} ${me.last_name}`,
      courseAdmin: true, password: process.env.E2E_COURSE_ADMIN_PASSWORD };
  })();

  return adminPromise;
}

export async function grantRoles(adminToken, userId, roles) {
  await must(api("PUT", `/api/users/${userId}/roles`, adminToken, { roles }));
}

// Legacy callers still supply a role list. New owners have all roles, and
// each helper-created account is intentionally a separate practice.
export async function userWithRoles(_adminToken, label, _roles) {
  const user = await signup(label);
  await must(api("PUT", "/api/billing/practice-profile", user.token, {
    practice_name: "E2E Test Practice", npi: "1234567893", tax_id: "123456789", tax_id_type: "ein",
    address_1: "100 Practice Way", city: "Springfield", state: "IL", zip: "62701", phone: "5550100",
  }));
  return user;
}

// ---------------------------------------------------------------------
// Billing fixture (claim-valid)
// ---------------------------------------------------------------------

export function today(offsetDays = 0) {
  const d = new Date();
  d.setDate(d.getDate() + offsetDays);
  return d.toLocaleDateString("en-CA");
}

export async function createPayer(biller, label, extra = {}) {
  return must(
    api("POST", "/api/payers", biller.token, {
      payer_name: label,
      payer_id: uid("P").slice(0, 12).toUpperCase(),
      in_network: true,
      billing_method: "external",
      insurance_type: "group_health_plan",
      address_1: "1 Payer Plaza",
      city: "Springfield",
      state: "IL",
      zip: "62701",
      ...extra,
    }),
  );
}

export async function createServiceCode(biller, rate = "100.00") {
  return must(
    api("POST", "/api/service-codes", biller.token, {
      code: uid("E2E-").toUpperCase(),
      description: "E2E service",
      standard_rate: rate,
    }),
  );
}

export async function createClinician(adminToken, label = "Clinician") {
  const name = uid("clinician");
  const user = await must(api("POST", "/api/users", adminToken, {
    first_name: "E2E", last_name: label, username: name, email: `${name}@example.test`, password: PASSWORD,
  }));
  await grantRoles(adminToken, user.id, ["clinician"]);
  // Claims need a valid rendering NPI on the clinician's billing profile.
  await must(
    api("PUT", `/api/users/${user.id}/billing-profile`, adminToken, { npi: "1234567893", taxonomy_code: "103T00000X" }),
  );
  return user;
}

export async function createPatient(creator, label, clinicianId) {
  return must(
    api("POST", "/api/patients", creator.token, {
      first_name: "E2E",
      last_name: label,
      date_of_birth: "1985-04-12",
      address_1: "5 Patient Way",
      city: "Springfield",
      state: "IL",
      zip: "62701",
      administrative_sex: "female",
      assigned_clinician_id: clinicianId,
    }),
  );
}

export async function createPolicy(biller, patientId, payerId, priority = "primary", extra = {}) {
  return must(
    api("POST", `/api/patients/${patientId}/insurance-policies`, biller.token, {
      payer_id: payerId,
      priority,
      member_id: uid("MEM").toUpperCase(),
      policy_group: "GRP1",
      relationship_to_policy_holder: "self",
      signature_on_file: true,
      coverage_start: "2020-01-01",
      ...extra,
    }),
  );
}

export async function createDiagnosis(biller, patientId) {
  return must(
    api("POST", `/api/patients/${patientId}/diagnoses`, biller.token, {
      icd10_code: "F41.1",
      description: "Generalized anxiety disorder",
      is_primary: true,
    }),
  );
}

export async function createCharge(biller, patientId, { clinicianId, serviceCodeId, policyId, diagnosisId, units = 1, patientShare, dos = today(-10) }) {
  return must(
    api("POST", `/api/patients/${patientId}/charges`, biller.token, {
      clinician_id: clinicianId,
      service_code_id: serviceCodeId,
      date_of_service: dos,
      units,
      place_of_service: "11",
      insurance_policy_id: policyId,
      diagnosis_ids: [diagnosisId],
      ...(patientShare !== undefined ? { patient_responsibility: patientShare } : {}),
    }),
  );
}

// Creates a claim for the charges and marks it submitted outside the app.
export async function submittedClaim(biller, chargeIds) {
  const claim = await must(api("POST", "/api/claims", biller.token, { charge_ids: chargeIds }));

  if (claim.validation?.errors?.length) {
    throw new Error(`claim ${claim.claim_number} is not valid: ${claim.validation.errors.join("; ")}`);
  }

  const submitted = await must(
    api("POST", `/api/claims/${claim.id}/mark-external`, biller.token, { reference: uid("EXT") }),
  );

  return submitted;
}

// ---------------------------------------------------------------------
// Browser
// ---------------------------------------------------------------------

export async function launch() {
  const browser = await chromium.launch({ channel: process.env.E2E_BROWSER ?? "chrome", headless: process.env.E2E_HEADED ? false : true });
  const context = await browser.newContext({ viewport: { width: 1360, height: 900 } });
  const page = await context.newPage();

  const problems = [];
  page.on("pageerror", (error) => problems.push(`pageerror: ${error.message}`));
  page.on("console", (message) => {
    if (message.type() === "error" && !/favicon|Failed to load resource/.test(message.text())) {
      problems.push(`console: ${message.text()}`);
    }
  });

  return { browser, context, page, problems };
}

export async function login(page, user) {
  await page.goto(`${BASE}/login`);
  if (user.courseAdmin && !user.password) {
    await page.evaluate(token => localStorage.setItem("ehr_auth_token", token), user.token);
    await page.goto(`${BASE}/dashboard`);
    return;
  }
  await page.fill('input[name="email"]', user.email);
  await page.fill('input[name="password"]', user.password || PASSWORD);
  await page.click('button[type="submit"]');
  await page.waitForURL(/\/dashboard/, { timeout: 15000 });
}

export async function logout(page) {
  // localStorage is only reachable once the page is on the app's origin.
  await page.goto(`${BASE}/login`);
  await page.evaluate(() => localStorage.clear());
  await page.goto(`${BASE}/login`);
}

// Creation screens return to their list. Wait for the write and list navigation
// before opening the saved record for checks that need its detail screen.
export async function postInsurancePayment(page) {
  const [response] = await Promise.all([
    page.waitForResponse((r) => r.url().endsWith("/api/insurance-payments") && r.request().method() === "POST"),
    page.getByRole("button", { name: "Post Insurance Payment" }).click(),
  ]);
  assert(response.ok(), `insurance posting failed: ${await response.text()}`);
  const data = await response.json();
  await page.waitForURL(/\/billing\/insurance-payments$/);
  await page.goto(`${BASE}/billing/insurance-payments/${data.payment.id}`);
  await expectText(page, "Insurance payment of");
  return data.payment;
}

export async function postPatientPayment(page, patientId) {
  const [response] = await Promise.all([
    page.waitForResponse((r) => r.url().endsWith(`/api/patients/${patientId}/payments`) && r.request().method() === "POST"),
    page.getByRole("button", { name: "Post Payment" }).click(),
  ]);
  assert(response.ok(), `patient posting failed: ${await response.text()}`);
  const data = await response.json();
  await page.waitForURL(/\/billing\/payments$/);
  await page.goto(`${BASE}/patients/${patientId}/billing/payments/${data.payment.id}`);
  return data.payment;
}

export async function markExternal(page) {
  await page.getByRole("button", { name: "Mark Submitted Externally" }).click();
  const [response] = await Promise.all([
    page.waitForResponse((r) => r.url().endsWith("/mark-external") && r.request().method() === "POST"),
    page.getByRole("dialog").getByRole("button", { name: "Mark Submitted" }).click(),
  ]);
  assert(response.ok(), `external submission failed: ${await response.text()}`);
  await expectText(page, "Claim recorded as submitted externally.");
}

export async function shot(page, name) {
  await page.screenshot({ path: path.join(ARTIFACTS, `${name}.png`), fullPage: true });
}

// Tiny test recorder.
export function recorder(title) {
  const results = [];

  return {
    results,
    async step(name, fn) {
      try {
        await fn();
        results.push({ name, ok: true });
        console.log(`  ✓ ${name}`);
      } catch (error) {
        results.push({ name, ok: false, error: String(error?.message ?? error) });
        console.log(`  ✗ ${name}\n      ${String(error?.message ?? error).split("\n")[0]}`);
      }
    },
    finish(problems = []) {
      const failed = results.filter((r) => !r.ok);
      console.log(`\n${title}: ${results.length - failed.length}/${results.length} steps passed`);
      if (problems.length) {
        console.log(`browser problems:\n  ${problems.join("\n  ")}`);
      }
      process.exitCode = failed.length || problems.length ? 1 : 0;
    },
  };
}

export function assert(condition, message) {
  if (!condition) throw new Error(message);
}

export async function expectText(page, text, options = {}) {
  await page.getByText(text, { exact: false }).first().waitFor({ timeout: options.timeout ?? 10000 });
}

// ---------------------------------------------------------------------
// Patient balance cards (Module 10)
// ---------------------------------------------------------------------

async function cardsLoaded(page) {
  await page.waitForFunction(() => {
    // Wait for actual amounts so these checks work with any loading design.
    return ["card-patient-balance", "card-insurance-balance", "card-total-outstanding", "card-patient-credit"].every((id) => {
      const card = document.querySelector(`[data-testid="${id}"]`);
      const value = card?.children[1]?.textContent?.trim() ?? "";
      return /^-?\$[\d,]+\.\d{2}$/.test(value);
    });
  });
}

export async function readCards(page) {
  const read = async (id) => (await page.getByTestId(id).locator("div").nth(1).innerText()).trim();

  return {
    patient: await read("card-patient-balance"),
    insurance: await read("card-insurance-balance"),
    total: await read("card-total-outstanding"),
    credit: await read("card-patient-credit"),
  };
}

// Opens the patient billing page, reads the cards, reloads and checks the
// values are identical, then compares with what was expected.
export async function assertCards(page, patientId, expected, label) {
  await page.goto(`${BASE}/patients/${patientId}/billing`);
  await cardsLoaded(page);
  const first = await readCards(page);

  await page.reload();
  await cardsLoaded(page);
  const second = await readCards(page);

  assert(JSON.stringify(first) === JSON.stringify(second), `${label}: cards changed after refresh ${JSON.stringify(first)} vs ${JSON.stringify(second)}`);

  for (const [key, value] of Object.entries(expected)) {
    assert(first[key] === value, `${label}: ${key} card is ${first[key]}, expected ${value}`);
  }

  return first;
}

// Polls `fn` until it returns a truthy value (UI writes land asynchronously).
export async function eventually(fn, { timeout = 15000, interval = 300 } = {}) {
  const deadline = Date.now() + timeout;
  let last;
  for (;;) {
    try {
      last = await fn();
      if (last) return last;
    } catch (error) {
      last = error;
    }
    if (Date.now() > deadline) throw new Error(`condition not met in ${timeout}ms${last instanceof Error ? `: ${last.message}` : ""}`);
    await new Promise((resolve) => setTimeout(resolve, interval));
  }
}
