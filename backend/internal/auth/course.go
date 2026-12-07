package auth

import (
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"errors"
	"net/http"
	"net/mail"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"
)

func invitationHash(token string) string {
	hash := sha256.Sum256([]byte(token))
	return hex.EncodeToString(hash[:])
}

func newInvitationToken() (string, error) {
	var token [32]byte
	if _, err := rand.Read(token[:]); err != nil {
		return "", err
	}
	return base64.RawURLEncoding.EncodeToString(token[:]), nil
}

// RequireCourseAdmin is deliberately independent of all practice roles.
func (h *Handler) RequireCourseAdmin(next http.HandlerFunc) http.HandlerFunc {
	return h.RequireAuth(func(w http.ResponseWriter, r *http.Request) {
		admin, _ := r.Context().Value(courseAdminKey).(bool)
		if !admin {
			writeError(w, http.StatusForbidden, "course administrator access is required")
			return
		}
		next(w, r)
	})
}

func validInvitationEmail(email string) bool {
	address, err := mail.ParseAddress(email)
	return err == nil && address.Address == email && len(email) <= maxEmailLength && !strings.ContainsAny(email, "\r\n")
}

type courseInvitation struct {
	ID         string     `json:"id"`
	Email      string     `json:"email"`
	AccessDays int        `json:"access_days"`
	ExpiresAt  time.Time  `json:"expires_at"`
	CreatedAt  time.Time  `json:"created_at"`
	AcceptedAt *time.Time `json:"accepted_at"`
	Status     string     `json:"status"`
}

// ResolveInvitation is read-only. Tokens travel in the JSON body, never a URL
// query that would be recorded in ordinary server access logs.
func (h *Handler) ResolveInvitation(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Token string `json:"token"`
	}
	if json.NewDecoder(r.Body).Decode(&req) != nil || len(req.Token) != 43 {
		writeError(w, http.StatusForbidden, "this invitation link is invalid or no longer available")
		return
	}
	var email string
	var days int
	var expiresAt time.Time
	err := h.db.QueryRow(r.Context(), `SELECT email,access_days,expires_at FROM course_invitations
		WHERE token_hash=$1 AND accepted_at IS NULL AND revoked_at IS NULL AND expires_at > clock_timestamp()`, invitationHash(req.Token)).Scan(&email, &days, &expiresAt)
	if errors.Is(err, pgx.ErrNoRows) {
		writeError(w, http.StatusForbidden, "this invitation link is invalid, expired, revoked, or already used; ask your course administrator for a new link")
		return
	}
	if err != nil {
		writeError(w, http.StatusInternalServerError, "could not check invitation")
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"email": email, "access_days": days, "expires_at": expiresAt})
}

func (h *Handler) ListInvitations(w http.ResponseWriter, r *http.Request) {
	rows, err := h.db.Query(r.Context(), `SELECT id,email,access_days,expires_at,created_at,accepted_at,
		CASE WHEN accepted_at IS NOT NULL THEN 'accepted' WHEN revoked_at IS NOT NULL THEN 'revoked'
		WHEN expires_at <= clock_timestamp() THEN 'expired' ELSE 'pending' END
		FROM course_invitations WHERE email ILIKE $1 ORDER BY created_at DESC,id LIMIT 500`, "%"+strings.TrimSpace(r.URL.Query().Get("q"))+"%")
	if err != nil {
		writeError(w, http.StatusInternalServerError, "could not load invitations")
		return
	}
	defer rows.Close()
	items := []courseInvitation{}
	for rows.Next() {
		var item courseInvitation
		if err := rows.Scan(&item.ID, &item.Email, &item.AccessDays, &item.ExpiresAt, &item.CreatedAt, &item.AcceptedAt, &item.Status); err != nil {
			writeError(w, http.StatusInternalServerError, "could not load invitations")
			return
		}
		items = append(items, item)
	}
	if rows.Err() != nil {
		writeError(w, http.StatusInternalServerError, "could not load invitations")
		return
	}
	writeJSON(w, http.StatusOK, items)
}

