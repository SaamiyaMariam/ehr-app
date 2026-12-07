# EHR App

Electronic Health Record and billing application built with:

- **Frontend:** Next.js, React, TypeScript, Tailwind
- **Backend:** Go
- **Database:** PostgreSQL
- **Local DB:** Docker

Registration is invitation-only: course administrators save a student's email
and generate a personal link to send manually. Invited registrations receive a private practice with access
to the training modules. Users management is reserved for the course administrator.
Practices start empty unless sample-data seeding is enabled
(see below). Users can edit sample records and create their own training data.
Employee records created inside a practice do not
create additional login accounts. Existing records remain in the original
practice. See [private workspace architecture](docs/BILLING_ARCHITECTURE.md#private-training-workspaces).

## Cloud deployment: Hostinger + Render Docker + Supabase

The frontend remains on Hostinger. Deploy only the Go API to Render and use
Supabase PostgreSQL (the app continues using its own email/password login).

1. In Supabase **Connect**, copy the **Session pooler** PostgreSQL URI, port
   **5432**. Replace the password placeholder with the URL-encoded database
   password and append `?sslmode=require`. Use the database URI, not a Supabase
   API URL/key. The database user needs schema creation and CREATEROLE permission.
2. In Render create a **Web Service** from this GitHub repository, branch `main`.
   Set **Root Directory** to `backend`, **Runtime** to **Docker**, Dockerfile path
   to `./Dockerfile`, and **Health Check Path** to `/health`. Leave the Docker
   command unset (the image supplies it). Choose the instance plan explicitly.
3. Set these Render environment variables privately:

   | Variable | Value |
   |---|---|
   | `DATABASE_URL` | Supabase session pooler URI with password and TLS |
   | `DATABASE_SCHEMA` | `ehr` |
   | `JWT_SECRET` | A new random secret, at least 32 characters |
   | `RUN_MIGRATIONS` | `true` |

   Render supplies `PORT`; local runs default to 8080. Never commit credentials
   or put them in frontend variables. The image runs as an unprivileged user.
4. Deploy. Startup runs embedded SQL migrations before accepting requests, with
   an advisory lock and one transaction per tracked migration. Keep the session
   pooler rather than transaction pooling. The dedicated `ehr` schema keeps
   Supabase's public/auth/storage tables out of the app's migrations and queries.
   Untracked populated schemas are rejected; this runner targets fresh cloud
   installs and already tracked upgrades. Back up before upgrading existing data.
   The known development-admin seed (013) is recorded but **not executed** by
   this runner. Bootstrap the course administrator as described below; local development seeds remain
   unchanged. You can also run `/app/migrate` as a one-off migration command with
   the same environment. Do not run the local PowerShell seed runner on cloud DBs.
5. Check `https://YOUR-SERVICE.onrender.com/health`. In Hostinger's frontend build
   environment set `API_BASE_URL=https://YOUR-SERVICE.onrender.com` (no `/api` suffix)
   and redeploy. This is a server-only build variable; the Next.js rewrite keeps
   browser requests on the frontend domain. Database/JWT secrets belong only in Render.
6. Sign in as the course administrator, create an invitation on the live site,
   and test student signup, patient creation and logout/login. Existing local
   accounts/data are not uploaded.

Local image build from repository root: `docker build -t ehr-api ./backend`.
Supabase connection permissions and Render/Hostinger connectivity must still be
verified with the real cloud deployment. Free hosting limits are provider-specific.

## Course invitations and account expiry

Apply migration `016_course_invitations.sql` and deploy **both** the backend
and frontend. Public signup is closed: every registration requires a unique,
unused invitation token and its exact saved email (case-insensitive). There is
no automatic email delivery or email-provider setup. The administrator sends
the generated signup link to the student manually.

Course administration is separate from practice roles. Students retain every
practice role for training, but the **Users** module and user/role management
APIs are restricted to course administrators. Students cannot open Users URLs,
create/edit employees, assign roles, invite students, list other students or
extend their own course access. Their dashboard has no Users link. Grant the client course-admin permission once
using the operator command, with the intended database environment loaded:

```powershell
# From backend/, for an existing login:
go run ./cmd/course-admin --email "CLIENT-LOGIN-EMAIL"
```

The Docker image includes `/app/course-admin` for the same operation in the
backend container. On a fresh installation without any login accounts, set
`COURSE_ADMIN_PASSWORD` privately (8 to 72 bytes), then bootstrap the first admin:

```powershell
go run ./cmd/course-admin --email "CLIENT-LOGIN-EMAIL" --create --username course-admin
```

Remove the bootstrap password variable afterwards. The command supports
`DATABASE_SCHEMA`, including `ehr` on Supabase. Migration commands and this
operator command use the terminal's environment: **running on your PC can still
target production**. The local `npm run migration:run` always migrates Docker;
for a tracked cloud schema use `go run ./cmd/migrate` with its connection loaded.

The client signs in on the **deployed frontend**, opens **Course Administration**
from the dashboard, enters a student email, and selects 7 days, 30 days or a
custom number of days. **Create signup link** saves the email and displays a
link to copy into a manual email. Links are valid for 7 days; course duration
starts when the account is created. The signup page locks the email to the
invitation. The server also verifies the match, so editing browser requests
cannot bypass it. Link possession plus the saved address authorizes signup;
there is no additional mailbox-verification step.

Links are shown only when created or regenerated. **Generate new link** replaces
the previous link; **Revoke** immediately prevents redemption. Inviting the same
pending email again replaces its previous pending invitation. Used links cannot
create another account. Existing students are renewed through **Students**,
where the admin can set a precise expiry, grant 7/30 days from now, or disable
access immediately. Disabling and expiry preserve the student's practice data.

Expiry is checked by the backend on login and **every authenticated request**,
including existing JWT sessions. No scheduled job is required. The UI checks
access at the course deadline and redirects rejected sessions to login. Dates
are stored as UTC instants and shown/edited in the admin browser's timezone.
Existing logins keep their previous access until the client sets an expiry or
disables them in Students; migration 016 does not guess their course durations.

Migration 017 adds **Delete student**: the admin can remove a student's login
and then create a fresh invitation for the same email. Existing sessions stop
working immediately. The old private workspace and its training history remain
preserved; re-registration creates a new workspace. Consumed invitations stay
consumed and outstanding invitations for the deleted registration are revoked.

## Sample patients and payers (local or production)

Apply migration `015_sample_data.sql` before using this feature. Cloud startup
applies it with `RUN_MIGRATIONS=true`; locally run `npm run migration:run` with
the API stopped, then restart it.

To give **new signups** their own editable samples, set this in the backend
environment (Render environment variables in production) and restart/redeploy:

```env
SEED_SAMPLE_DATA_ON_SIGNUP=true
```

It defaults to false. Each new workspace receives **15 fictional patients,
5 fictional payers and 15 linked primary insurance policies** as part of the
signup transaction. Patients have `(Sample)` in their last names, payers have
`Sample` in their names, and all three record types carry an internal `is_sample`
flag. Emails use `example.test`; payer/member IDs are fictional and payers use
external billing. Samples are ordinary editable records isolated to that
workspace. No service codes, diagnoses, charges, claims or payments are created;
configure those before practising billing. These records do not represent real
coverage and should not be submitted as real claims.

For an **existing account**, run the operator command once using that environment's
`DATABASE_URL` and `DATABASE_SCHEMA`. From `backend/` after loading your environment:

```powershell
go run ./cmd/seed-samples --owner-email "owner@example.com"
# Alternatively, select a workspace explicitly:
go run ./cmd/seed-samples --workspace "WORKSPACE-UUID"
```

The deployed Docker image includes the same command for a backend shell or
one-off job with the service's environment:

```sh
/app/seed-samples --owner-email 'owner@example.com'
```

Run it separately for each existing workspace you want to seed. It adds records
alongside existing data and stores a `sample-v1` completion marker per workspace.
Concurrent/repeated runs skip completed workspaces, preserving edits and
deletions. A failure rolls back the records and completion marker together.
Deployments and logins do not reseed existing workspaces. Turning the setting
off affects future signups; it does not remove records already created.

## Navigation and startup performance

Login and signup check API readiness before submitting credentials. During a
long startup they keep a spinner visible and explain the wait. Only read-only
readiness probes retry; authentication POSTs are submitted once. Readiness
checks stop after two minutes, and leaving the screen cancels the operation.

Authenticated API requests share simultaneous identical reads. Basic patient,
user and role navigation data is cached in memory for 15 seconds; payer,
clinician and service-code reference data for 30 seconds. Cached responses are
bounded and cleared on login/logout, account changes, writes, cross-tab edits
and window focus. Failed/ambiguous writes also invalidate old reads. Explicit
`cache: "no-store"` bypasses this cache. Financial results and documents are not
retained. Patient records are never saved to localStorage by this cache.

The billing dashboard reuses one read-only workspace transaction for its metrics,
and workspace database setup sends role and workspace settings in one batch.
These changes reduce requests and network round trips; they do not remove a
free hosting instance's startup delay or cross-region database latency.

Administrator credentials belong in a secret manager or an ignored local file
such as `.env.admin`, never in migrations or documentation. Removing historical
default credentials from current files does not remove old Git history; rotate
any previously used default password.

## Local prerequisites

Install:

- Node.js + npm
- Go
- Docker Desktop

Verify:

```powershell
node --version
npm --version
go version
docker --version
```

## 1. Environment

Create a root `.env` file if one does not already exist.

Example:

```env
POSTGRES_DB=ehr_db
POSTGRES_USER=ehr_user
POSTGRES_PASSWORD=your_local_password
POSTGRES_PORT=5222

DATABASE_URL=postgres://ehr_user:your_local_password@localhost:5222/ehr_db?sslmode=disable

JWT_SECRET=your_random_secret
```

Do not commit `.env`.

## 2. Start PostgreSQL

Start Docker Desktop, then from the project root:

```powershell
docker compose up -d
```

Verify:

```powershell
docker ps
```

PostgreSQL should be exposed as:

```text
localhost:5222 → container:5432
```

## 3. Run Database Migrations

From the project root:

```powershell
npm run migration:run
```

Run this on a fresh database before starting the application.

The migration runner tracks applied files and supports existing databases too.
Stop the API before upgrading an existing database and restart it afterwards.
Migration 014 requires the database/schema owner to have CREATEROLE permission
to provision the restricted database role used for workspace isolation.

## 4. Start Backend

Open a terminal:

```powershell
cd backend
```

Load the root `.env` into PowerShell:

```powershell
Get-Content ..\.env | ForEach-Object {
    if ($_ -match '^\s*([^#][^=]*)=(.*)$') {
        $name = $matches[1].Trim()
        $value = $matches[2].Trim()
        Set-Item -Path "Env:$name" -Value $value
    }
}
```

Start the API:

```powershell
go run ./cmd/api
```

Backend:

```text
http://localhost:8080
```

Health check:

```text
http://localhost:8080/health
```

## 5. Start Frontend

Open another terminal:

```powershell
cd frontend
npm install
npm run dev
```

Frontend:

```text
http://localhost:3000
```

`npm install` normally only needs to be run the first time or when dependencies change.

## Optional: DBeaver

Connect using:

```text
Host: localhost
Port: 5222
Database: ehr_db
Username: ehr_user
Password: value from POSTGRES_PASSWORD
```

## Daily Startup

After the initial setup:

```powershell
docker compose up -d
```

Then start the backend:

```powershell
cd backend
# load .env
go run ./cmd/api
```

And in another terminal:

```powershell
cd frontend
npm run dev
```
