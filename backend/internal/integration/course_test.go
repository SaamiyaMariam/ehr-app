package integration

import (
	"context"
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"net/http"
	"strings"
	"testing"
	"time"

	"ehr-backend/internal/database"
)

// Fixture-only invitations bypass the admin UI without enabling public signup.
func invitationFor(t testing.TB, email string, days int) string {
	t.Helper()
	needDB(t)
	raw := make([]byte, 32)
	if _, err := rand.Read(raw); err != nil {
		t.Fatal(err)
	}
	token := base64.RawURLEncoding.EncodeToString(raw)
	hash := sha256.Sum256([]byte(token))
	if _, err := pool.Exec(context.Background(), `INSERT INTO course_invitations(email,token_hash,access_days) VALUES($1,$2,$3)`, strings.ToLower(email), hex.EncodeToString(hash[:]), days); err != nil {
		t.Fatal(err)
	}
	return token
}

func TestDeleteStudentAllowsFreshSignupWithoutReusingOldWorkspace(t *testing.T) {
	admin := courseAdminUser(t)
	invite, body := inviteStudent(t, admin, 7)
	first := (client{}).post(t, "/api/auth/signup", body).mustStatus(t, http.StatusCreated)
	student := client{token: first.Str("token"), userID: first.Str("user.id")}
	patient := student.post(t, "/api/patients", map[string]any{"first_name": "Old", "last_name": "Training"}).mustStatus(t, http.StatusCreated).Str("id")
	path := "/api/course/students/" + student.userID
	student.do(t, http.MethodDelete, path, nil).mustStatus(t, http.StatusForbidden)
	admin.do(t, http.MethodDelete, "/api/course/students/"+admin.userID, nil).mustStatus(t, http.StatusNotFound)
	admin.do(t, http.MethodDelete, path, nil).mustStatus(t, http.StatusOK)
	student.get(t, "/api/auth/me").mustStatus(t, http.StatusUnauthorized)
	(client{}).post(t, "/api/auth/login", map[string]any{"email": body["email"], "password": body["password"]}).mustStatus(t, http.StatusUnauthorized)
	(client{}).post(t, "/api/auth/invitations/resolve", map[string]any{"token": body["invitation_token"]}).mustStatus(t, http.StatusForbidden)
	var accepted bool
	if err := pool.QueryRow(context.Background(), `SELECT accepted_at IS NOT NULL AND accepted_by IS NULL FROM course_invitations WHERE id=$1`, invite.Str("invitation.id")).Scan(&accepted); err != nil || !accepted {
		t.Fatalf("lost consumed invitation history: %v", err)
	}
	newInvite := admin.post(t, "/api/course/invitations", map[string]any{"email": body["email"], "access_days": 30}).mustStatus(t, http.StatusCreated)
	body["invitation_token"] = strings.TrimPrefix(newInvite.Str("signup_path"), "/signup#invite=")
	second := (client{}).post(t, "/api/auth/signup", body).mustStatus(t, http.StatusCreated)
	if first.Str("user.id") == second.Str("user.id") || first.Str("user.workspace_id") == second.Str("user.workspace_id") {
		t.Fatal("new signup reused old identity or workspace")
	}
	newStudent := client{token: second.Str("token"), userID: second.Str("user.id")}
	newStudent.get(t, "/api/patients/"+patient).mustStatus(t, http.StatusNotFound)
	var preserved bool
	if err := pool.QueryRow(context.Background(), `SELECT EXISTS(SELECT 1 FROM patients WHERE id=$1)`, patient).Scan(&preserved); err != nil || !preserved {
		t.Fatal("old training data was deleted")
	}
}

func courseAdminUser(t testing.TB) client {
	t.Helper()
	c := newUser(t, "practice_administrator")
	grantCourseAdmin(t, c)
	return c
}

func grantCourseAdmin(t testing.TB, c client) {
	t.Helper()
	if _, err := pool.Exec(context.Background(), `UPDATE login_accounts SET is_course_admin=TRUE WHERE user_id=$1`, c.userID); err != nil {
		t.Fatal(err)
	}
}

