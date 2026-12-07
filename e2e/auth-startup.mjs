// No real accounts or records are created. Authentication responses are mocked.
import { BASE, assert, launch, recorder } from "./lib.mjs";

const r = recorder("Authentication startup");
const { browser, context, problems } = await launch();
const check = async (name, fn) => r.step(name, async () => {
  const page = await context.newPage();
  page.on("pageerror", (error) => problems.push(`pageerror: ${error.message}`));
  try {
    // Never send an authentication request to a real backend from this test.
    await page.route("**/api/**", (route) => route.fulfill({ status: 500, json: {} }));
    await fn(page);
  } finally { await page.close(); }
});
const fill = async (page, signup = false) => {
  if (signup) {
    await page.route("**/api/auth/invitations/resolve", route => route.fulfill({ json: { email: "startup@example.test", access_days: 7 } }));
  }
  await page.goto(`${BASE}/${signup ? "signup#invite=" + "x".repeat(43) : "login"}`);
  if (signup) {
    await page.getByLabel("First name").fill("Startup");
    await page.getByLabel("Last name").fill("Test");
    await page.getByLabel("Username").fill("startup-test");
  }
  if (!signup) await page.getByLabel("Email", { exact: true }).fill("startup@example.test");
  await page.getByLabel("Password", { exact: true }).fill("Fictional-password-123");
};

try {
  for (const signup of [false, true]) {
    await check(`${signup ? "Signup" : "Login"} waits with spinner and startup message, then submits once`, async (page) => {
      let ready = false, probes = 0, posts = 0;
      let invitationReady = signup;
      await page.route("**/api/server-status", (route) => {
        probes++;
        const available = ready || invitationReady;
        return route.fulfill({ status: available ? 200 : 503, json: { ready: available } });
      });
      await page.route(`**/api/auth/${signup ? "signup" : "login"}`, async (route) => {
        posts++;
        await route.fulfill({ status: 200, json: { token: "mock-session" } });
      });
      await page.route("**/api/auth/me", (route) => route.fulfill({ json: {
        id: "test-user", first_name: "Startup", last_name: "Test", username: "startup-test",
        email: "startup@example.test", workspace_name: "Startup workspace",
      } }));
      await page.route("**/api/auth/me/roles", (route) => route.fulfill({ json: [{ key: "practice_administrator" }] }));
      await fill(page, signup);
      invitationReady = false;
      await page.getByRole("button", { name: signup ? "Sign up" : "Login", exact: true }).click();
      const button = page.getByRole("button", { name: signup ? "Creating account..." : "Signing in...", exact: true });
      await button.waitFor();
      assert(await button.isDisabled(), "submit stays disabled");
      assert(await button.locator(".ui-spinner").isVisible(), "spinner visible");
      await page.getByRole("status").filter({ hasText: "The server is starting up" }).waitFor({ timeout: 10_000 });
      assert(posts === 0, "authentication must not be submitted before readiness");
      assert(probes > 1, "read-only health probes should retry");
      ready = true;
      await page.waitForURL(/\/dashboard$/);
      assert(posts === 1, "authentication POST must be sent exactly once");
      await page.getByRole("heading", { name: "Dashboard", exact: true }).waitFor();
      assert(await page.getByText("The server is starting up", { exact: false }).count() === 0, "startup feedback clears");
    });
  }

  await check("Readiness tolerates network errors and non-JSON startup pages", async (page) => {
    let probes = 0, posts = 0;
    await page.route("**/api/server-status", async (route) => {
      probes++;
      if (probes === 1) return route.abort("failed");
      if (probes === 2) return route.fulfill({ contentType: "text/html", body: "Starting" });
      return route.fulfill({ json: { ready: true } });
    });
    await page.route("**/api/auth/login", (route) => {
      posts++;
      return route.fulfill({ status: 401, json: { error: "Invalid email or password" } });
    });
    await fill(page);
    await page.getByRole("button", { name: "Login", exact: true }).click();
    await page.getByRole("alert").filter({ hasText: "Invalid email or password" }).waitFor();
    assert(posts === 1, "invalid credentials must not retry the POST");
    assert(await page.getByRole("button", { name: "Login", exact: true }).isEnabled(), "form recovers after errors");
  });

  await check("Unconfirmed signup preserves form values and never retries the POST", async (page) => {
    let posts = 0;
    await page.route("**/api/server-status", (route) => route.fulfill({ json: { ready: true } }));
    await page.route("**/api/auth/signup", (route) => {
      posts++;
      return route.fulfill({ status: 502, contentType: "text/html", body: "Gateway error" });
    });
    await fill(page, true);
    await page.getByRole("button", { name: "Sign up", exact: true }).click();
    await page.getByRole("alert").filter({ hasText: "Try signing in before submitting again" }).waitFor();
    assert(posts === 1, "ambiguous signup response must not trigger another signup");
    assert(await page.getByLabel("Email", { exact: true }).inputValue() === "startup@example.test", "form input is preserved");
  });

  await check("Navigating away cancels readiness without submitting credentials", async (page) => {
    let posts = 0;
    await page.route("**/api/server-status", (route) => route.fulfill({ status: 503, json: { ready: false } }));
    await page.route("**/api/auth/login", (route) => { posts++; return route.fulfill({ json: {} }); });
    await fill(page);
    await page.getByRole("button", { name: "Login", exact: true }).click();
    await page.getByRole("button", { name: "Signing in...", exact: true }).waitFor();
    await page.goto(`${BASE}/signup`);
    await page.waitForURL(/\/signup$/);
    assert(posts === 0, "credentials not submitted after navigation");
    await page.getByRole("alert").filter({ hasText: "Signup is by invitation only" }).waitFor();
  });
} finally {
  await context.close();
  await browser.close();
}
r.finish(problems);
