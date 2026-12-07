package integration

import (
	"context"
	"errors"
	"net/http"
	"strings"
	"sync"
	"testing"

	"github.com/golang-jwt/jwt/v5"

	"ehr-backend/internal/database"
)

func signupWorkspace(t testing.TB) (client, response) {
	t.Helper()
	needDB(t)
	name := unique("learner")
	res := (client{}).post(t, "/api/auth/signup", map[string]any{
		"first_name": "Learner", "last_name": name, "username": name,
		"email": name + "@example.test", "password": "correct-horse-battery",
		"invitation_token": invitationFor(t, name+"@example.test", 30),
	}).mustStatus(t, http.StatusCreated)
	return client{token: res.Str("token"), userID: res.Str("user.id")}, res
}

func privateFixture(t testing.TB) *fixture {
	t.Helper()
	owner, _ := signupWorkspace(t)
	f := &fixture{t: t, biller: owner, clinician: owner, dos: daysAgo(20)}
	f.payerName = unique("Private Payer ")
	f.payerID = f.newPayer(f.payerName)
	f.serviceID = f.newServiceCode("100.00")
	f.patientID = f.newPatient()
	f.policyID = f.newPolicy(f.patientID, f.payerID, "primary")
	return f
}

func TestWorkspaceSignupProvisionsEmptyPracticeWithEveryRole(t *testing.T) {
	a, signed := signupWorkspace(t)
	b, other := signupWorkspace(t)
	workspaceID := signed.Str("user.workspace_id")
	if workspaceID == "" || workspaceID == other.Str("user.workspace_id") {
		t.Fatal("signups must receive distinct workspaces")
	}
	me := a.get(t, "/api/auth/me").mustStatus(t, http.StatusOK)
	if me.Str("workspace_id") != workspaceID || me.Str("workspace_name") == "" {
		t.Fatalf("session lost workspace: %s", me.Raw)
	}
	if roles := a.get(t, "/api/auth/me/roles").mustStatus(t, http.StatusOK); roles.Len("") != 7 {
		t.Fatalf("owner does not have all seven roles: %s", roles.Raw)
	}
	for _, path := range []string{"/api/patients", "/api/payers", "/api/service-codes", "/api/clinicians"} {
		res := a.get(t, path).mustStatus(t, http.StatusOK)
		want := 0
		if path == "/api/clinicians" {
			want = 1
		} // The owner holds the clinician role.
		if res.Len("") != want {
			t.Fatalf("new practice is not empty at %s: %s", path, res.Raw)
		}
	}
	a.get(t, "/api/users").mustStatus(t, http.StatusForbidden)
	for _, path := range []string{"/api/billing/settings", "/api/billing/practice-profile", "/api/billing/dashboard"} {
		a.get(t, path).mustStatus(t, http.StatusOK)
	}
	a.put(t, "/api/billing/settings", map[string]any{
		"default_in_network_billing_method": "external", "default_out_of_network_billing_method": "external",
	}).mustStatus(t, http.StatusOK)
	if got := b.get(t, "/api/billing/settings").Str("default_in_network_billing_method"); got != "electronic" {
		t.Fatalf("settings leaked: %s", got)
	}
	a.put(t, "/api/billing/practice-profile", map[string]any{
		"practice_name": "Private A", "tax_id_type": "ein",
	}).mustStatus(t, http.StatusOK)
	if got := b.get(t, "/api/billing/practice-profile").Str("practice_name"); got != "" {
		t.Fatalf("profile leaked: %s", got)
	}
	a.put(t, "/api/users/"+a.userID+"/roles", map[string]any{"roles": []string{"practice_administrator"}}).mustStatus(t, http.StatusForbidden)
	// A login returns the same practice and persisted changes.
	login := (client{}).post(t, "/api/auth/login", map[string]string{
		"email": strings.ToUpper(me.Str("email")), "password": "correct-horse-battery",
	}).mustStatus(t, http.StatusOK)
	if login.Str("user.workspace_id") != workspaceID {
		t.Fatal("login created or switched workspace")
	}
	client{token: login.Str("token")}.get(t, "/api/billing/practice-profile").mustStatus(t, http.StatusOK)
}