func TestStudentsCannotAccessUserManagementEvenWithEveryPracticeRole(t *testing.T) {
	student, _ := signupWorkspace(t)
	student.get(t, "/api/auth/me/roles").mustStatus(t, http.StatusOK)
	for _, path := range []string{"/api/users", "/api/users/" + student.userID, "/api/users/" + student.userID + "/roles", "/api/roles"} {
		student.get(t, path).mustStatus(t, http.StatusForbidden)
	}
	student.post(t, "/api/users", map[string]any{}).mustStatus(t, http.StatusForbidden)
	student.put(t, "/api/users/"+student.userID, map[string]any{"is_course_admin": true}).mustStatus(t, http.StatusForbidden)
	student.put(t, "/api/users/"+student.userID+"/roles", map[string]any{"roles": []string{"practice_administrator"}}).mustStatus(t, http.StatusForbidden)
	student.get(t, "/api/clinicians").mustStatus(t, http.StatusOK)
	grantCourseAdmin(t, student)
	student.get(t, "/api/users").mustStatus(t, http.StatusOK)
	student.get(t, "/api/users/"+student.userID).mustStatus(t, http.StatusOK)
	student.get(t, "/api/users/"+student.userID+"/roles").mustStatus(t, http.StatusOK)
}

func inviteStudent(t testing.TB, admin client, days int) (response, map[string]any) {
	t.Helper()
	name := unique("invited")
	invite := admin.post(t, "/api/course/invitations", map[string]any{"email": name + "@example.test", "access_days": days}).mustStatus(t, http.StatusCreated)
	body := map[string]any{"first_name": "Invited", "last_name": "Student", "username": name,
		"email": name + "@example.test", "password": "correct-horse-battery",
		"invitation_token": strings.TrimPrefix(invite.Str("signup_path"), "/signup#invite=")}
	return invite, body
}

func TestCourseSignupRequiresBoundUnusedInvitation(t *testing.T) {
	admin := courseAdminUser(t)
	invite, body := inviteStudent(t, admin, 7)
	token := body["invitation_token"].(string)
	(client{}).post(t, "/api/auth/invitations/resolve", map[string]string{"token": token}).mustStatus(t, http.StatusOK)
	before := body["email"]
	for _, bad := range []string{"different@example.test", "invited+alias@example.test"} {
		body["email"] = bad
		(client{}).post(t, "/api/auth/signup", body).mustStatus(t, http.StatusForbidden)
	}
	body["email"] = before
	body["invitation_token"] = ""
	(client{}).post(t, "/api/auth/signup", body).mustStatus(t, http.StatusForbidden)
	body["invitation_token"] = strings.Repeat("x", 43)
	(client{}).post(t, "/api/auth/signup", body).mustStatus(t, http.StatusForbidden)
	body["invitation_token"] = token
	body["email"] = strings.ToUpper(before.(string))
	body["is_course_admin"] = true // Browser input must not grant platform access.
	res := (client{}).post(t, "/api/auth/signup", body).mustStatus(t, http.StatusCreated)
	student := client{token: res.Str("token"), userID: res.Str("user.id")}
	if res.Bool("user.is_course_admin") {
		t.Fatal("student granted course administration")
	}
	expires, err := time.Parse(time.RFC3339Nano, res.Str("user.access_expires_at"))
	if err != nil || time.Until(expires) < 7*24*time.Hour-time.Minute || time.Until(expires) > 7*24*time.Hour+time.Minute {
		t.Fatalf("invalid access deadline: %s", res.Raw)
	}
	student.get(t, "/api/patients").mustStatus(t, http.StatusOK)
	student.get(t, "/api/course/invitations").mustStatus(t, http.StatusForbidden)
	(client{}).post(t, "/api/auth/invitations/resolve", map[string]string{"token": token}).mustStatus(t, http.StatusForbidden)
	admin.post(t, "/api/course/invitations/"+invite.Str("invitation.id")+"/regenerate", nil).mustStatus(t, http.StatusNotFound)
	if list := admin.get(t, "/api/course/invitations?q="+before.(string)); list.Str("0.status") != "accepted" || strings.Contains(string(list.Raw), token) || strings.Contains(string(list.Raw), "token_hash") {
		t.Fatalf("unsafe invite listing: %s", list.Raw)
	}
	if _, err := database.NewStore(pool).Exec(database.WithWorkspace(context.Background(), res.Str("user.workspace_id")), `UPDATE login_accounts SET is_course_admin=TRUE WHERE user_id=$1`, student.userID); err == nil {
		t.Fatal("practice role can modify platform access")
	}
}

