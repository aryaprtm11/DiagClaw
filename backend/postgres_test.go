package main

import (
	"context"
	"crypto/rand"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"net/url"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"testing/fstest"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/stdlib"
)

func TestPostgresMigrationAndPersistence(t *testing.T) {
	dsn := postgresTestURL(t)
	directory := t.TempDir()
	legacy := testHandler(t, directory, false, fstest.MapFS{})
	owner := registerTestUser(t, legacy)
	expect := func(result *httptest.ResponseRecorder, status int, fragment string) {
		t.Helper()
		if result.Code != status || !strings.Contains(result.Body.String(), fragment) {
			t.Fatalf("expected %d containing %q, got %d %s", status, fragment, result.Code, result.Body)
		}
	}
	createRoom := func(handler http.Handler, name string) (string, map[string]string) {
		t.Helper()
		result := request(handler, http.MethodPost, collaborationPath, "", map[string]any{"diagram": fixture(name)}, owner)
		expect(result, http.StatusCreated, "invite")
		var access map[string]string
		if err := json.Unmarshal(result.Body.Bytes(), &access); err != nil {
			t.Fatal(err)
		}
		return collaborationPath + "/" + access["id"], access
	}
	room, legacyInvite := createRoom(legacy, "Legacy shared board")
	const snapshot = storagePath + "/architecture"
	publish := func(handler http.Handler, revision int, name string) *httptest.ResponseRecorder {
		return request(handler, http.MethodPut, snapshot, testToken, map[string]any{
			"revision": revision, "diagram": fixture(name),
		}, owner)
	}
	expect(publish(legacy, 0, "Original snapshot"), http.StatusCreated, "")
	expect(publish(legacy, 1, "Legacy snapshot"), http.StatusOK, "")

	open := func() (*postgresStore, http.Handler) {
		t.Helper()
		database, err := openPostgres(t.Context(), dsn, directory)
		if err != nil {
			t.Fatal(err)
		}
		t.Cleanup(func() { database.Close() })
		store := newStorage(directory, testToken)
		store.database = database
		auth, err := newAuthentication("", false, database)
		if err != nil {
			t.Fatal(err)
		}
		return database, newHandler(store, auth, fstest.MapFS{})
	}
	database, handler := open()
	expect(request(handler, http.MethodGet, "/api/auth/session", "", nil, owner), http.StatusOK, "owner@example.com")
	expect(request(handler, http.MethodPost, "/api/auth/register", "", testCredentials), http.StatusConflict, "")
	expect(request(handler, http.MethodGet, snapshot+"/history/1", testToken, nil, owner), http.StatusOK, "Original snapshot")
	expect(publish(handler, 2, "PostgreSQL snapshot"), http.StatusOK, `"revision":3`)

	guestCredentials := map[string]string{"name": "Guest", "email": "guest@example.com", "password": "x"}
	registration := request(handler, http.MethodPost, "/api/auth/register", "", guestCredentials)
	expect(registration, http.StatusCreated, "guest@example.com")
	guest := registration.Result().Cookies()[0]
	var session sessionView
	if err := json.Unmarshal(registration.Body.Bytes(), &session); err != nil {
		t.Fatal(err)
	}
	expect(request(handler, http.MethodGet, room, "", nil, guest), http.StatusForbidden, "")
	staleRoom, generation, err := database.readRoom(t.Context(), legacyInvite["id"])
	if err != nil {
		t.Fatal(err)
	}
	expect(request(handler, http.MethodPost, room+"/join", "", legacyInvite, guest), http.StatusOK, "Legacy shared board")
	expect(request(handler, http.MethodGet, collaborationPath, "", nil, guest), http.StatusOK, `"canEdit":false`)
	expect(request(handler, http.MethodPost, room+"/access", "", map[string]string{"userId": session.User.ID, "role": "edit"}, owner), http.StatusOK, `"role":"edit"`)
	// A concurrent update must detect membership changes even before the board revision advances.
	if saved, err := database.writeRoom(t.Context(), staleRoom, generation); err != nil || saved {
		t.Fatalf("stale room write returned saved=%t, err=%v", saved, err)
	}
	edit := map[string]any{"clientId": "guest-tab", "sequence": 1, "changes": []map[string]any{
		{"kind": "diagram", "action": "patch", "values": map[string]string{"name": "Edited on PostgreSQL"}},
	}}
	expect(request(handler, http.MethodPost, room+"/changes", "", edit, guest), http.StatusOK, `"revision":1`)
	created, invite := createRoom(handler, "New PostgreSQL board")
	expect(request(handler, http.MethodPost, created+"/invite", "", nil, owner), http.StatusOK, "invite")
	expect(request(handler, http.MethodPost, created+"/join", "", invite, guest), http.StatusForbidden, "")
	expect(request(handler, http.MethodPost, "/api/auth/logout", "", nil, owner), http.StatusOK, "")

	if err := os.WriteFile(filepath.Join(directory, "broken.json"), []byte("{"), 0o600); err != nil {
		t.Fatal(err)
	}
	_, restarted := open()
	expect(request(restarted, http.MethodGet, "/api/auth/session", "", nil, owner), http.StatusUnauthorized, "")
	relogin := request(restarted, http.MethodPost, "/api/auth/login", "", testCredentials)
	expect(relogin, http.StatusOK, "owner@example.com")
	owner = relogin.Result().Cookies()[0]
	expect(request(restarted, http.MethodGet, storagePath, testToken, nil, owner), http.StatusOK, "PostgreSQL snapshot")
	expect(publish(restarted, 2, "Stale snapshot"), http.StatusConflict, "")
	expect(request(restarted, http.MethodGet, collaborationPath, "", nil, guest), http.StatusOK, "Edited on PostgreSQL")
	expect(request(restarted, http.MethodPost, room+"/changes", "", edit, guest), http.StatusOK, `"revision":1`)
	expect(request(restarted, http.MethodGet, created, "", nil, owner), http.StatusOK, "New PostgreSQL board")
}

func postgresTestURL(t *testing.T) string {
	t.Helper()
	dsn := os.Getenv("DIAGCLAW_TEST_DATABASE_URL")
	if dsn == "" {
		t.Skip("set DIAGCLAW_TEST_DATABASE_URL to run the PostgreSQL integration test")
	}
	config, err := pgx.ParseConfig(dsn)
	if err != nil {
		t.Fatal("invalid PostgreSQL test URL")
	}
	admin := stdlib.OpenDB(*config)
	t.Cleanup(func() { admin.Close() })
	schema := "diagclaw_test_" + strings.ToLower(rand.Text())
	identifier := pgx.Identifier{schema}.Sanitize()
	if _, err := admin.ExecContext(t.Context(), "CREATE SCHEMA "+identifier); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		if _, err := admin.ExecContext(context.Background(), "DROP SCHEMA "+identifier+" CASCADE"); err != nil {
			t.Error(err)
		}
	})
	testURL, err := url.Parse(dsn)
	if err != nil {
		t.Fatal("invalid PostgreSQL test URL")
	}
	options := testURL.Query()
	options.Set("search_path", schema)
	testURL.RawQuery = options.Encode()
	return testURL.String()
}