func (h *Handler) CreateInvitation(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Email      string `json:"email"`
		AccessDays int    `json:"access_days"`
	}
	if json.NewDecoder(r.Body).Decode(&req) != nil {
		writeError(w, http.StatusBadRequest, "invalid request body")
		return
	}
	req.Email = strings.ToLower(strings.TrimSpace(req.Email))
	if !validInvitationEmail(req.Email) || req.AccessDays < 1 || req.AccessDays > 3650 {
		writeError(w, http.StatusBadRequest, "a valid email and access duration between 1 and 3650 days are required")
		return
	}
	token, err := newInvitationToken()
	if err != nil {
		writeError(w, http.StatusInternalServerError, "could not generate invitation")
		return
	}
	tx, err := h.db.Begin(r.Context())
	if err != nil {
		writeError(w, http.StatusInternalServerError, "could not create invitation")
		return
	}
	defer tx.Rollback(r.Context())
	// Serialize replacement invitations for the same email. Only the newest
	// pending link remains usable, even under concurrent requests.
	if _, err = tx.Exec(r.Context(), `SELECT pg_advisory_xact_lock(hashtextextended('course-invite:' || $1,0))`, req.Email); err != nil {
		writeError(w, http.StatusInternalServerError, "could not create invitation")
		return
	}
	var exists bool
	if err = tx.QueryRow(r.Context(), `SELECT EXISTS(SELECT 1 FROM login_accounts WHERE LOWER(email)=$1)`, req.Email).Scan(&exists); err != nil {
		writeError(w, http.StatusInternalServerError, "could not check email")
		return
	}
	if exists {
		writeError(w, http.StatusConflict, "this email already has an account; update its access in Students")
		return
	}
	if _, err = tx.Exec(r.Context(), `UPDATE course_invitations SET revoked_at=NOW() WHERE LOWER(email)=$1 AND accepted_at IS NULL AND revoked_at IS NULL`, req.Email); err != nil {
		writeError(w, http.StatusInternalServerError, "could not replace invitation")
		return
	}
	var item courseInvitation
	err = tx.QueryRow(r.Context(), `INSERT INTO course_invitations(email,token_hash,access_days,created_by)
		VALUES($1,$2,$3,$4) RETURNING id,email,access_days,expires_at,created_at`, req.Email, invitationHash(token), req.AccessDays, UserIDFromContext(r.Context())).Scan(&item.ID, &item.Email, &item.AccessDays, &item.ExpiresAt, &item.CreatedAt)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "could not save invitation")
		return
	}
	if tx.Commit(r.Context()) != nil {
		writeError(w, http.StatusInternalServerError, "could not save invitation")
		return
	}
	item.Status = "pending"
	writeJSON(w, http.StatusCreated, map[string]any{"invitation": item, "signup_path": "/signup#invite=" + token})
}

func (h *Handler) RegenerateInvitation(w http.ResponseWriter, r *http.Request) {
	token, err := newInvitationToken()
	if err != nil {
		writeError(w, http.StatusInternalServerError, "could not generate link")
		return
	}
	var item courseInvitation
	err = h.db.QueryRow(r.Context(), `UPDATE course_invitations SET token_hash=$2, expires_at=NOW()+INTERVAL '7 days'
		WHERE id::text=$1 AND accepted_at IS NULL AND revoked_at IS NULL
		RETURNING id,email,access_days,expires_at,created_at`, r.PathValue("id"), invitationHash(token)).Scan(&item.ID, &item.Email, &item.AccessDays, &item.ExpiresAt, &item.CreatedAt)
	if errors.Is(err, pgx.ErrNoRows) {
		writeError(w, http.StatusNotFound, "invitation is not available; create another invitation for this email")
		return
	}
	if err != nil {
		writeError(w, http.StatusInternalServerError, "could not regenerate invitation")
		return
	}
	item.Status = "pending"
	writeJSON(w, http.StatusOK, map[string]any{"invitation": item, "signup_path": "/signup#invite=" + token})
}

func (h *Handler) RevokeInvitation(w http.ResponseWriter, r *http.Request) {
	tag, err := h.db.Exec(r.Context(), `UPDATE course_invitations SET revoked_at=NOW()
		WHERE id::text=$1 AND accepted_at IS NULL AND revoked_at IS NULL`, r.PathValue("id"))
	if err != nil {
		writeError(w, http.StatusInternalServerError, "could not revoke invitation")
		return
	}
	if tag.RowsAffected() == 0 {
		writeError(w, http.StatusNotFound, "pending invitation not found")
		return
	}
	writeJSON(w, http.StatusOK, map[string]bool{"revoked": true})
}

type courseStudent struct {
	ID              string     `json:"id"`
	Email           string     `json:"email"`
	FirstName       string     `json:"first_name"`
	LastName        string     `json:"last_name"`
	AccessExpiresAt *time.Time `json:"access_expires_at"`
	Disabled        bool       `json:"disabled"`
	Status          string     `json:"status"`
}

