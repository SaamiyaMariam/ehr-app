package migrations

import (
	"context"
	"github.com/jackc/pgx/v5"
	"os"
	"testing"
)

func TestRejectSharedSchema(t *testing.T) {
	for _, schema := range []string{"", "public", "auth", "storage", "pg_catalog", "ehr; DROP TABLE users"} {
		if err := Run(context.Background(), "postgres://unused", schema); err == nil {
			t.Fatalf("accepted %q", schema)
		}
	}
}

// Point MIGRATION_TEST_DATABASE_URL at a disposable database whose owner has
// CREATEROLE. Never falls back to developer .env or the production database.
func TestFreshMigrationAndRerun(t *testing.T) {
	url := os.Getenv("MIGRATION_TEST_DATABASE_URL")
	if url == "" {
		t.Skip("MIGRATION_TEST_DATABASE_URL not configured")
	}
	ctx := context.Background()
	conn, err := pgx.Connect(ctx, url)
	if err != nil {
		t.Fatal(err)
	}
	defer conn.Close(ctx)
	schema := "ehr_migration_check"
	defer conn.Exec(ctx, "DROP SCHEMA IF EXISTS "+schema+" CASCADE")
	if _, err := conn.Exec(ctx, "DROP SCHEMA IF EXISTS "+schema+" CASCADE"); err != nil {
		t.Fatal(err)
	}
	// An unrelated table must not acquire workspace_id or other migration changes.
	if _, err := conn.Exec(ctx, "CREATE TABLE public.migration_sentinel(id integer)"); err != nil {
		t.Fatal(err)
	}
	defer conn.Exec(ctx, "DROP TABLE public.migration_sentinel")
	for i := 0; i < 2; i++ {
		if err := Run(ctx, url, schema); err != nil {
			t.Fatal(err)
		}
	}
	var count int
	if err := conn.QueryRow(ctx, "SELECT count(*) FROM "+schema+".schema_migrations").Scan(&count); err != nil || count != 17 {
		t.Fatalf("migration count %d: %v", count, err)
	}
	if err := conn.QueryRow(ctx, "SELECT count(*) FROM "+schema+".login_accounts").Scan(&count); err != nil || count != 0 {
		t.Fatalf("fresh database has seed accounts: %d, %v", count, err)
	}
	if err := conn.QueryRow(ctx, `SELECT count(*) FROM information_schema.columns WHERE table_schema='public' AND table_name='migration_sentinel'`).Scan(&count); err != nil || count != 1 {
		t.Fatalf("unrelated table changed: %d, %v", count, err)
	}
	if _, err := conn.Exec(ctx, "CREATE SCHEMA ehr_untracked; CREATE TABLE ehr_untracked.unrelated(id integer)"); err != nil {
		t.Fatal(err)
	}
	defer conn.Exec(ctx, "DROP SCHEMA ehr_untracked CASCADE")
	if err := Run(ctx, url, "ehr_untracked"); err == nil {
		t.Fatal("accepted populated untracked schema")
	}
}
