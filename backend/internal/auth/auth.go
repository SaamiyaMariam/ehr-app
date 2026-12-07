package auth

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"net/http"
	"os"
	"strings"
	"sync"
	"time"

	"github.com/golang-jwt/jwt/v5"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
	"github.com/jackc/pgx/v5/pgxpool"
	"golang.org/x/crypto/bcrypt"

	"ehr-backend/internal/database"
	"ehr-backend/internal/sampledata"
)

type Handler struct {
	db          *pgxpool.Pool
	scoped      *database.Store
	jwtSecret   []byte
	limiter     *loginLimiter
	seedSamples bool
}

// loginLimiter slows password guessing: after maxLoginFailures failed
// sign-ins for one email within loginWindow, further attempts get 429 until
// the window passes. It is in-memory (per API process); a shared store would
// be needed behind several instances.
type loginLimiter struct {
	mu        sync.Mutex
	failures  map[string]*loginAttempt
	lastPrune time.Time
}

type loginAttempt struct {
	count int
	first time.Time
}

const (
	maxLoginFailures = 8
	loginWindow      = 15 * time.Minute
	maxTrackedLogins = 10000
	maxEmailLength   = 254 // RFC 5321 path limit
	maxPasswordBytes = 72  // bcrypt ignores everything beyond this
)

// limiterKey bounds what an attacker can make the limiter remember: however
// long the submitted email is, an entry is one fixed-size digest.
func limiterKey(email string) string {
	sum := sha256.Sum256([]byte(email))
	return hex.EncodeToString(sum[:])
}

// dummyPasswordHash is compared against when the email is unknown so that
// unknown and known accounts cost the same time to reject.
var dummyPasswordHash = func() []byte {
	h, err := bcrypt.GenerateFromPassword([]byte("not-a-real-password"), bcrypt.DefaultCost)
	if err != nil {
		panic(err)
	}

	return h
}()

func newLoginLimiter() *loginLimiter {
	return &loginLimiter{failures: map[string]*loginAttempt{}}
}

func (l *loginLimiter) blocked(key string, now time.Time) bool {
	l.mu.Lock()
	defer l.mu.Unlock()

	a := l.failures[key]
	if a == nil {
		return false
	}

	if now.Sub(a.first) > loginWindow {
		delete(l.failures, key)
		return false
	}

	return a.count >= maxLoginFailures
}

func (l *loginLimiter) fail(key string, now time.Time) {
	l.mu.Lock()
	defer l.mu.Unlock()

	// Keep the map bounded: drop expired entries, and if it is still full,
	// make room by evicting some other entry.
	if len(l.failures) >= maxTrackedLogins/2 && now.Sub(l.lastPrune) > time.Minute {
		l.lastPrune = now

		for k, a := range l.failures {
			if now.Sub(a.first) > loginWindow {
				delete(l.failures, k)
			}
		}
	}

	if len(l.failures) >= maxTrackedLogins {
		for k := range l.failures {
			if len(l.failures) < maxTrackedLogins {
				break
			}
			if k != key {
				delete(l.failures, k)
			}
		}
	}

	a := l.failures[key]
	if a == nil || now.Sub(a.first) > loginWindow {
		l.failures[key] = &loginAttempt{count: 1, first: now}
		return
	}

	a.count++
}

func (l *loginLimiter) reset(key string) {
	l.mu.Lock()
	defer l.mu.Unlock()
	delete(l.failures, key)
}

type contextKey string

const (
	userIDKey       contextKey = "user_id"
	courseAdminKey  contextKey = "course_admin"
	accessExpiryKey contextKey = "access_expiry"
)

// UserIDFromContext returns the authenticated user's ID set by RequireAuth.
func UserIDFromContext(ctx context.Context) string {
	userID, _ := ctx.Value(userIDKey).(string)
	return userID
}

func NewHandler(db *pgxpool.Pool, jwtSecret string) *Handler {
	return &Handler{
		db:          db,
		scoped:      database.NewStore(db),
		jwtSecret:   []byte(jwtSecret),
		limiter:     newLoginLimiter(),
		seedSamples: os.Getenv("SEED_SAMPLE_DATA_ON_SIGNUP") == "true",
	}
}

func (h *Handler) RequireAnyRole(
	next http.HandlerFunc,
	roleKeys ...string,
) http.HandlerFunc {
	return h.RequireAuth(func(w http.ResponseWriter, r *http.Request) {
		userID, ok := r.Context().Value(userIDKey).(string)
		if !ok || userID == "" {
			writeError(w, http.StatusUnauthorized, "unauthorized")
			return
		}

		var allowed bool

		err := h.scoped.QueryRow(
			r.Context(),
			`
			SELECT EXISTS (
				SELECT 1
				FROM user_roles ur
				JOIN roles ro ON ro.id = ur.role_id
				WHERE ur.user_id = $1
				  AND ro.key = ANY($2)
			)
			`,
			userID,
			roleKeys,
		).Scan(&allowed)

		if err != nil {
			writeError(
				w,
				http.StatusInternalServerError,
				"could not verify user role",
			)
			return
		}

		if !allowed {
			writeError(
				w,
				http.StatusForbidden,
				"you do not have permission to perform this action",
			)
			return
		}

		next(w, r)
	})
}