func (h *Handler) ListStudents(w http.ResponseWriter, r *http.Request) {
	rows, err := h.db.Query(r.Context(), `SELECT a.user_id,a.email,u.first_name,u.last_name,a.access_expires_at,
		a.access_disabled, CASE WHEN NOT a.is_active OR a.access_disabled THEN 'disabled'
		WHEN a.access_expires_at <= clock_timestamp() THEN 'expired' ELSE 'active' END
		FROM login_accounts a JOIN users u ON u.id=a.user_id
		WHERE NOT a.is_course_admin AND a.email ILIKE $1 ORDER BY u.created_at DESC,a.user_id LIMIT 500`, "%"+strings.TrimSpace(r.URL.Query().Get("q"))+"%")
	if err != nil {
		writeError(w, http.StatusInternalServerError, "could not load students")
		return
	}
	defer rows.Close()
	items := []courseStudent{}
	for rows.Next() {
		var item courseStudent
		if rows.Scan(&item.ID, &item.Email, &item.FirstName, &item.LastName, &item.AccessExpiresAt, &item.Disabled, &item.Status) != nil {
			writeError(w, http.StatusInternalServerError, "could not load students")
			return
		}
		items = append(items, item)
	}
	if rows.Err() != nil {
		writeError(w, http.StatusInternalServerError, "could not load students")
		return
	}
	writeJSON(w, http.StatusOK, items)
}

func (h *Handler) UpdateStudent(w http.ResponseWriter, r *http.Request) {
	var req struct {
		ExpiresAt  *time.Time `json:"access_expires_at"`
		AccessDays *int       `json:"access_days"`
		Disabled   *bool      `json:"disabled"`
	}
	decoder := json.NewDecoder(r.Body)
	decoder.DisallowUnknownFields()
	if decoder.Decode(&req) != nil || (req.ExpiresAt == nil && req.AccessDays == nil && req.Disabled == nil) || (req.ExpiresAt != nil && req.AccessDays != nil) {
		writeError(w, http.StatusBadRequest, "provide an expiry date, access duration or disabled status")
		return
	}
	if req.AccessDays != nil && (*req.AccessDays < 1 || *req.AccessDays > 3650) {
		writeError(w, http.StatusBadRequest, "access duration must be between 1 and 3650 days")
		return
	}
	// The database clock is shared with login and authorization expiry checks.
	tag, err := h.db.Exec(r.Context(), `UPDATE login_accounts SET
		access_expires_at=CASE WHEN $2::timestamptz IS NOT NULL THEN $2
		WHEN $3::integer IS NOT NULL THEN clock_timestamp()+$3*INTERVAL '1 day' ELSE access_expires_at END,
		access_disabled=COALESCE($4,access_disabled)
		WHERE user_id::text=$1 AND NOT is_course_admin`, r.PathValue("id"), req.ExpiresAt, req.AccessDays, req.Disabled)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "could not update student access")
		return
	}
	if tag.RowsAffected() == 0 {
		writeError(w, http.StatusNotFound, "student account not found")
		return
	}
	writeJSON(w, http.StatusOK, map[string]bool{"updated": true})
}

// DeleteStudent removes authentication, preserving the private practice and its
// financial/clinical history. A later invitation provisions a new workspace.
func (h *Handler) DeleteStudent(w http.ResponseWriter, r *http.Request) {
	tx, err := h.db.Begin(r.Context())
	if err != nil {
		writeError(w, http.StatusInternalServerError, "could not delete student")
		return
	}
	defer tx.Rollback(r.Context())
	var id, email string
	err = tx.QueryRow(r.Context(), `SELECT user_id,email FROM login_accounts WHERE user_id::text=$1 AND NOT is_course_admin FOR UPDATE`, r.PathValue("id")).Scan(&id, &email)
	if errors.Is(err, pgx.ErrNoRows) {
		writeError(w, http.StatusNotFound, "student account not found")
		return
	}
	if err != nil {
		writeError(w, http.StatusInternalServerError, "could not delete student")
		return
	}
	if _, err = tx.Exec(r.Context(), `SELECT pg_advisory_xact_lock(hashtextextended('course-invite:' || LOWER($1),0))`, email); err == nil {
		_, err = tx.Exec(r.Context(), `UPDATE users SET is_active=FALSE WHERE id=$1`, id)
	}
	if err == nil {
		_, err = tx.Exec(r.Context(), `UPDATE course_invitations SET revoked_at=NOW() WHERE LOWER(email)=LOWER($1) AND accepted_at IS NULL AND revoked_at IS NULL`, email)
	}
	if err == nil {
		_, err = tx.Exec(r.Context(), `DELETE FROM login_accounts WHERE user_id=$1`, id)
	}
	if err != nil {
		writeError(w, http.StatusInternalServerError, "could not delete student")
		return
	}
	if tx.Commit(r.Context()) != nil {
		writeError(w, http.StatusInternalServerError, "could not delete student")
		return
	}
	writeJSON(w, http.StatusOK, map[string]bool{"deleted": true})
}
