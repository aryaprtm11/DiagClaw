package main

import (
	"bytes"
	"net/http"
	"os"
	"path/filepath"
	"testing"
	"testing/fstest"
	"time"
)

func TestPasswordReset(t *testing.T) {
	t.Run("file", func(t *testing.T) { testRecovery(t, nil) })
	t.Run("postgres", func(t *testing.T) {
		db, err := openPostgres(t.Context(), postgresTestURL(t), t.TempDir())
		if err != nil {
			t.Fatal(err)
		}
		defer db.Close()
		testRecovery(t, db)
	})
}

func testRecovery(t *testing.T, db *postgresStore) {
	dir := t.TempDir()
	auth, err := newAuthentication(filepath.Join(dir, "accounts.json"), false, db)
	if err != nil {
		t.Fatal(err)
	}
	handler := newHandler(newStorage(dir, ""), auth, fstest.MapFS{"index.html": {Data: []byte("app")}})
	for _, path := range []string{"/forgot-password", "/reset-password"} {
		if res := request(handler, "GET", path, "", nil); res.Code != 200 {
			t.Fatalf("missing page %s", path)
		}
	}
	owner := registerTestUser(t, handler)
	const email = "owner@example.com"
	const forgot = "/api/auth/forgot-password"
	details := map[string]string{"email": " OWNER@example.com "}
	if res := request(handler, "POST", forgot, "", details); res.Code != 503 {
		t.Fatal("missing mail configuration was not reported")
	}
	mail := make(chan string, 4)
	auth.sendReset = func(to, token string) error {
		if to != email {
			t.Error("unexpected recipient")
		}
		mail <- token
		return nil
	}
	unknown := request(handler, "POST", forgot, "", map[string]string{"email": "unknown@example.com"})
	send := func() string {
		t.Helper()
		res := request(handler, "POST", forgot, "", details)
		if res.Code != http.StatusAccepted || unknown.Code != res.Code || unknown.Body.String() != res.Body.String() {
			t.Fatal("recovery responses differ")
		}
		select {
		case token := <-mail:
			if !sessionTokenPattern.MatchString(token) || bytes.Contains(res.Body.Bytes(), []byte(token)) {
				t.Fatal("unexpected reset token format or response")
			}
			return token
		case <-time.After(5 * time.Second):
			t.Fatal("missing recovery email")
			return ""
		}
	}
	reset := func(token, password string, status int) {
		t.Helper()
		res := request(handler, "POST", "/api/auth/reset-password", "", map[string]string{"token": token, "password": password})
		if res.Code != status || len(res.Result().Cookies()) > 0 {
			t.Fatalf("reset returned %d, expected %d", res.Code, status)
		}
	}
	expired := send()
	if ok, err := auth.saveReset(t.Context(), email, digestToken(expired), time.Now().Add(-time.Minute)); !ok || err != nil {
		t.Fatal("could not set expiration")
	}
	reset(expired, "x", 400)
	prior, token := send(), send()
	if res := request(handler, "POST", forgot, "", details); res.Code != 429 {
		t.Fatal("recovery rate limit missing")
	}
	if db == nil {
		data, err := os.ReadFile(auth.path)
		if err != nil || bytes.Contains(data, []byte(token)) || !bytes.Contains(data, []byte(digestToken(token))) {
			t.Fatal("only the digest should be persisted")
		}
	}
	reset(prior, "x", 400)
	reset(token, "", 422)
	if request(handler, "GET", "/api/auth/session", "", nil, owner).Code != 200 {
		t.Fatal("session invalidated before a successful reset")
	}
	reset(token, "x", 200)
	reset(token, "again", 400)
	if request(handler, "GET", "/api/auth/session", "", nil, owner).Code != 401 {
		t.Fatal("old session still valid")
	}
	if request(handler, "POST", "/api/auth/login", "", testCredentials).Code != 401 {
		t.Fatal("old password still valid")
	}
	details["password"] = "x"
	if request(handler, "POST", "/api/auth/login", "", details).Code != 200 {
		t.Fatal("new password did not work")
	}
}

func TestResetMailConfig(t *testing.T) {
	t.Setenv("DIAGCLAW_SMTP_HOST", "smtp.example.com")
	t.Setenv("DIAGCLAW_SMTP_PORT", "587")
	t.Setenv("DIAGCLAW_SMTP_FROM", "support@example.com")
	t.Setenv("DIAGCLAW_SMTP_USER", "")
	t.Setenv("DIAGCLAW_SMTP_PASSWORD", "")
	for _, origin := range []string{"", "http://example.com", "https://example.com/path", "https://user@example.com"} {
		t.Setenv("DIAGCLAW_PUBLIC_URL", origin)
		if _, err := resetMailerFromEnv(); err == nil {
			t.Fatal("accepted invalid public origin")
		}
	}
	t.Setenv("DIAGCLAW_PUBLIC_URL", "https://example.com")
	if send, err := resetMailerFromEnv(); err != nil || send == nil {
		t.Fatal("valid SMTP configuration rejected")
	}
}
