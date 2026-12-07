package auth

import (
	"context"
	"time"

	"github.com/jackc/pgx/v5"
)

// ProvisionAccount participates in the caller's transaction. Only verified
// invitation redemption and the local operator bootstrap call this function.
// passwordHash must already be bcrypt encoded.
func ProvisionAccount(ctx context.Context, tx pgx.Tx, req SignupRequest, passwordHash string, expiresAt *time.Time) (UserResponse, error) {
	user := UserResponse{FirstName: req.FirstName, LastName: req.LastName,
		Username: req.Username, Email: req.Email, WorkspaceName: req.FirstName + "'s practice", AccessExpiresAt: expiresAt}
	err := tx.QueryRow(ctx, `INSERT INTO workspaces (name) VALUES ($1) RETURNING id`, user.WorkspaceName).Scan(&user.WorkspaceID)
	if err == nil {
		err = tx.QueryRow(ctx, `INSERT INTO users (workspace_id,first_name,last_name,username,email,password_hash)
			VALUES ($1,$2,$3,$4,$5,$6) RETURNING id`, user.WorkspaceID, req.FirstName, req.LastName, req.Username, req.Email, passwordHash).Scan(&user.ID)
	}
	if err == nil {
		_, err = tx.Exec(ctx, `UPDATE workspaces SET owner_user_id=$1 WHERE id=$2`, user.ID, user.WorkspaceID)
	}
	if err == nil {
		_, err = tx.Exec(ctx, `INSERT INTO user_roles (workspace_id,user_id,role_id) SELECT $1,$2,id FROM roles`, user.WorkspaceID, user.ID)
	}
	if err == nil {
		_, err = tx.Exec(ctx, `INSERT INTO practice_billing_settings (workspace_id) VALUES ($1)`, user.WorkspaceID)
	}
	if err == nil {
		_, err = tx.Exec(ctx, `INSERT INTO practice_billing_profile (workspace_id) VALUES ($1)`, user.WorkspaceID)
	}
	if err == nil {
		_, err = tx.Exec(ctx, `INSERT INTO login_accounts (user_id,workspace_id,email,username,password_hash,is_active,access_expires_at)
			SELECT id,workspace_id,email,username,password_hash,is_active,$2 FROM users WHERE id=$1`, user.ID, expiresAt)
	}
	return user, err
}
