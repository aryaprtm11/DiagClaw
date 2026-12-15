package main

import (
	"bytes"
	"io/fs"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"testing/fstest"
)

const testPassword = "sample-auth-password"

var testCredentials = map[string]string{
	"name": "Workspace Owner", "email": "OWNER@example.com", "password": testPassword,
}

func testHandler(t *testing.T, directory string, secure bool, frontend fs.FS) http.Handler {
	t.Helper()
	auth, err := newAuthentication(filepath.Join(directory, "auth", "accounts.json"), secure, nil)
	if err != nil {
		t.Fatal(err)
	}
	return newHandler(newStorage(directory, testToken), auth, frontend)
}

func registerTestUser(t *testing.T, handler http.Handler) *http.Cookie {
	t.Helper()
	response := request(handler, http.MethodPost, "/api/auth/register", "", testCredentials)
	cookies := response.Result().Cookies()
	if response.Code != http.StatusCreated || len(cookies) != 1 || cookies[0].Name != sessionCookie {
		t.Fatalf("registration: %d %s (%v)", response.Code, response.Body, cookies)
	}
	return cookies[0]
}

func TestAuthenticationLifecycle(t *testing.T) {
	directory := t.TempDir()
	handler := testHandler(t, directory, true, fstest.MapFS{})
	if response := request(handler, http.MethodGet, "/api/storage", testToken, nil); response.Code != http.StatusUnauthorized {
		t.Fatalf("storage token alone allowed access: %d", response.Code)
	}
	first := registerTestUser(t, handler)
	if !first.Secure || !first.HttpOnly || first.SameSite != http.SameSiteLaxMode || first.Path != "/" {
		t.Fatalf("unsafe cookie attributes: %s", first)
	}
	if response := request(handler, http.MethodPost, "/api/auth/register", "", testCredentials); response.Code != http.StatusConflict {
		t.Fatalf("duplicate email accepted: %d", response.Code)
	}
	onDisk, err := os.ReadFile(filepath.Join(directory, "auth", "accounts.json"))
	if err != nil {
		t.Fatal(err)
	}
	if bytes.Contains(onDisk, []byte(testPassword)) || bytes.Contains(onDisk, []byte(first.Value)) {
		t.Fatal("authentication store contains a raw password or session token")
	}

	restarted := testHandler(t, directory, true, fstest.MapFS{})
	view := request(restarted, http.MethodGet, "/api/auth/session", "", nil, first)
	if view.Code != 200 || !bytes.Contains(view.Body.Bytes(), []byte("owner@example.com")) {
		t.Fatalf("persisted session: %d %s", view.Code, view.Body)
	}
	wrong := map[string]string{"email": "owner@example.com", "password": "incorrect-password"}
	if response := request(restarted, http.MethodPost, "/api/auth/login", "", wrong); response.Code != http.StatusUnauthorized {
		t.Fatalf("incorrect password allowed: %d", response.Code)
	}
	second := request(restarted, http.MethodPost, "/api/auth/login", "", testCredentials, first)
	replacements := second.Result().Cookies()
	if second.Code != 200 || len(replacements) != 1 || replacements[0].Value == first.Value {
		t.Fatalf("session was not rotated: %d %s", second.Code, second.Body)
	}
	if view := request(restarted, http.MethodGet, "/api/auth/session", "", nil, first); view.Code != http.StatusUnauthorized {
		t.Fatalf("old session still works after rotation: %d", view.Code)
	}
	logout := request(restarted, http.MethodPost, "/api/auth/logout", "", map[string]any{}, replacements[0])
	if logout.Code != 200 || logout.Result().Cookies()[0].MaxAge >= 0 {
		t.Fatalf("logout did not clear the cookie: %d %s", logout.Code, logout.Body)
	}
	if view := request(restarted, http.MethodGet, "/api/auth/session", "", nil, replacements[0]); view.Code != http.StatusUnauthorized {
		t.Fatalf("logged-out session remained valid: %d", view.Code)
	}
}

func TestPasswordsWithoutLengthRules(t *testing.T) {
	handler := testHandler(t, t.TempDir(), false, fstest.MapFS{})
	for label, password := range map[string]string{"short": "x", "long": strings.Repeat("x", 512)} {
		details := map[string]string{"name": "Test", "email": label + "@example.com", "password": password}
		if response := request(handler, http.MethodPost, "/api/auth/register", "", details); response.Code != http.StatusCreated {
			t.Fatalf("%s password registration: %d %s", label, response.Code, response.Body)
		}
		if response := request(handler, http.MethodPost, "/api/auth/login", "", details); response.Code != http.StatusOK {
			t.Fatalf("%s password login: %d %s", label, response.Code, response.Body)
		}
	}
	empty := map[string]string{"name": "Test", "email": "empty@example.com", "password": ""}
	if response := request(handler, http.MethodPost, "/api/auth/register", "", empty); response.Code != http.StatusUnprocessableEntity {
		t.Fatalf("registration with empty password returned %d", response.Code)
	}
}

func TestBlockedCrossOriginAndRepeatedAuthRequests(t *testing.T) {
	directory := t.TempDir()
	handler := testHandler(t, directory, false, fstest.MapFS{})
	crossSite := httptest.NewRequest(http.MethodPost, "http://diagram.example/api/auth/logout", nil)
	crossSite.Header.Set("Origin", "https://other.example")
	response := httptest.NewRecorder()
	handler.ServeHTTP(response, crossSite)
	if response.Code != http.StatusForbidden {
		t.Fatalf("cross-origin auth write returned %d", response.Code)
	}

	auth, err := newAuthentication(filepath.Join(directory, "auth", "limits.json"), false, nil)
	if err != nil {
		t.Fatal(err)
	}
	for range 12 {
		if !auth.allowAttempt(crossSite, "one@example.com") {
			t.Fatal("first 12 requests should be permitted")
		}
	}
	if auth.allowAttempt(crossSite, "one@example.com") {
		t.Fatal("email rate limit did not apply")
	}
}
