// Package migrations provides the cloud migration runner. The existing local
// PowerShell runner remains available for development installations.
package migrations

import (
	"context"
	"embed"
	"fmt"
	"log"
	"regexp"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"
)

//go:embed *.sql
var files embed.FS

var schemaName = regexp.MustCompile(`^[a-z_][a-z0-9_]{0,62}$`)
var transactionLine = regexp.MustCompile(`(?m)^(BEGIN|COMMIT);[\t ]*\r?$`)

// Run applies tracked migrations to an explicitly isolated application schema.
// It intentionally does not adopt untracked existing installations or seed the
// development administrator account. Bootstrap the first owner with course-admin.
func Run(ctx context.Context, url, schema string) error {
	if url == "" {
		return fmt.Errorf("DATABASE_URL is required")
	}
	if !schemaName.MatchString(schema) || schema == "public" || schema == "auth" || schema == "storage" || strings.HasPrefix(schema, "pg_") {
		return fmt.Errorf("DATABASE_SCHEMA must name a dedicated app schema, for example ehr")
	}
	ctx, cancel := context.WithTimeout(ctx, 5*time.Minute)
	defer cancel()
	conn, err := pgx.Connect(ctx, url)
	if err != nil {
		return fmt.Errorf("migration database connection failed")
	}
	defer conn.Close(context.Background())
	// A session-level lock serializes complete startup runs, including across
	// concurrent Render deployments. Always use the session pooler, port 5432.
	if _, err := conn.Exec(ctx, "SELECT pg_advisory_lock(hashtextextended($1, 0))", "ehr-migrations:"+schema); err != nil {
		return err
	}
	defer conn.Exec(context.Background(), "SELECT pg_advisory_unlock(hashtextextended($1, 0))", "ehr-migrations:"+schema)
	if _, err := conn.Exec(ctx, "CREATE SCHEMA IF NOT EXISTS "+pgx.Identifier{schema}.Sanitize()); err != nil {
		return err
	}
	if _, err := conn.Exec(ctx, "SELECT set_config('search_path', $1, false)", schema); err != nil {
		return err
	}
	var tracked, populated bool
	if err := conn.QueryRow(ctx, `SELECT to_regclass('schema_migrations') IS NOT NULL,
 EXISTS(SELECT 1 FROM pg_tables WHERE schemaname = current_schema() AND tablename <> 'schema_migrations')`).Scan(&tracked, &populated); err != nil {
		return err
	}
	if populated && !tracked {
		return fmt.Errorf("schema contains untracked tables; refusing automatic migration")
	}
	if _, err := conn.Exec(ctx, `CREATE TABLE IF NOT EXISTS schema_migrations (
 filename TEXT PRIMARY KEY, applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW())`); err != nil {
		return err
	}
	entries, err := files.ReadDir(".")
	if err != nil {
		return err
	}
	for _, entry := range entries {
		name := entry.Name()
		if !strings.HasSuffix(name, ".sql") {
			continue
		}
		var applied bool
		if err := conn.QueryRow(ctx, "SELECT EXISTS(SELECT 1 FROM schema_migrations WHERE filename=$1)", name).Scan(&applied); err != nil {
			return err
		}
		if applied {
			continue
		}
		body, err := files.ReadFile(name)
		if err != nil {
			return err
		}
		script := transactionLine.ReplaceAllString(string(body), "")
		script = strings.ReplaceAll(script, "FROM pg_constraint WHERE conname =", "FROM pg_constraint WHERE connamespace = current_schema()::regnamespace AND conname =")
		// Preserve migration ordering while never provisioning known credentials.
		if name == "013_seed_full_access_admin.sql" {
			script = ""
		}
		tx, err := conn.Begin(ctx)
		if err != nil {
			return err
		}
		if script != "" {
			_, err = tx.Exec(ctx, script)
		}
		if err == nil {
			_, err = tx.Exec(ctx, "INSERT INTO schema_migrations(filename) VALUES($1)", name)
		}
		if err == nil {
			err = tx.Commit(ctx)
		} else {
			_ = tx.Rollback(ctx)
		}
		if err != nil {
			return fmt.Errorf("apply %s: %w", name, err)
		}
		log.Printf("Migration recorded: %s", name)
	}
	return nil
}
