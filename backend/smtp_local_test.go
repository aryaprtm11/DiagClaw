package main

import (
	"bufio"
	"bytes"
	"encoding/base64"
	"io"
	"mime"
	"mime/multipart"
	"net"
	"net/mail"
	"net/textproto"
	"path/filepath"
	"strconv"
	"strings"
	"testing"
	"testing/fstest"
	"time"
)

// Only accept one local connection. Never relay mail or persist the reset link.
func localSMTP(t *testing.T) *net.TCPListener {
	t.Helper()
	listener, err := net.ListenTCP("tcp4", &net.TCPAddr{IP: net.IPv4(127, 0, 0, 1)})
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { listener.Close() })
	t.Setenv("DIAGCLAW_SMTP_HOST", "127.0.0.1")
	t.Setenv("DIAGCLAW_SMTP_PORT", strconv.Itoa(listener.Addr().(*net.TCPAddr).Port))
	t.Setenv("DIAGCLAW_PUBLIC_URL", "http://127.0.0.1:4173")
	t.Setenv("DIAGCLAW_SMTP_FROM", "sender@example.com")
	t.Setenv("DIAGCLAW_SMTP_USER", "")
	t.Setenv("DIAGCLAW_SMTP_PASSWORD", "")
	return listener
}

func readLocalSMTP(t *testing.T, listener *net.TCPListener, checkOnly bool) []byte {
	t.Helper()
	listener.SetDeadline(time.Now().Add(5 * time.Second))
	conn, err := listener.Accept()
	if err != nil {
		t.Fatal(err)
	}
	session := textproto.NewConn(conn)
	defer session.Close()
	conn.SetDeadline(time.Now().Add(5 * time.Second))
	expect := func(command, reply string) {
		t.Helper()
		line, err := session.ReadLine()
		if err != nil || line != command {
			t.Fatalf("expected SMTP %s (%v)", strings.Fields(command)[0], err)
		}
		if err := session.PrintfLine("%s", reply); err != nil {
			t.Fatal(err)
		}
	}
	session.PrintfLine("220 local.test")
	expect("EHLO 127.0.0.1", "250 local.test")
	var data []byte
	if !checkOnly {
		expect("MAIL FROM:<sender@example.com>", "250 OK")
		expect("RCPT TO:<owner@example.com>", "250 OK")
		expect("DATA", "354 send message")
		data, err = session.ReadDotBytes()
		if err != nil {
			t.Fatal(err)
		}
		session.PrintfLine("250 accepted")
	}
	expect("QUIT", "221 bye")
	return data
}

func TestLocalSMTPCheck(t *testing.T) {
	listener := localSMTP(t)
	done := make(chan error, 1)
	go func() { done <- checkSMTPConnection() }()
	readLocalSMTP(t, listener, true)
	if err := <-done; err != nil {
		t.Fatal(err)
	}
}

func TestLocalSMTPPasswordReset(t *testing.T) {
	listener := localSMTP(t)
	dir := t.TempDir()
	auth, err := newAuthentication(filepath.Join(dir, "accounts.json"), false, nil)
	if err != nil {
		t.Fatal(err)
	}
	auth.sendReset, err = resetMailerFromEnv()
	if err != nil || auth.sendReset == nil {
		t.Fatalf("local mail setup: %v", err)
	}
	handler := newHandler(newStorage(dir, ""), auth, fstest.MapFS{})
	registerTestUser(t, handler)
	account := map[string]string{"email": "owner@example.com"}
	if res := request(handler, "POST", "/api/auth/forgot-password", "", account); res.Code != 202 {
		t.Fatalf("forgot-password returned %d", res.Code)
	}
	raw := readLocalSMTP(t, listener, false)
	msg, err := mail.ReadMessage(bufio.NewReader(bytes.NewReader(raw)))
	if err != nil || msg.Header.Get("To") != account["email"] || msg.Header.Get("Subject") != "Reset your DiagClaw password" {
		t.Fatal("unexpected reset email")
	}
	token := checkResetEmail(t, msg)
	t.Log("Received matching HTML button, inline artwork and plain text link over loopback SMTP.")
	account["password"] = "local-test-only"
	reset := map[string]string{"token": token, "password": account["password"]}
	if res := request(handler, "POST", "/api/auth/reset-password", "", reset); res.Code != 200 {
		t.Fatalf("reset-password returned %d", res.Code)
	}
	if res := request(handler, "POST", "/api/auth/login", "", account); res.Code != 200 {
		t.Fatalf("login returned %d", res.Code)
	}
	t.Log("Password reset and sign-in with the new password passed.")
}

func checkResetEmail(t *testing.T, msg *mail.Message) string {
	t.Helper()
	parts := func(header, want string, body io.Reader) *multipart.Reader {
		t.Helper()
		kind, params, err := mime.ParseMediaType(header)
		if err != nil || kind != want || params["boundary"] == "" {
			t.Fatalf("expected %s", want)
		}
		return multipart.NewReader(body, params["boundary"])
	}
	next := func(reader *multipart.Reader, want string) *multipart.Part {
		t.Helper()
		part, err := reader.NextPart()
		if err != nil || !strings.HasPrefix(part.Header.Get("Content-Type"), want) {
			t.Fatalf("expected %s part", want)
		}
		return part
	}
	alternatives := parts(msg.Header.Get("Content-Type"), "multipart/alternative", msg.Body)
	plain, err := io.ReadAll(next(alternatives, "text/plain"))
	if err != nil {
		t.Fatal(err)
	}
	rich := next(alternatives, "multipart/related")
	related := parts(rich.Header.Get("Content-Type"), "multipart/related", rich)
	html, err := io.ReadAll(next(related, "text/html"))
	if err != nil {
		t.Fatal(err)
	}
	const prefix = "http://127.0.0.1:4173/reset-password#token="
	_, rest, ok := strings.Cut(string(html), `href="`+prefix)
	token, _, closed := strings.Cut(rest, "\"")
	if !ok || !closed || !sessionTokenPattern.MatchString(token) ||
		!bytes.Contains(plain, []byte(prefix+token)) || !bytes.Contains(html, []byte(">Reset password")) ||
		!bytes.Contains(html, []byte("15 minutes")) {
		t.Fatal("reset button or matching text fallback missing")
	}
	image := next(related, "image/jpeg")
	decoded, err := io.ReadAll(base64.NewDecoder(base64.StdEncoding, image))
	if err != nil || !bytes.Equal(decoded, resetHeader) || image.Header.Get("Content-ID") != "<reset-header@diagclaw>" ||
		!bytes.Contains(html, []byte("cid:reset-header@diagclaw")) {
		t.Fatal("invalid inline header")
	}
	return token
}
