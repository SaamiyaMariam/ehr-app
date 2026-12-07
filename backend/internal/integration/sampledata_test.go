package integration

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"testing"

	"ehr-backend/internal/auth"
	"ehr-backend/internal/database"
	"ehr-backend/internal/sampledata"
)

func signupWithSamples(t *testing.T) (client, response) {
	t.Helper()
	needDB(t)
	t.Setenv("SEED_SAMPLE_DATA_ON_SIGNUP", "true")
	name := unique("samples")
	body, err := json.Marshal(map[string]string{
		"first_name": "Sample", "last_name": "Owner", "username": name,
		"email": name + "@example.test", "password": "correct-horse-battery",
		"invitation_token": invitationFor(t, name+"@example.test", 30),
	})
	if err != nil {
		t.Fatal(err)
	}
	rec := httptest.NewRecorder()
	auth.NewHandler(pool, testJWTSecret).Signup(rec, httptest.NewRequest(http.MethodPost, "/api/auth/signup", strings.NewReader(string(body))))
	res := response{Status: rec.Code, Raw: rec.Body.Bytes()}
	return client{token: res.Str("token"), userID: res.Str("user.id")}, res
}

func assertSampleCounts(t *testing.T, workspace string, patients, payers, policies int) {
	t.Helper()
	store := database.NewStore(pool)
	ctx := database.WithWorkspace(context.Background(), workspace)
	for table, want := range map[string]int{"patients": patients, "payers": payers, "insurance_policies": policies} {
		var got int
		if err := store.QueryRow(ctx, `SELECT COUNT(*) FROM `+table+` WHERE is_sample`).Scan(&got); err != nil {
			t.Fatal(err)
		}
		if got != want {
			t.Fatalf("%s: got %d samples, want %d", table, got, want)
		}
	}
}

func TestSampleSignupCreatesIndependentEditableRecords(t *testing.T) {
	a, signed := signupWithSamples(t)
	signed.mustStatus(t, http.StatusCreated)
	b, other := signupWithSamples(t)
	other.mustStatus(t, http.StatusCreated)
	workspace := signed.Str("user.workspace_id")
	assertSampleCounts(t, workspace, 15, 5, 15)
	assertSampleCounts(t, other.Str("user.workspace_id"), 15, 5, 15)
	patients := a.get(t, "/api/patients").mustStatus(t, http.StatusOK)
	if patients.Len("") != 15 {
		t.Fatalf("samples not visible: %s", patients.Raw)
	}
	id := patients.Str("0.id")
	b.get(t, "/api/patients/"+id).mustStatus(t, http.StatusNotFound)
	a.put(t, "/api/patients/"+id, map[string]any{"first_name": "Edited", "last_name": "Sample"}).mustStatus(t, http.StatusOK)
	added, err := sampledata.Seed(context.Background(), pool, workspace)
	if err != nil || added {
		t.Fatalf("retry should skip: added=%v, err=%v", added, err)
	}
	if got := a.get(t, "/api/patients/"+id).Str("first_name"); got != "Edited" {
		t.Fatalf("retry overwrote edit: %q", got)
	}
	assertSampleCounts(t, workspace, 15, 5, 15)
	var links int
	if err := pool.QueryRow(context.Background(), `SELECT COUNT(*) FROM insurance_policies i
		JOIN patients p ON p.id = i.patient_id AND p.workspace_id = i.workspace_id
		JOIN payers py ON py.id = i.payer_id AND py.workspace_id = i.workspace_id
		WHERE i.workspace_id = $1 AND i.is_sample AND p.is_sample AND py.is_sample
		AND i.priority = 'primary' AND i.is_active AND py.billing_method = 'external'`, workspace).Scan(&links); err != nil || links != 15 {
		t.Fatalf("invalid sample relationships: links=%d, err=%v", links, err)
	}
	// Deleted samples must stay deleted on later operator runs as well.
	store := database.NewStore(pool)
	ctx := database.WithWorkspace(context.Background(), workspace)
	if _, err := store.Exec(ctx, `DELETE FROM patients WHERE id = $1`, id); err != nil {
		t.Fatal(err)
	}
	if added, err := sampledata.Seed(ctx, pool, workspace); err != nil || added {
		t.Fatalf("retry after deletion: added=%v, err=%v", added, err)
	}
	assertSampleCounts(t, workspace, 14, 5, 14)
}