func TestWorkspaceEmployeeRecordsAreLocalAndDoNotCreateLogins(t *testing.T) {
	a, _ := signupWorkspace(t)
	b, _ := signupWorkspace(t)
	grantCourseAdmin(t, a)
	grantCourseAdmin(t, b)
	email := unique("fictional") + "@example.test"
	body := map[string]any{"first_name": "Fictional", "last_name": "Clinician", "username": "training_clinician", "email": email, "password": "employee-password"}
	first := a.post(t, "/api/users", body).mustStatus(t, http.StatusCreated).Str("id")
	b.post(t, "/api/users", body).mustStatus(t, http.StatusCreated)
	a.put(t, "/api/users/"+first+"/roles", map[string]any{"roles": []string{"clinician"}}).mustStatus(t, http.StatusOK)
	(client{}).post(t, "/api/auth/login", map[string]any{"email": email, "password": "employee-password"}).mustStatus(t, http.StatusUnauthorized)
	b.get(t, "/api/users/"+first).mustStatus(t, http.StatusNotFound)
	b.get(t, "/api/users/"+first+"/roles").mustStatus(t, http.StatusNotFound)
	b.put(t, "/api/users/"+first+"/roles", map[string]any{"roles": []string{"practice_administrator"}}).mustStatus(t, http.StatusNotFound)
	// A training employee's fictional address does not reserve a real signup.
	name := unique("reallearner")
	(client{}).post(t, "/api/auth/signup", map[string]any{
		"first_name": "Real", "last_name": "Learner", "username": name, "email": email, "password": "correct-horse-battery",
		"invitation_token": invitationFor(t, email, 30),
	}).mustStatus(t, http.StatusCreated)
}

func TestWorkspaceRecordsReportsAndDocumentsStayPrivate(t *testing.T) {
	a := prepareClaimFixture(t, privateFixture(t))
	b := privateFixture(t)
	charge := a.charge(1, "20.00", "")
	authID := a.authorization(5)
	claim := a.biller.post(t, "/api/claims", map[string]any{"charge_ids": []string{charge}}).mustStatus(t, http.StatusCreated)
	a.biller.post(t, "/api/claims/"+claim.Str("id")+"/mark-external", map[string]any{}).mustStatus(t, http.StatusOK)
	pay := a.biller.post(t, "/api/patients/"+a.patientID+"/payments", map[string]any{
		"amount": "5.00", "payment_date": a.dos, "method": "cash", "auto_allocate": true, "idempotency_key": newKey(),
	}).mustStatus(t, http.StatusCreated).Str("payment.id")
	statement := a.openStatement(a.patientID).mustStatus(t, http.StatusCreated)
	remit := a.biller.post(t, "/api/insurance-payments", payment(a.payerID, "30.00",
		line(claim.Str("id"), claim.Str("lines.0.id"), "30.00", nil))).mustStatus(t, http.StatusCreated)
	// Direct IDs, nested URLs and document bytes all use the same boundary.
	for _, path := range []string{
		"/api/patients/" + a.patientID, "/api/payers/" + a.payerID, "/api/service-codes/" + a.serviceID,
		"/api/insurance-policies/" + a.policyID, "/api/prior-authorizations/" + authID,
		"/api/charges/" + charge, "/api/charges/" + charge + "/ledger", "/api/claims/" + claim.Str("id"),
		"/api/patient-payments/" + pay, "/api/insurance-payments/" + remit.Str("payment.id"),
		"/api/statements/" + statement.Str("id"), "/api/statements/" + statement.Str("id") + "/pdf",
		"/api/patients/" + a.patientID + "/billing-summary", "/api/patients/" + a.patientID + "/ledger",
	} {
		b.biller.get(t, path).mustStatus(t, http.StatusNotFound)
	}
	for _, path := range []string{
		"/api/patients", "/api/payers", "/api/service-codes", "/api/claims", "/api/claim-history",
		"/api/billing/dashboard", "/api/billing/transactions", "/api/billing/transactions/export",
		"/api/patient-payments", "/api/insurance-payments", "/api/billing/outstanding-insurance",
		"/api/billing/statements", "/api/billing/statement-candidates", "/api/billing/reports/insurance-aging",
		"/api/billing/reports/patient-aging", "/api/billing/reports/collections?from=" + daysAgo(60) + "&to=" + daysAgo(0),
	} {
		res := b.biller.get(t, path).mustStatus(t, http.StatusOK)
		for _, marker := range []string{a.patientID, a.payerID, claim.Str("id"), statement.Str("id"), a.payerName} {
			if strings.Contains(string(res.Raw), marker) {
				t.Fatalf("%s leaked %s", path, marker)
			}
		}
	}
	if got := b.biller.get(t, "/api/billing/dashboard").Str("patient_balance"); got != "0.00" {
		t.Fatalf("balance leaked: %s", got)
	}
	if got := a.biller.get(t, "/api/billing/dashboard").Str("patient_balance"); got != "15.00" {
		t.Fatalf("own balance missing: %s", got)
	}
	// Writes cannot target another workspace or link its foreign keys.
	b.biller.put(t, "/api/patients/"+a.patientID, map[string]any{"first_name": "Attack", "last_name": "Changed"}).mustStatus(t, http.StatusNotFound)
	b.biller.post(t, "/api/patients/"+b.patientID+"/insurance-policies", map[string]any{"payer_id": a.payerID, "priority": "secondary"}).mustStatus(t, http.StatusBadRequest)
	b.biller.post(t, "/api/patients", map[string]any{"first_name": "Attack", "last_name": "Linked", "assigned_clinician_id": a.clinician.userID}).mustStatus(t, http.StatusBadRequest)
	b.biller.post(t, "/api/charges/"+charge+"/void", map[string]any{"reason": "Attack"}).mustStatus(t, http.StatusNotFound)
	b.biller.post(t, "/api/claims", map[string]any{"charge_ids": []string{charge}}).mustStatus(t, http.StatusBadRequest)
	a.biller.get(t, "/api/statements/"+statement.Str("id")+"/pdf").mustStatus(t, http.StatusOK)
	assertReconciled(t)
}