func TestCourseInvitationsRevokeExpireAndRotate(t *testing.T) {
	admin := courseAdminUser(t)
	for _, mode := range []string{"revoke", "expire", "regenerate", "replace"} {
		t.Run(mode, func(t *testing.T) {
			invite, body := inviteStudent(t, admin, 30)
			id := invite.Str("invitation.id")
			switch mode {
			case "revoke":
				admin.post(t, "/api/course/invitations/"+id+"/revoke", nil).mustStatus(t, http.StatusOK)
			case "expire":
				if _, err := pool.Exec(context.Background(), `UPDATE course_invitations SET expires_at=NOW()-INTERVAL '1 second' WHERE id=$1`, id); err != nil {
					t.Fatal(err)
				}
			case "regenerate":
				rotated := admin.post(t, "/api/course/invitations/"+id+"/regenerate", nil).mustStatus(t, http.StatusOK)
				if rotated.Str("signup_path") == invite.Str("signup_path") {
					t.Fatal("regeneration reused token")
				}
				(client{}).post(t, "/api/auth/invitations/resolve", map[string]string{"token": strings.TrimPrefix(rotated.Str("signup_path"), "/signup#invite=")}).mustStatus(t, http.StatusOK)
			case "replace":
				admin.post(t, "/api/course/invitations", map[string]any{"email": body["email"], "access_days": 7}).mustStatus(t, http.StatusCreated)
			}
			(client{}).post(t, "/api/auth/signup", body).mustStatus(t, http.StatusForbidden)
		})
	}
	for _, days := range []int{0, -1, 3651} {
		admin.post(t, "/api/course/invitations", map[string]any{"email": "valid@example.test", "access_days": days}).mustStatus(t, http.StatusBadRequest)
	}
	for _, email := range []string{"not-an-email", "Name <person@example.test>", "x@example.test\r\nBcc: other@example.test"} {
		admin.post(t, "/api/course/invitations", map[string]any{"email": email, "access_days": 7}).mustStatus(t, http.StatusBadRequest)
	}
}

func TestCourseExpiryAndDisableInvalidateExistingSessions(t *testing.T) {
	admin := courseAdminUser(t)
	_, body := inviteStudent(t, admin, 30)
	res := (client{}).post(t, "/api/auth/signup", body).mustStatus(t, http.StatusCreated)
	student := client{token: res.Str("token"), userID: res.Str("user.id")}
	student.get(t, "/api/auth/me").mustStatus(t, http.StatusOK)
	student.do(t, http.MethodPatch, "/api/course/students/"+student.userID, map[string]any{"access_days": 3650}).mustStatus(t, http.StatusForbidden)
	path := "/api/course/students/" + student.userID
	admin.do(t, http.MethodPatch, path, map[string]any{"access_expires_at": time.Now().Add(-time.Second)}).mustStatus(t, http.StatusOK)
	student.get(t, "/api/auth/me").mustStatus(t, http.StatusUnauthorized)
	student.get(t, "/api/patients").mustStatus(t, http.StatusUnauthorized)
	login := map[string]any{"email": body["email"], "password": body["password"]}
	(client{}).post(t, "/api/auth/login", login).mustStatus(t, http.StatusUnauthorized)
	if list := admin.get(t, "/api/course/students?q="+body["email"].(string)); list.Str("0.status") != "expired" {
		t.Fatalf("expired student status: %s", list.Raw)
	}
	admin.do(t, http.MethodPatch, path, map[string]any{"access_days": 30}).mustStatus(t, http.StatusOK)
	student.get(t, "/api/auth/me").mustStatus(t, http.StatusOK)
	(client{}).post(t, "/api/auth/login", login).mustStatus(t, http.StatusOK)
	admin.do(t, http.MethodPatch, path, map[string]any{"disabled": true}).mustStatus(t, http.StatusOK)
	student.get(t, "/api/patients").mustStatus(t, http.StatusUnauthorized)
	(client{}).post(t, "/api/auth/login", login).mustStatus(t, http.StatusUnauthorized)
	admin.do(t, http.MethodPatch, path, map[string]any{"disabled": false}).mustStatus(t, http.StatusOK)
	student.get(t, "/api/patients").mustStatus(t, http.StatusOK)
	admin.do(t, http.MethodPatch, path, map[string]any{"is_course_admin": true}).mustStatus(t, http.StatusBadRequest)
	admin.do(t, http.MethodPatch, "/api/course/students/"+admin.userID, map[string]any{"disabled": true}).mustStatus(t, http.StatusNotFound)
}