type SignupRequest struct {
	InvitationToken string `json:"invitation_token"`
	FirstName       string `json:"first_name"`
	LastName        string `json:"last_name"`
	Username        string `json:"username"`
	Email           string `json:"email"`
	Password        string `json:"password"`
}

type LoginRequest struct {
	Email    string `json:"email"`
	Password string `json:"password"`
}

type UserResponse struct {
	IsCourseAdmin   bool       `json:"is_course_admin"`
	AccessExpiresAt *time.Time `json:"access_expires_at"`
	ID              string     `json:"id"`
	FirstName       string     `json:"first_name"`
	LastName        string     `json:"last_name"`
	Username        string     `json:"username"`
	Email           string     `json:"email"`
	WorkspaceID     string     `json:"workspace_id"`
	WorkspaceName   string     `json:"workspace_name"`
}

type AuthResponse struct {
	Token string       `json:"token"`
	User  UserResponse `json:"user"`
}

func writeJSON(w http.ResponseWriter, status int, data any) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(data)
}

func writeError(w http.ResponseWriter, status int, message string) {
	writeJSON(w, status, map[string]string{
		"error": message,
	})
}

func (h *Handler) Signup(w http.ResponseWriter, r *http.Request) {
	var req SignupRequest

	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		writeError(w, http.StatusBadRequest, "invalid request body")
		return
	}

	req.FirstName = strings.TrimSpace(req.FirstName)
	req.LastName = strings.TrimSpace(req.LastName)
	req.Username = strings.TrimSpace(req.Username)
	req.Email = strings.ToLower(strings.TrimSpace(req.Email))
	if len(req.InvitationToken) != 43 {
		writeError(w, http.StatusForbidden, "a valid invitation link is required to sign up")
		return
	}

	if req.FirstName == "" ||
		req.LastName == "" ||
		req.Username == "" ||
		req.Email == "" ||
		req.Password == "" {
		writeError(w, http.StatusBadRequest, "all fields are required")
		return
	}

	if len(req.Password) < 8 {
		writeError(w, http.StatusBadRequest, "password must be at least 8 characters")
		return
	}
	if len(req.Password) > maxPasswordBytes || len(req.Email) > maxEmailLength ||
		len(req.Username) > 100 || len(req.FirstName) > 100 || len(req.LastName) > 100 {
		writeError(w, http.StatusBadRequest, "one or more account fields are too long")
		return
	}

	var exists bool

	err := h.db.QueryRow(
		r.Context(),
		`SELECT EXISTS (
			SELECT 1
			FROM login_accounts
			WHERE LOWER(email) = LOWER($1)
			   OR LOWER(username) = LOWER($2)
		)`,
		req.Email,
		req.Username,
	).Scan(&exists)

	if err != nil {
		writeError(w, http.StatusInternalServerError, "database error")
		return
	}

	if exists {
		writeError(w, http.StatusConflict, "email or username already exists")
		return
	}

	passwordHash, err := bcrypt.GenerateFromPassword(
		[]byte(req.Password),
		bcrypt.DefaultCost,
	)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "could not create account")
		return
	}

	tx, err := h.db.Begin(r.Context())
	if err != nil {
		writeError(w, http.StatusInternalServerError, "could not create account")
		return
	}
	defer tx.Rollback(r.Context())
	var invitationID string
	var expiresAt time.Time
	err = tx.QueryRow(r.Context(), `SELECT id, clock_timestamp() + access_days * INTERVAL '1 day'
		FROM course_invitations WHERE token_hash=$1 AND LOWER(email)=$2
		AND revoked_at IS NULL AND accepted_at IS NULL AND expires_at > clock_timestamp()
		FOR UPDATE`, invitationHash(req.InvitationToken), req.Email).Scan(&invitationID, &expiresAt)
	if errors.Is(err, pgx.ErrNoRows) {
		writeError(w, http.StatusForbidden, "invitation is invalid, expired, already used, or belongs to a different email")
		return
	}
	if err != nil {
		writeError(w, http.StatusInternalServerError, "could not verify invitation")
		return
	}
	user, err := ProvisionAccount(r.Context(), tx, req, string(passwordHash), &expiresAt)
	if err != nil {
		var pgerr *pgconn.PgError
		if errors.As(err, &pgerr) && pgerr.Code == "23505" {
			writeError(w, http.StatusConflict, "email or username already exists")
		} else {
			writeError(w, http.StatusInternalServerError, "could not create account")
		}
		return
	}

	if h.seedSamples {
		if _, err := sampledata.SeedTx(r.Context(), tx, user.WorkspaceID); err != nil {
			writeError(w, http.StatusInternalServerError, "could not create sample workspace")
			return
		}
	}
	if _, err := tx.Exec(r.Context(), `UPDATE course_invitations SET accepted_at=NOW(), accepted_by=$2 WHERE id=$1`, invitationID, user.ID); err != nil {
		writeError(w, http.StatusInternalServerError, "could not redeem invitation")
		return
	}

	token, err := h.createToken(user.ID)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "could not create session")
		return
	}
	if err := tx.Commit(r.Context()); err != nil {
		writeError(w, http.StatusInternalServerError, "could not create account")
		return
	}

	writeJSON(w, http.StatusCreated, AuthResponse{
		Token: token,
		User:  user,
	})
}

