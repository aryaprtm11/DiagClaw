package main

import (
	"context"
	"flag"
	"io/fs"
	"log"
	"net"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"time"
)

func main() {
	checkSMTP := flag.Bool("check-smtp", false, "check SMTP and TLS only, without logging in or sending mail")
	flag.Parse()
	if err := loadLocalSMTP(); err != nil {
		log.Fatal(err)
	}
	if *checkSMTP {
		if err := checkSMTPConnection(); err != nil {
			log.Fatal(err)
		}
		return
	}
	token := os.Getenv("DIAGRAM_IC_TOKEN")
	if token != "" && len(token) < 16 {
		log.Fatal("DIAGRAM_IC_TOKEN must contain at least 16 characters")
	}
	data := env("DIAGRAM_IC_STORAGE_DIR", "../.diagram-data")
	store := newStorage(data, token)
	if dsn := os.Getenv("DATABASE_URL"); dsn != "" {
		ctx, cancel := context.WithTimeout(context.Background(), 2*time.Minute)
		database, err := openPostgres(ctx, dsn, data)
		cancel()
		if err != nil {
			log.Fatal(err)
		}
		defer database.Close()
		store.database = database
		log.Print("PostgreSQL storage enabled")
	}
	auth, err := newAuthentication(filepath.Join(data, "auth", "accounts.json"), os.Getenv("DIAGRAM_IC_SECURE_COOKIES") == "true", store.database)
	if err != nil {
		log.Fatalf("Open authentication data: %v", err)
	}
	auth.sendReset, err = resetMailerFromEnv()
	if err != nil {
		log.Printf("Password recovery disabled: %v", err)
	} else if auth.sendReset == nil {
		log.Print("Password recovery disabled: DIAGCLAW_SMTP_HOST is not configured")
	} else {
		log.Print("Password recovery configured")
	}
	frontend := os.DirFS(env("DIAGRAM_IC_FRONTEND_DIR", "../frontend/dist"))
	server := &http.Server{
		Handler: newHandler(store, auth, frontend), ReadHeaderTimeout: 5 * time.Second,
		ReadTimeout: 20 * time.Second, WriteTimeout: 30 * time.Second, IdleTimeout: time.Minute,
	}
	listener, err := net.Listen("tcp", net.JoinHostPort(env("HOST", "127.0.0.1"), env("PORT", "4173")))
	if err != nil {
		log.Fatal(err)
	}
	log.Printf("DiagClaw running at http://%s", listener.Addr())
	log.Fatal(server.Serve(listener))
}

func env(name, fallback string) string {
	if value := os.Getenv(name); value != "" {
		return value
	}
	return fallback
}

func newHandler(store *storage, auth *authentication, frontend fs.FS) http.Handler {
	origin := http.NewCrossOriginProtection()
	boards := newCollaboration(filepath.Join(store.directory, "collaboration", "rooms"), store.database)
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("X-Content-Type-Options", "nosniff")
		w.Header().Set("Referrer-Policy", "no-referrer")
		w.Header().Set("Content-Security-Policy",
			"default-src 'self'; img-src 'self' data: blob:; media-src 'self' data: blob:; style-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'")
		if strings.HasPrefix(r.URL.Path, "/api/") {
			if err := origin.Check(r); err != nil {
				writeFailure(w, problem(http.StatusForbidden, "Cross-origin requests are not allowed."))
				return
			}
			var err error
			switch {
			case r.URL.Path == "/api/monitor":
				err = monitor(w, r, auth)
			case strings.HasPrefix(r.URL.Path, "/api/auth/"):
				err = auth.serve(w, r)
			case r.URL.Path == collaborationPath || strings.HasPrefix(r.URL.Path, collaborationPath+"/"):
				err = boards.serve(w, r, auth)
			case r.URL.Path == storagePath || strings.HasPrefix(r.URL.Path, storagePath+"/"):
				_, ok, authErr := auth.current(r)
				if authErr != nil {
					err = authErr
				} else if !ok {
					err = problem(http.StatusUnauthorized, "Sign in to continue.")
				} else {
					err = store.serve(w, r)
				}
			default:
				err = problem(http.StatusNotFound, "API route not found.")
			}
			if err != nil {
				writeFailure(w, err)
			}
			return
		}
		if r.Method != http.MethodGet && r.Method != http.MethodHead {
			w.Header().Set("Allow", "GET, HEAD")
			http.Error(w, "Method not allowed", http.StatusMethodNotAllowed)
			return
		}
		name := strings.TrimPrefix(r.URL.Path, "/")
		switch name {
		case "", "editor", "editor/", "login", "login/", "register", "register/",
			"forgot-password", "forgot-password/", "reset-password", "reset-password/":
			name = "index.html"
		case "sw.mjs":
			// Let browsers with the former worker at this URL install the new cache.
			name = "sw.js"
		}
		w.Header().Set("Cache-Control", "no-cache")
		if strings.HasPrefix(name, "assets/") && filepath.Ext(name) != ".png" {
			w.Header().Set("Cache-Control", "public, max-age=31536000, immutable")
		}
		if name == "index.html" {
			file, err := fs.ReadFile(frontend, name)
			if err != nil {
				http.Error(w, "Build the frontend with npm run build, or launch the Vite dev server.", http.StatusServiceUnavailable)
				return
			}
			w.Header().Set("Content-Type", "text/html; charset=utf-8")
			if r.Method != http.MethodHead {
				_, _ = w.Write(file)
			}
			return
		}
		if !fs.ValidPath(name) {
			http.NotFound(w, r)
			return
		}
		http.ServeFileFS(w, r, frontend, name)
	})
}
