// Two independent real-browser signups. Uses fictional E2E records only.
import {
  BASE, PASSWORD, api, assert, expectText, inviteEmail, launch, login, logout, must, recorder, uid,
} from "./lib.mjs";

const r = recorder("Private workspaces");
const { browser, context, page, problems } = await launch();
const users = [];

async function register(label) {
  const username = uid("workspace");
  const user = { email: `${username}@example.test`, username };
  await logout(page);
  const invitation = await inviteEmail(user.email);
  await page.goto(`${BASE}${invitation.signup_path}`);
  await page.fill('[name="first_name"]', "E2E");
  await page.fill('[name="last_name"]', label);
  await page.fill('[name="username"]', username);
  assert(await page.inputValue('[name="email"]') === user.email, "invited email must be locked to the link");
  await page.fill('[name="password"]', PASSWORD);
  await page.getByRole("button", { name: "Sign up", exact: true }).click();
  await page.waitForURL(/\/dashboard$/);
  user.token = await page.evaluate(() => localStorage.getItem("ehr_auth_token"));
  const me = await must(api("GET", "/api/auth/me", user.token));
  user.id = me.id;
  user.workspaceId = me.workspace_id;
  await expectText(page, "E2E's practice");
  users.push(user);
  return user;
}

try {
  await r.step("Student dashboard hides Users and retains training modules", async () => {
    const a = await register("Workspace A");
    for (const label of ["Billing", "Patients", "Payers", "Service Codes", "Billing Settings"]) {
      assert(await page.getByRole("link", { name: label, exact: false }).count() > 0, `${label} missing`);
    }
    assert(await page.getByRole("link", { name: /^Users/ }).count() === 0, "Users must be hidden from students");
    const roles = await must(api("GET", "/api/auth/me/roles", a.token));
    assert(roles.length === 7, "owner must receive every role");
    const records = await must(api("GET", "/api/patients", a.token));
    assert(records.length === 0, "new workspace starts with no patients");
  });

  await r.step("Owner creates a patient through the normal form", async () => {
    await page.getByRole("link", { name: "Patients", exact: false }).click();
    await page.getByRole("link", { name: /Add.*Patient/ }).click();
    const field = (label) => page.locator(`xpath=//label[starts-with(normalize-space(.), "${label}")]/following-sibling::input[1]`).first();
    await field("First name").fill("E2E");
    await field("Last name").fill(`Workspace Patient ${users[0].username}`);
    await page.getByRole("button", { name: "Create Patient" }).click();
    await page.waitForURL(/\/patients(?:\/[0-9a-f-]{36})?$/);
    const patients = await must(api("GET", "/api/patients", users[0].token));
    assert(patients.length === 1, "patient was saved");
    users[0].patientId = patients[0].id;
  });

  await r.step("A second signup sees an independent empty practice", async () => {
    const b = await register("Workspace B");
    assert(b.workspaceId !== users[0].workspaceId, "workspaces must differ");
    await page.getByRole("link", { name: "Patients", exact: false }).click();
    await expectText(page, "No patients");
    assert(!(await page.locator("body").innerText()).includes(users[0].username), "foreign record appeared");
    const foreign = await api("GET", `/api/patients/${users[0].patientId}`, b.token);
    assert(foreign.status === 404, `direct record URL status ${foreign.status}`);
    const settings = await must(api("GET", "/api/billing/practice-profile", b.token));
    assert(settings.practice_name === "", "practice profile must start empty");
  });

  await r.step("Relogin restores the first owner's saved patient", async () => {
    await logout(page);
    await login(page, users[0]);
    await page.getByRole("link", { name: "Patients", exact: false }).click();
    await expectText(page, `Workspace Patient ${users[0].username}`);
    const me = await must(api("GET", "/api/auth/me", users[0].token));
    assert(me.workspace_id === users[0].workspaceId, "workspace changed after login");
  });
} finally {
  await context.close();
  await browser.close();
}
r.finish(problems);
