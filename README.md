# EHR App

Electronic Health Record and billing application built with:

- **Frontend:** Next.js, React, TypeScript, Tailwind
- **Backend:** Go
- **Database:** PostgreSQL
- **Local DB:** Docker

New email/password registrations receive an empty private practice with access
to every module. Users create their own training patients, payers, insurance,
services and billing records. Employee records created inside a practice do not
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
   this runner. Create your owner through signup; local development seeds remain
   unchanged. You can also run `/app/migrate` as a one-off migration command with
   the same environment. Do not run the local PowerShell seed runner on cloud DBs.
5. Check `https://YOUR-SERVICE.onrender.com/health`. In Hostinger's frontend build
   environment set `API_BASE_URL=https://YOUR-SERVICE.onrender.com` (no `/api` suffix)
   and redeploy. This is a server-only build variable; the Next.js rewrite keeps
   browser requests on the frontend domain. Database/JWT secrets belong only in Render.
6. Sign up on the live site and test patient creation, logout/login and a second
   account's empty workspace. Existing local accounts/data are not uploaded.

Local image build from repository root: `docker build -t ehr-api ./backend`.
Supabase connection permissions and Render/Hostinger connectivity must still be
verified with the real cloud deployment. Free hosting limits are provider-specific.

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