func TestWorkspaceDatabaseBoundaryRejectsMissingContextAndCrossReferences(t *testing.T) {
	a := privateFixture(t)
	b := privateFixture(t)
	workspace := a.biller.get(t, "/api/auth/me").Str("workspace_id")
	store := database.NewStore(pool)
	if err := store.QueryRow(context.Background(), `SELECT COUNT(*) FROM patients`).Scan(new(int)); !errors.Is(err, database.ErrWorkspaceRequired) {
		t.Fatalf("unscoped query did not fail closed: %v", err)
	}
	ctx := database.WithWorkspace(context.Background(), workspace)
	var role string
	var bypass bool
	if err := store.QueryRow(ctx, `SELECT current_user, rolsuper OR rolbypassrls FROM pg_roles WHERE rolname = current_user`).Scan(&role, &bypass); err != nil {
		t.Fatal(err)
	}
	if role != "ehr_workspace_app" || bypass {
		t.Fatalf("unsafe database role %s, bypass=%v", role, bypass)
	}
	if _, err := store.Exec(ctx, `INSERT INTO patients (first_name, last_name, assigned_clinician_id) VALUES ('X','Y',$1)`, b.clinician.userID); err == nil {
		t.Fatal("database accepted a cross-workspace foreign key")
	}
	if _, err := store.Exec(ctx, `INSERT INTO patients (workspace_id, first_name, last_name) VALUES ($1,'X','Y')`,
		b.biller.get(t, "/api/auth/me").Str("workspace_id")); err == nil {
		t.Fatal("database accepted a foreign workspace")
	}
	rows, err := store.Query(ctx, `SELECT * FROM login_accounts`)
	if err == nil {
		for rows.Next() {
		}
		err = rows.Err()
		rows.Close()
	}
	if err == nil {
		t.Fatal("data role can read login credentials")
	}
	// Verify every business table and aggregate view is covered.
	var missing int
	if err := pool.QueryRow(context.Background(), `SELECT COUNT(*) FROM pg_tables WHERE schemaname = current_schema()
		AND tablename NOT IN ('roles','login_accounts') AND NOT rowsecurity`).Scan(&missing); err != nil {
		t.Fatal(err)
	}
	if missing != 0 {
		t.Fatalf("%d tables are not protected by RLS", missing)
	}
	if err := pool.QueryRow(context.Background(), `SELECT COUNT(*) FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
		WHERE n.nspname=current_schema() AND c.relkind='v' AND NOT COALESCE(c.reloptions @> ARRAY['security_invoker=true'],false)`).Scan(&missing); err != nil {
		t.Fatal(err)
	}
	if missing != 0 {
		t.Fatalf("%d views bypass caller row security", missing)
	}
}

