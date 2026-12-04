$ErrorActionPreference = "Stop"

$container = "ehr-postgres"
$dbUser = "ehr_user"
$dbName = "ehr_db"

function Invoke-MigrationSql([string]$sql) {
    $sql | docker exec -i $container psql -X -U $dbUser -d $dbName -v ON_ERROR_STOP=1
    if ($LASTEXITCODE -ne 0) { throw "Database migration command failed." }
}

Write-Host "Checking PostgreSQL container..."

$running = docker inspect -f "{{.State.Running}}" $container 2>$null

if ($running -ne "true") {
    throw "PostgreSQL container '$container' is not running. Run: docker compose up -d"
}

$migrations = Get-ChildItem "$PSScriptRoot\..\backend\migrations\*.sql" |
    Sort-Object Name

if ($migrations.Count -eq 0) {
    throw "No migrations found in backend/migrations"
}

# Adopt installations created before migration tracking existed. Never replay
# an old migration over a later one: historical view definitions have fewer
# columns, and practice settings became workspace-specific in migration 014.
$baseline = @'
CREATE TABLE IF NOT EXISTS schema_migrations (
    filename TEXT PRIMARY KEY,
    applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
'@
foreach ($migration in $migrations | Where-Object { $_.Name -le "014_private_workspaces.sql" }) {
    if ($migration.Name -notmatch '^\d+_[a-z0-9_]+\.sql$') { throw "Unexpected migration filename." }
    $number = [int]($migration.BaseName.Split('_')[0])
    $baseline += @"

INSERT INTO schema_migrations (filename)
SELECT '$($migration.Name)' WHERE $number <= (
    SELECT COALESCE(MAX(m.level), 0) FROM (VALUES
        (1, 'users'), (2, 'insurance_policies'), (3, 'prior_authorizations'),
        (4, 'patient_cash_rates'), (5, 'billing_charges'), (6, 'claims'),
        (7, 'superbills'), (8, 'claim_submissions'), (9, 'patient_payments'),
        (10, 'insurance_payments'), (11, 'billing_ledger_events'),
        (12, 'patient_statements'), (14, 'workspaces')
    ) AS m(level, object_name) WHERE to_regclass(m.object_name) IS NOT NULL
) ON CONFLICT DO NOTHING;
"@
}
Invoke-MigrationSql $baseline

foreach ($migration in $migrations) {
    if ($migration.Name -notmatch '^\d+_[a-z0-9_]+\.sql$') { throw "Unexpected migration filename." }
    Write-Host "Checking $($migration.Name)..."
    # Own the transaction so applying a file and recording it are atomic.
    # PL/pgSQL BEGIN blocks have no semicolon and are left intact.
    $body = [regex]::Replace((Get-Content $migration.FullName -Raw), '(?m)^(BEGIN|COMMIT);\s*$', '')
    $sql = @"
SELECT EXISTS (SELECT 1 FROM schema_migrations WHERE filename = '$($migration.Name)') AS already_applied \gset
\if :already_applied
\else
BEGIN;
$body
INSERT INTO schema_migrations (filename) VALUES ('$($migration.Name)');
COMMIT;
\endif
"@
    Invoke-MigrationSql $sql
}

Write-Host ""
Write-Host "Migrations complete."
