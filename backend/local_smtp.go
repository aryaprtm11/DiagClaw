package main

import (
	"fmt"
	"net"
	"os"
	"path/filepath"
	"strings"
)

// Local Go runs can reuse the Compose file's SMTP settings. Never load the
// production database, public URL, tokens or cookie flags from that file.
func loadLocalSMTP() error {
	host := env("HOST", "127.0.0.1")
	if host != "localhost" && !net.ParseIP(host).IsLoopback() {
		return nil
	}
	if _, err := os.Stat("go.mod"); err != nil {
		return nil // The runtime image only uses explicitly supplied variables.
	}
	data, err := os.ReadFile(filepath.Join("..", ".env"))
	if os.IsNotExist(err) {
		return nil
	}
	if err != nil {
		return err
	}
	values := make(map[string]string)
	for _, line := range strings.Split(strings.TrimPrefix(string(data), "\uFEFF"), "\n") {
		key, value, ok := strings.Cut(strings.TrimSpace(line), "=")
		if !ok {
			continue
		}
		key = strings.TrimSpace(strings.TrimPrefix(key, "export "))
		switch key {
		case "DIAGCLAW_SMTP_HOST", "DIAGCLAW_SMTP_PORT", "DIAGCLAW_SMTP_FROM",
			"DIAGCLAW_SMTP_USER", "DIAGCLAW_SMTP_PASSWORD":
			value = strings.TrimSpace(value)
			// Keep literal '$', '#', '=' and spaces in quoted credentials.
			if len(value) >= 2 && (value[0] == '\'' || value[0] == '"') && value[len(value)-1] == value[0] {
				value = value[1 : len(value)-1]
			}
			values[key] = value
		}
	}
	fileHost := values["DIAGCLAW_SMTP_HOST"]
	if fileHost == "" {
		return nil
	}
	if target, set := os.LookupEnv("DIAGCLAW_SMTP_HOST"); set && !strings.EqualFold(target, fileHost) {
		return nil // Do not send file credentials to another server.
	}
	values["DIAGCLAW_PUBLIC_URL"] = "http://" + net.JoinHostPort(host, env("PORT", "4173"))
	for key, value := range values {
		if _, set := os.LookupEnv(key); !set {
			if err := os.Setenv(key, value); err != nil {
				return fmt.Errorf("cannot set %s from local .env", key)
			}
		}
	}
	return nil
}