func TestWorkspaceConcurrentRequestsAndSpoofedIDsCannotSwitchPractice(t *testing.T) {
	a, signed := signupWorkspace(t)
	b, other := signupWorkspace(t)
	body := map[string]any{"first_name": "Own", "last_name": "Patient", "account_number": "SAME-ACCOUNT", "workspace_id": other.Str("user.workspace_id")}
	patient := a.post(t, "/api/patients", body).mustStatus(t, http.StatusCreated).Str("id")
	b.post(t, "/api/patients", body).mustStatus(t, http.StatusCreated)
	// Even a signed token's extra workspace field is ignored; the account in
	// the database is authoritative. Client request fields are ignored too.
	claims := jwt.MapClaims{"sub": a.userID, "exp": float64(4102444800), "workspace_id": other.Str("user.workspace_id")}
	token, err := jwt.NewWithClaims(jwt.SigningMethodHS256, claims).SignedString([]byte(testJWTSecret))
	if err != nil {
		t.Fatal(err)
	}
	if got := (client{token: token}).get(t, "/api/auth/me").Str("workspace_id"); got != signed.Str("user.workspace_id") {
		t.Fatal("token selected another workspace")
	}
	var wg sync.WaitGroup
	for i := 0; i < 32; i++ {
		wg.Add(1)
		go func(i int) {
			defer wg.Done()
			c := a
			if i%2 != 0 {
				c = b
			}
			res := c.get(t, "/api/patients").mustStatus(t, http.StatusOK)
			if res.Len("") != 1 {
				t.Errorf("pooled request %d mixed patient lists: %s", i, res.Raw)
			}
			if (res.Str("0.id") == patient) != (i%2 == 0) {
				t.Errorf("pooled request %d crossed workspaces", i)
			}
		}(i)
	}
	wg.Wait()
	// A failed write must not leave its role/workspace on the pooled session.
	store := database.NewStore(pool)
	ctx := database.WithWorkspace(context.Background(), signed.Str("user.workspace_id"))
	_, _ = store.Exec(ctx, `INSERT INTO patients (last_name) VALUES (NULL)`)
	var current string
	if err := pool.QueryRow(context.Background(), `SELECT current_user`).Scan(&current); err != nil {
		t.Fatal(err)
	}
	if current == "ehr_workspace_app" {
		t.Fatal("restricted role leaked into the pool")
	}
}

func TestWorkspaceOwnerProfileEditsKeepEmailLoginInSync(t *testing.T) {
	a, signed := signupWorkspace(t)
	b, other := signupWorkspace(t)
	grantCourseAdmin(t, a)
	grantCourseAdmin(t, b)
	email := unique("changed") + "@example.test"
	profile := map[string]any{"first_name": "Changed", "last_name": "Owner", "username": unique("changed"), "email": email}
	a.put(t, "/api/users/"+a.userID, profile).mustStatus(t, http.StatusOK)
	(client{}).post(t, "/api/auth/login", map[string]string{
		"email": signed.Str("user.email"), "password": "correct-horse-battery",
	}).mustStatus(t, http.StatusUnauthorized)
	login := (client{}).post(t, "/api/auth/login", map[string]string{
		"email": email, "password": "correct-horse-battery",
	}).mustStatus(t, http.StatusOK)
	if login.Str("user.workspace_id") != signed.Str("user.workspace_id") {
		t.Fatal("profile edit changed the workspace")
	}
	// Global login collisions roll back both the employee/profile record and
	// the synchronized credential entry.
	profile["email"] = other.Str("user.email")
	res := a.put(t, "/api/users/"+a.userID, profile)
	if res.Status < 400 || res.Status >= 500 {
		t.Fatalf("duplicate email edit: %d %s", res.Status, res.Raw)
	}
	if got := a.get(t, "/api/auth/me").Str("email"); got != email {
		t.Fatalf("failed edit was partially saved: %s", got)
	}
	b.get(t, "/api/users/"+a.userID).mustStatus(t, http.StatusNotFound)
}

func TestWorkspaceConcurrentDuplicateSignupDoesNotLeaveOrphans(t *testing.T) {
	needDB(t)
	ctx := context.Background()
	var before int
	if err := pool.QueryRow(ctx, `SELECT COUNT(*) FROM workspaces`).Scan(&before); err != nil {
		t.Fatal(err)
	}
	name := unique("duplicate")
	body := map[string]string{"first_name": "Duplicate", "last_name": "Owner", "username": name,
		"email": name + "@example.test", "password": "correct-horse-battery", "invitation_token": invitationFor(t, name+"@example.test", 30)}
	results := make(chan response, 2)
	for i := 0; i < 2; i++ {
		go func() { results <- (client{}).post(t, "/api/auth/signup", body) }()
	}
	first, second := <-results, <-results
	rejected := func(code int) bool { return code == http.StatusConflict || code == http.StatusForbidden }
	if !((first.Status == http.StatusCreated && rejected(second.Status)) ||
		(rejected(first.Status) && second.Status == http.StatusCreated)) {
		t.Fatalf("duplicate signup: %d %s / %d %s", first.Status, first.Raw, second.Status, second.Raw)
	}
	var after int
	if err := pool.QueryRow(ctx, `SELECT COUNT(*) FROM workspaces`).Scan(&after); err != nil {
		t.Fatal(err)
	}
	if after != before+1 {
		t.Fatalf("duplicate signup left an orphan workspace: before %d after %d", before, after)
	}
}
