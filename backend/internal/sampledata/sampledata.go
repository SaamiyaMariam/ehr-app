// Package sampledata provisions independent, editable fictional records.
package sampledata

import (
	"context"
	_ "embed"
	"fmt"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
)

const Version = "sample-v1"

//go:embed sample_v1.sql
var seedSQL string

// Seed adds samples to one existing workspace. A failed run leaves no changes.
func Seed(ctx context.Context, pool *pgxpool.Pool, workspaceID string) (bool, error) {
	tx, err := pool.Begin(ctx)
	if err != nil {
		return false, err
	}
	defer tx.Rollback(context.Background())
	added, err := SeedTx(ctx, tx, workspaceID)
	if err != nil {
		return false, err
	}
	if err := tx.Commit(ctx); err != nil {
		return false, err
	}
	return added, nil
}

// SeedTx participates in the caller's provisioning transaction. It requires
// the operator/provisioning connection, never a client-supplied workspace ID.
// The row lock serializes concurrent runs, including the completion marker.
func SeedTx(ctx context.Context, tx pgx.Tx, workspaceID string) (bool, error) {
	var version *string
	if err := tx.QueryRow(ctx, `SELECT sample_seed_version FROM workspaces WHERE id = $1 FOR UPDATE`, workspaceID).Scan(&version); err != nil {
		return false, fmt.Errorf("find sample workspace: %w", err)
	}
	if version != nil {
		return false, nil
	}
	if _, err := tx.Exec(ctx, seedSQL, workspaceID); err != nil {
		return false, fmt.Errorf("insert sample data: %w", err)
	}
	if _, err := tx.Exec(ctx, `UPDATE workspaces SET sample_seed_version = $2, sample_seeded_at = NOW() WHERE id = $1`, workspaceID, Version); err != nil {
		return false, err
	}
	return true, nil
}