func (h *Handler) Login(w http.ResponseWriter, r *http.Request) {
	var req LoginRequest

	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		writeError(w, http.StatusBadRequest, "invalid request body")
		return
	}

	req.Email = strings.ToLower(strings.TrimSpace(req.Email))

	if len(req.Email) > maxEmailLength || len(req.Password) > maxPasswordBytes {
		writeError(w, http.StatusUnauthorized, "invalid email or password")
		return
	}

	key := limiterKey(req.Email)

	if h.limiter.blocked(key, time.Now()) {
		writeError(w, http.StatusTooManyRequests, "too many failed sign-in attempts; try again in a few minutes")
		return
	}

	var user UserResponse
	var passwordHash string
	var isActive bool

	err := h.db.QueryRow(
		r.Context(),
		`
		SELECT
			u.id, u.first_name, u.last_name, u.username, u.email,
			a.password_hash,
			a.is_active AND NOT a.access_disabled AND (a.access_expires_at IS NULL OR a.access_expires_at > clock_timestamp()),
			a.workspace_id, w.name, a.is_course_admin, a.access_expires_at
		FROM login_accounts a JOIN users u ON u.id = a.user_id
		JOIN workspaces w ON w.id = a.workspace_id
		WHERE LOWER(a.email) = LOWER($1)
		`,
		req.Email,
	).Scan(
		&user.ID,
		&user.FirstName,
		&user.LastName,
		&user.Username,
		&user.Email,
		&passwordHash,
		&isActive,
		&user.WorkspaceID,
		&user.WorkspaceName,
		&user.IsCourseAdmin,
		&user.AccessExpiresAt,
	)

	if errors.Is(err, pgx.ErrNoRows) {
		_ = bcrypt.CompareHashAndPassword(dummyPasswordHash, []byte(req.Password))
		h.limiter.fail(key, time.Now())
		writeError(w, http.StatusUnauthorized, "invalid email or password")
		return
	}

	if err != nil {
		writeError(w, http.StatusInternalServerError, "database error")
		return
	}

	if err := bcrypt.CompareHashAndPassword(
		[]byte(passwordHash),
		[]byte(req.Password),
	); err != nil {
		h.limiter.fail(key, time.Now())
		writeError(w, http.StatusUnauthorized, "invalid email or password")
		return
	}

	// Only someone who proved the password learns the account is switched
	// off; a wrong password cannot be used to probe which accounts exist.
	if !isActive {
		writeError(w, http.StatusUnauthorized, "account is inactive or course access has expired; contact your course administrator")
		return
	}

	h.limiter.reset(key)

	token, err := h.createToken(user.ID)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "could not create session")
		return
	}

	writeJSON(w, http.StatusOK, AuthResponse{
		Token: token,
		User:  user,
	})
}

func (h *Handler) Me(w http.ResponseWriter, r *http.Request) {
	userID, ok := r.Context().Value(userIDKey).(string)
	if !ok {
		writeError(w, http.StatusUnauthorized, "unauthorized")
		return
	}

	var user UserResponse
	user.IsCourseAdmin, _ = r.Context().Value(courseAdminKey).(bool)
	user.AccessExpiresAt, _ = r.Context().Value(accessExpiryKey).(*time.Time)

	err := h.scoped.QueryRow(
		r.Context(),
		`
		SELECT
			u.id, u.first_name, u.last_name, u.username, u.email, u.workspace_id, w.name
		FROM users u JOIN workspaces w ON w.id = u.workspace_id
		WHERE u.id = $1 AND u.is_active = TRUE
		`,
		userID,
	).Scan(
		&user.ID,
		&user.FirstName,
		&user.LastName,
		&user.Username,
		&user.Email,
		&user.WorkspaceID,
		&user.WorkspaceName,
	)

	if errors.Is(err, pgx.ErrNoRows) {
		writeError(w, http.StatusUnauthorized, "user not found")
		return
	}

	if err != nil {
		writeError(w, http.StatusInternalServerError, "database error")
		return
	}

	writeJSON(w, http.StatusOK, user)
}