func TestSampleSeedExistingWorkspaceConcurrentAndPreservesRecords(t *testing.T) {
	a, signed := signupWorkspace(t)
	_, other := signupWorkspace(t)
	workspace := signed.Str("user.workspace_id")
	patient := a.post(t, "/api/patients", map[string]any{"first_name": "Existing", "last_name": "Patient"}).mustStatus(t, http.StatusCreated).Str("id")
	// Identical names/codes must not cause policies to attach to an existing payer.
	a.post(t, "/api/payers", map[string]any{"payer_name": "Sample Horizon Health", "payer_id": "SAMPLE-PAYER-01"}).mustStatus(t, http.StatusCreated)
	var wg sync.WaitGroup
	results := make(chan bool, 4)
	errors := make(chan error, 4)
	for i := 0; i < 4; i++ {
		wg.Go(func() {
			added, err := sampledata.Seed(context.Background(), pool, workspace)
			results <- added
			errors <- err
		})
	}
	wg.Wait()
	close(results)
	close(errors)
	for err := range errors {
		if err != nil {
			t.Fatal(err)
		}
	}
	added := 0
	for result := range results {
		if result {
			added++
		}
	}
	if added != 1 {
		t.Fatalf("%d runs inserted samples, want one", added)
	}
	assertSampleCounts(t, workspace, 15, 5, 15)
	assertSampleCounts(t, other.Str("user.workspace_id"), 0, 0, 0)
	if a.get(t, "/api/patients").Len("") != 16 || a.get(t, "/api/payers").Len("") != 6 {
		t.Fatal("existing records were removed or duplicated")
	}
	if got := a.get(t, "/api/patients/"+patient).Str("first_name"); got != "Existing" {
		t.Fatalf("existing patient changed: %q", got)
	}
}

func TestSampleSeedRollbackAllowsRetry(t *testing.T) {
	_, signed := signupWorkspace(t)
	workspace := signed.Str("user.workspace_id")
	ctx := context.Background()
	tx, err := pool.Begin(ctx)
	if err != nil {
		t.Fatal(err)
	}
	defer tx.Rollback(ctx)
	if added, err := sampledata.SeedTx(ctx, tx, workspace); err != nil || !added {
		t.Fatalf("seed in transaction: added=%v, err=%v", added, err)
	}
	if err := tx.Rollback(ctx); err != nil {
		t.Fatal(err)
	}
	assertSampleCounts(t, workspace, 0, 0, 0)
	if added, err := sampledata.Seed(ctx, pool, workspace); err != nil || !added {
		t.Fatalf("retry after rollback: added=%v, err=%v", added, err)
	}
	assertSampleCounts(t, workspace, 15, 5, 15)
}

func TestSampleFailureRollsBackSignup(t *testing.T) {
	needDB(t)
	ctx := context.Background()
	// Inject a seed failure in the isolated test schema only.
	if _, err := pool.Exec(ctx, `ALTER TABLE insurance_policies ADD CONSTRAINT test_reject_samples CHECK (NOT is_sample) NOT VALID`); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		if _, err := pool.Exec(ctx, `ALTER TABLE insurance_policies DROP CONSTRAINT test_reject_samples`); err != nil {
			t.Error(err)
		}
	})
	var before, after int
	if err := pool.QueryRow(ctx, `SELECT COUNT(*) FROM workspaces`).Scan(&before); err != nil {
		t.Fatal(err)
	}
	_, res := signupWithSamples(t)
	res.mustStatus(t, http.StatusInternalServerError)
	if err := pool.QueryRow(ctx, `SELECT COUNT(*) FROM workspaces`).Scan(&after); err != nil {
		t.Fatal(err)
	}
	if before != after {
		t.Fatal("failed sample signup left an orphan workspace")
	}
}
