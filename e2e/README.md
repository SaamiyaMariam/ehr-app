# Browser checks

Real-browser checks driven through an installed Google Chrome with
`playwright-core` (no browser download). They create clearly named `E2E ...`
records in the development database; remove them with
`scripts/cleanup_e2e_data.sql` (dry run by default).

Prerequisites

- API on `:8080` (`cd backend && set -a && . ./.env && set +a && go run ./cmd/api`)
- Frontend on `:3000` (`cd frontend && npm run dev`)
- Migrations through 016 applied and the API restarted. Each invited signup
  creates its own full-access practice. Bootstrap a separate test course admin
  with `go run ./cmd/course-admin --email EMAIL` (or `--create --username NAME`
  and a private `COURSE_ADMIN_PASSWORD` for a fresh installation).
- Set `E2E_COURSE_ADMIN_EMAIL` and `E2E_COURSE_ADMIN_PASSWORD`, or supply
  `E2E_COURSE_ADMIN_TOKEN`. The test helper uses this account to issue invitations;
  it never enables public signup. Use an isolated local test database.
- Google Chrome (`E2E_BROWSER=msedge` for Edge, `E2E_HEADED=1` to watch)

```
npm install
node module9.mjs     # insurance payments
node module10.mjs    # balance engine
node module11.mjs    # statements
node module12.mjs    # dashboard / reports
node module13.mjs    # secondary insurance
node final.mjs       # the whole workflow (records named "E2E FINAL ...")
node workspaces.mjs  # two real signups, empty workspaces, isolation and relogin
node course.mjs      # admin creates a link, student signs up, access expires and renews
node loading-states.mjs # delayed loading, pending buttons, retry, mobile and reduced motion
node auth-startup.mjs   # mocked cold starts, one auth submission, cancellation and errors
node api-cache.mjs      # isolated cache lifetime, invalidation, account isolation and request sharing
node navigation-cache.mjs # mocked UI navigation, fresh records after edits and logout isolation
```

Screenshots are written to `artifacts/` (git-ignored). Each script exits
non-zero if a step fails or the browser logs a console error.

Set `E2E_EXPECT_SAMPLES=true` for `course.mjs` when the API has
`SEED_SAMPLE_DATA_ON_SIGNUP=true` to also check seeded patients and payers.
The workspace empty-state checks expect signup seeding to be disabled.
