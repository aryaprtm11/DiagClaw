package main

import (
	"os"
	"path/filepath"
	"testing"
)

func TestLocalSMTPDotEnv(t *testing.T) {
	root := t.TempDir()
	dir := filepath.Join(root, "backend")
	if err := os.Mkdir(dir, 0700); err != nil {
		t.Fatal(err)
	}
	t.Chdir(dir)
	if err := os.WriteFile("go.mod", []byte("module local"), 0600); err != nil {
		t.Fatal(err)
	}
	const config = "DIAGCLAW_SMTP_HOST=smtp.example.com\r\n" +
		"DIAGCLAW_SMTP_PORT=465\r\nDIAGCLAW_SMTP_FROM='test@example.com'\r\n" +
		"DIAGCLAW_SMTP_USER=test@example.com\r\nDIAGCLAW_SMTP_PASSWORD=\"a=$b#x!\"\r\n" +
		"DIAGCLAW_PUBLIC_URL=https://production.example.com\r\nDATABASE_URL=production\r\n"
	if err := os.WriteFile(filepath.Join(root, ".env"), []byte(config), 0600); err != nil {
		t.Fatal(err)
	}
	for _, key := range []string{"DIAGCLAW_SMTP_HOST", "DIAGCLAW_SMTP_PORT", "DIAGCLAW_SMTP_FROM",
		"DIAGCLAW_SMTP_USER", "DIAGCLAW_SMTP_PASSWORD", "DIAGCLAW_PUBLIC_URL", "DATABASE_URL"} {
		t.Setenv(key, "")
		if err := os.Unsetenv(key); err != nil {
			t.Fatal(err)
		}
	}
	t.Setenv("HOST", "127.0.0.1")
	t.Setenv("PORT", "4190")
	t.Run("nonlocal host", func(t *testing.T) {
		t.Setenv("HOST", "0.0.0.0")
		if err := loadLocalSMTP(); err != nil || os.Getenv("DIAGCLAW_SMTP_HOST") != "" {
			t.Fatal("non-loopback process loaded local SMTP")
		}
	})
	t.Run("different SMTP host", func(t *testing.T) {
		t.Setenv("DIAGCLAW_SMTP_HOST", "other.example.com")
		if err := loadLocalSMTP(); err != nil || os.Getenv("DIAGCLAW_SMTP_PASSWORD") != "" {
			t.Fatal("credentials mixed across hosts")
		}
	})
	t.Setenv("DIAGCLAW_SMTP_PORT", "587")
	if err := loadLocalSMTP(); err != nil {
		t.Fatal(err)
	}
	if os.Getenv("DATABASE_URL") != "" || os.Getenv("DIAGCLAW_PUBLIC_URL") != "http://127.0.0.1:4190" {
		t.Fatal("production settings leaked into the local server")
	}
	if os.Getenv("DIAGCLAW_SMTP_PORT") != "587" || os.Getenv("DIAGCLAW_SMTP_PASSWORD") != "a=$b#x!" {
		t.Fatal("environment override or literal password failed")
	}
	if send, err := resetMailerFromEnv(); err != nil || send == nil {
		t.Fatal("local reset mailer not configured")
	}
}