func (h *Handler) createToken(userID string) (string, error) {
	now := time.Now()

	claims := jwt.MapClaims{
		"sub": userID,
		"iat": now.Unix(),
		"exp": now.Add(24 * time.Hour).Unix(),
	}

	token := jwt.NewWithClaims(jwt.SigningMethodHS256, claims)

	return token.SignedString(h.jwtSecret)
}

// RequireAuth accepts a valid, unexpired token that belongs to an existing,
// active user. A deactivated or deleted account loses access immediately
// even though its token has not expired.
func (h *Handler) RequireAuth(next http.HandlerFunc) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		authHeader := r.Header.Get("Authorization")

		if !strings.HasPrefix(authHeader, "Bearer ") {
			writeError(w, http.StatusUnauthorized, "authorization token required")
			return
		}

		tokenString := strings.TrimSpace(
			strings.TrimPrefix(authHeader, "Bearer "),
		)

		token, err := jwt.Parse(
			tokenString,
			func(token *jwt.Token) (any, error) {
				return h.jwtSecret, nil
			},
			jwt.WithValidMethods([]string{"HS256"}),
			jwt.WithExpirationRequired(),
		)

		if err != nil || !token.Valid {
			writeError(w, http.StatusUnauthorized, "invalid or expired token")
			return
		}

		claims, ok := token.Claims.(jwt.MapClaims)
		if !ok {
			writeError(w, http.StatusUnauthorized, "invalid token")
			return
		}

		userID, err := claims.GetSubject()
		if err != nil || userID == "" {
			writeError(w, http.StatusUnauthorized, "invalid token")
			return
		}

		var active bool
		var workspaceID string
		var courseAdmin bool
		var accessExpiry *time.Time

		err = h.db.QueryRow(
			r.Context(),
			`SELECT is_active AND NOT access_disabled AND (access_expires_at IS NULL OR access_expires_at > clock_timestamp()),
			workspace_id, is_course_admin, access_expires_at FROM login_accounts WHERE user_id::text = $1`,
			userID,
		).Scan(&active, &workspaceID, &courseAdmin, &accessExpiry)

		if errors.Is(err, pgx.ErrNoRows) || (err == nil && !active) {
			writeError(w, http.StatusUnauthorized, "account is inactive, expired, or no longer exists")
			return
		}

		if err != nil {
			writeError(w, http.StatusInternalServerError, "could not verify session")
			return
		}

		ctx := context.WithValue(database.WithWorkspace(r.Context(), workspaceID), userIDKey, userID)
		ctx = context.WithValue(ctx, courseAdminKey, courseAdmin)
		ctx = context.WithValue(ctx, accessExpiryKey, accessExpiry)

		next(w, r.WithContext(ctx))
	}
}

// RequireStaff requires an authenticated user who has at least one role.
// New workspace owners receive all roles on signup; legacy staff retain their
// assigned roles. Both are confined to the authenticated workspace.
func (h *Handler) RequireStaff(next http.HandlerFunc) http.HandlerFunc {
	return h.RequireAuth(func(w http.ResponseWriter, r *http.Request) {
		userID, _ := r.Context().Value(userIDKey).(string)

		var hasRole bool

		err := h.scoped.QueryRow(
			r.Context(),
			`SELECT EXISTS (SELECT 1 FROM user_roles WHERE user_id::text = $1)`,
			userID,
		).Scan(&hasRole)

		if err != nil {
			writeError(w, http.StatusInternalServerError, "could not verify user role")
			return
		}

		if !hasRole {
			writeError(w, http.StatusForbidden, "your account has no role yet; ask a practice administrator to assign one")
			return
		}

		next(w, r)
	})
}

// RequireSelfOrAnyRole lets a user act on their own record (the {param} path
// value is their id) and otherwise requires one of the roles.
func (h *Handler) RequireSelfOrAnyRole(next http.HandlerFunc, param string, roleKeys ...string) http.HandlerFunc {
	withRole := h.RequireAnyRole(next, roleKeys...)

	return h.RequireAuth(func(w http.ResponseWriter, r *http.Request) {
		userID, _ := r.Context().Value(userIDKey).(string)

		if userID != "" && strings.EqualFold(userID, r.PathValue(param)) {
			next(w, r)
			return
		}

		withRole(w, r)
	})
}
