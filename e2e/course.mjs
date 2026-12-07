// Run against an isolated local database using an operator-provisioned test
// course administrator. No invitation emails are sent by this application.
import { BASE, PASSWORD, api, assert, getCourseAdmin, launch, must, recorder, uid } from "./lib.mjs";

const r = recorder("Course invitations");
const { browser, context, page, problems } = await launch();
const adminToken = await getCourseAdmin();
const email = `${uid("course-student")}@example.test`;
const studentContext = await browser.newContext();
const studentPage = await studentContext.newPage();
studentPage.on("pageerror", error => problems.push(`student pageerror: ${error.message}`));
let signupURL, student;

try {
  await r.step("Public signup shows invitation-only guidance", async () => {
    await studentPage.goto(`${BASE}/signup`);
    await studentPage.getByRole("alert").filter({ hasText: "Signup is by invitation only" }).waitFor();
    assert(await studentPage.locator('input[name="password"]').count() === 0, "uninvited signup form must not be available");
  });
  await r.step("Admin saves an email and creates a personal link", async () => {
    await page.goto(`${BASE}/login`);
    await page.evaluate(token => localStorage.setItem("ehr_auth_token", token), adminToken);
    await page.goto(`${BASE}/dashboard`);
    await page.getByRole("heading", { name: "Course Administration", exact: true }).waitFor();
    assert(await page.getByRole("link", { name: /^Users/ }).count() === 1, "course administrator sees Users");
    await page.getByRole("link", { name: /^Users/ }).click();
    await page.getByRole("heading", { name: "Users", exact: true }).waitFor();
    await page.getByRole("link", { name: "Add User", exact: true }).click();
    await page.getByRole("button", { name: "Create User", exact: true }).waitFor();
    await page.goto(`${BASE}/course`);
    await page.getByRole("heading", { name: "Course Administration", exact: true }).waitFor();
    await page.getByLabel("Student email", { exact: true }).fill(email);
    await page.getByLabel("Course access", { exact: true }).selectOption("custom");
    await page.getByLabel("Days", { exact: true }).fill("14");
    await page.getByRole("button", { name: "Create signup link", exact: true }).click();
    await page.getByRole("heading", { name: `Signup link for ${email}`, exact: true }).waitFor();
    signupURL = await page.getByRole("textbox", { name: "Student signup link", exact: true }).inputValue();
    assert(signupURL.startsWith(`${BASE}/signup#invite=`), "generated link uses frontend origin and secret fragment");
    await page.setViewportSize({ width: 390, height: 844 });
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), "mobile page should not overflow");
    await page.screenshot({ path: "artifacts/course-admin-mobile.png", fullPage: true });
    await page.setViewportSize({ width: 1360, height: 900 });
  });
  await r.step("Link locks the email and signup creates expiring access", async () => {
    await studentPage.goto(signupURL);
    await studentPage.getByLabel("Email", { exact: true }).waitFor();
    assert(await studentPage.getByLabel("Email", { exact: true }).inputValue() === email, "link resolves saved email");
    assert(await studentPage.getByLabel("Email", { exact: true }).getAttribute("readonly") !== null, "email is read only");
    await studentPage.getByLabel("First name", { exact: true }).fill("E2E");
    await studentPage.getByLabel("Last name", { exact: true }).fill("Course Student");
    await studentPage.getByLabel("Username", { exact: true }).fill(uid("courseuser"));
    await studentPage.getByLabel("Password", { exact: true }).fill(PASSWORD);
    await studentPage.getByRole("button", { name: "Sign up", exact: true }).click();
    await studentPage.waitForURL(/\/dashboard$/);
    const token = await studentPage.evaluate(() => localStorage.getItem("ehr_auth_token"));
    student = { token, ...(await must(api("GET", "/api/auth/me", token))) };
    assert(!student.is_course_admin, "student must not get course permission");
    assert(await studentPage.getByRole("link", { name: /^Users/ }).count() === 0, "student dashboard hides Users");
    if (process.env.E2E_EXPECT_SAMPLES === "true") {
      assert((await must(api("GET", "/api/patients", token))).length === 15, "invited workspace receives sample patients when seeding is enabled");
      assert((await must(api("GET", "/api/payers", token))).length === 5, "invited workspace receives sample payers when seeding is enabled");
    }
    const remaining = Date.parse(student.access_expires_at) - Date.now();
    assert(remaining > 13 * 86400000 && remaining <= 14 * 86400000, "selected duration starts on signup");
    await studentPage.screenshot({ path: "artifacts/course-student-dashboard.png", fullPage: true });
    assert((await api("GET", "/api/course/students", token)).status === 403, "student cannot manage enrolments");
  });
  await r.step("Students cannot open Users, Add User or user detail URLs", async () => {
    for (const path of ["/users", "/users/new", `/users/${student.id}`]) {
      await studentPage.goto(BASE + path);
      await studentPage.getByRole("heading", { name: "Administrator access required", exact: true }).waitFor();
      assert(await studentPage.getByRole("button", { name: "Create User", exact: true }).count() === 0, "restricted form must not render");
    }
    assert((await api("GET", "/api/users", student.token)).status === 403, "direct Users API is forbidden");
    await studentPage.goto(`${BASE}/dashboard`);
  });
  await r.step("Admin expires access and existing student session is rejected", async () => {
    await page.getByLabel("Find a student or invitation by email", { exact: true }).fill(email);
    await page.getByRole("button", { name: "Search / refresh", exact: true }).click();
    const expiry = page.getByLabel(`Expiry for ${email}`, { exact: true });
    await expiry.waitFor();
    await expiry.fill("2020-01-01T12:00");
    const form = expiry.locator("..");
    await form.getByRole("button", { name: "Save expiry", exact: true }).click();
    await page.getByRole("status").filter({ hasText: "Student access updated" }).waitFor();
    assert((await api("GET", "/api/patients", student.token)).status === 401, "expired session must lose backend access");
    await studentPage.goto(`${BASE}/patients`);
    await studentPage.waitForURL(/\/login$/);
  });
  await r.step("Admin renews the account", async () => {
    await page.getByRole("button", { name: "30 days from now", exact: true }).click();
    await page.getByRole("status").filter({ hasText: "Student access updated" }).waitFor();
    const login = await must(api("POST", "/api/auth/login", null, { email, password: PASSWORD }));
    student.token = login.token;
  });
  await r.step("The course deadline ends an idle browser session", async () => {
    await must(api("PATCH", `/api/course/students/${student.id}`, adminToken, {
      access_expires_at: new Date(Date.now() + 4000).toISOString(),
    }));
    await studentPage.evaluate(token => localStorage.setItem("ehr_auth_token", token), student.token);
    await studentPage.goto(`${BASE}/dashboard`);
    await studentPage.getByRole("heading", { name: "Dashboard", exact: true }).waitFor();
    await studentPage.waitForURL(/\/login$/, { timeout: 15000 });
  });
} finally {
  await studentContext.close();
  await context.close();
  await browser.close();
}
r.finish(problems);
