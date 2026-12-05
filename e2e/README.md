# Browser checks

Real-browser checks driven through an installed Google Chrome with
`playwright-core` (no browser download). They create clearly named `E2E ...`
records in the development database; remove them with
`scripts/cleanup_e2e_data.sql` (dry run by default).

Prerequisites

- API on `:8080` (`cd backend && set -a && . ./.env && set +a && go run ./cmd/api`)
- Frontend on `:3000` (`cd frontend && npm run dev`)
- Private-workspace migration 014 applied and the API restarted. Each signup
  creates its own full-access practice; no administrator bootstrap is required.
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
node loading-states.mjs # delayed loading, pending buttons, retry, mobile and reduced motion
node auth-startup.mjs   # mocked cold starts, one auth submission, cancellation and errors
node api-cache.mjs      # isolated cache lifetime, invalidation, account isolation and request sharing
node navigation-cache.mjs # mocked UI navigation, fresh records after edits and logout isolation
```

Screenshots are written to `artifacts/` (git-ignored). Each script exits
non-zero if a step fails or the browser logs a console error.
