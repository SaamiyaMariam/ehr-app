package database

import (
	"context"
	"errors"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
	"github.com/jackc/pgx/v5/pgxpool"
)

type workspaceKey struct{}

// WithWorkspace is set only after the server has resolved an authenticated
// account. Never take this value from a request body, header, or URL.
func WithWorkspace(ctx context.Context, id string) context.Context {
	return context.WithValue(ctx, workspaceKey{}, id)
}

func WorkspaceID(ctx context.Context) string {
	id, _ := ctx.Value(workspaceKey{}).(string)
	return id
}

var ErrWorkspaceRequired = errors.New("authenticated workspace required")

// Store is the only database entry point for practice handlers. Every operation
// runs as a non-owner, non-BYPASSRLS role with a transaction-local workspace.
// Neither the role nor the workspace can leak into the next pooled request.
type Store struct{ pool *pgxpool.Pool }

func NewStore(pool *pgxpool.Pool) *Store { return &Store{pool: pool} }

func (s *Store) Begin(ctx context.Context) (pgx.Tx, error) {
	return s.BeginTx(ctx, pgx.TxOptions{})
}

func (s *Store) BeginTx(ctx context.Context, options pgx.TxOptions) (pgx.Tx, error) {
	id := WorkspaceID(ctx)
	if id == "" {
		return nil, ErrWorkspaceRequired
	}
	tx, err := s.pool.BeginTx(ctx, options)
	if err != nil {
		return nil, err
	}
	// Send both transaction-local settings together to avoid an extra database
	// round trip on every scoped read/write. Close drains and validates both.
	batch := &pgx.Batch{}
	batch.Queue("SET LOCAL ROLE ehr_workspace_app")
	batch.Queue("SELECT set_config('ehr.workspace_id', $1, true)", id)
	err = tx.SendBatch(ctx, batch).Close()
	if err != nil {
		rollback(tx)
		return nil, err
	}
	return tx, nil
}

func rollback(tx pgx.Tx) {
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	_ = tx.Rollback(ctx)
}

func (s *Store) Exec(ctx context.Context, sql string, args ...any) (pgconn.CommandTag, error) {
	tx, err := s.Begin(ctx)
	if err != nil {
		return pgconn.CommandTag{}, err
	}
	defer rollback(tx)
	tag, err := tx.Exec(ctx, sql, args...)
	if err != nil {
		return tag, err
	}
	return tag, tx.Commit(ctx)
}

func (s *Store) QueryRow(ctx context.Context, sql string, args ...any) pgx.Row {
	tx, err := s.Begin(ctx)
	if err != nil {
		return &workspaceRow{err: err}
	}
	return &workspaceRow{ctx: ctx, tx: tx, row: tx.QueryRow(ctx, sql, args...)}
}

type workspaceRow struct {
	ctx context.Context
	tx  pgx.Tx
	row pgx.Row
	err error
}

func (r *workspaceRow) Scan(dest ...any) error {
	if r.err != nil {
		return r.err
	}
	defer rollback(r.tx)
	if err := r.row.Scan(dest...); err != nil {
		return err
	}
	return r.tx.Commit(r.ctx)
}

func (s *Store) Query(ctx context.Context, sql string, args ...any) (pgx.Rows, error) {
	tx, err := s.Begin(ctx)
	if err != nil {
		return nil, err
	}
	rows, err := tx.Query(ctx, sql, args...)
	if err != nil {
		rollback(tx)
		return nil, err
	}
	return &workspaceRows{Rows: rows, ctx: ctx, tx: tx}, nil
}

type workspaceRows struct {
	pgx.Rows
	ctx    context.Context
	tx     pgx.Tx
	err    error
	closed bool
}

func (r *workspaceRows) Close() {
	if r.closed {
		return
	}
	r.closed = true
	r.Rows.Close()
	if r.Rows.Err() != nil {
		rollback(r.tx)
		return
	}
	r.err = r.tx.Commit(r.ctx)
}

func (r *workspaceRows) Next() bool {
	if r.closed {
		return false
	}
	if r.Rows.Next() {
		return true
	}
	r.Close()
	return false
}

func (r *workspaceRows) Err() error {
	if err := r.Rows.Err(); err != nil {
		return err
	}
	return r.err
}
