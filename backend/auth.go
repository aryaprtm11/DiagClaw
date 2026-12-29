package main

import (
	"context"
	"crypto/pbkdf2"
	"crypto/rand"
	"crypto/sha256"
	"crypto/subtle"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"errors"
	"io"
	"maps"
	"mime"
	"net"
	"net/http"
	"net/mail"
	"os"
	"regexp"
	"strings"
	"sync"
	"time"
	"unicode/utf8"
)

const (
	sessionCookie      = "diagram_ic_session"
	sessionDuration    = 7 * 24 * time.Hour
	passwordIterations = 600_000
	attemptWindow      = 15 * time.Minute
)

var sessionTokenPattern = regexp.MustCompile(`^[A-Za-z0-9_-]{43}$`)

type profile struct {
	ID    string `json:"id"`
	Name  string `json:"name"`
	Email string `json:"email"`
}

type account struct {
	profile
	Salt         []byte    `json:"salt"`
	Hash         []byte    `json:"hash"`
	ResetHash    string    `json:"resetHash,omitempty"`
	ResetExpires time.Time `json:"resetExpires,omitzero"`
}

type sessionEntry struct {
	Email     string    `json:"email"`
	ExpiresAt time.Time `json:"expiresAt"`
}

type authState struct {
	Accounts map[string]account      `json:"accounts"`
	Sessions map[string]sessionEntry `json:"sessions"`
}

type sessionView struct {
	User      profile   `json:"user"`
	ExpiresAt time.Time `json:"expiresAt"`
}

type attempt struct {
	count int
	until time.Time
}

type authentication struct {
	path          string
	database      *postgresStore
	secureCookies bool
	mu            sync.RWMutex
	state         authState
	rateMu        sync.Mutex
	attempts      map[string]attempt
	nextSweep     time.Time
	hashSlots     chan struct{}
	mailSlots     chan struct{}
	sendReset     func(email, token string) error
}

func newAuthentication(path string, secureCookies bool, database *postgresStore) (*authentication, error) {
	auth := &authentication{
		path: path, secureCookies: secureCookies, database: database,
		attempts: make(map[string]attempt), hashSlots: make(chan struct{}, 4), mailSlots: make(chan struct{}, 4),
	}
	if database == nil {
		state, err := readAuthState(path)
		if err != nil {
			return nil, err
		}
		auth.state = state
	}
	return auth, nil
}

func readAuthState(path string) (authState, error) {
	var state authState
	data, err := os.ReadFile(path)
	if err != nil && !errors.Is(err, os.ErrNotExist) {
		return state, err
	}
	if err == nil {
		if err := json.Unmarshal(data, &state); err != nil {
			return state, err
		}
	}
	if state.Accounts == nil {
		state.Accounts = make(map[string]account)
	}
	if state.Sessions == nil {
		state.Sessions = make(map[string]sessionEntry)
	}
	return state, nil
}

func (a *authentication) serve(w http.ResponseWriter, r *http.Request) error {
	switch r.URL.Path {
	case "/api/auth/session":
		if r.Method != http.MethodGet {
			w.Header().Set("Allow", "GET")
			return problem(http.StatusMethodNotAllowed, "Method not allowed.")
		}
		view, ok, err := a.current(r)
		if err != nil {
			return err
		}
		if !ok {
			return problem(http.StatusUnauthorized, "Sign in to continue.")
		}
		writeJSON(w, http.StatusOK, view)
	case "/api/auth/register", "/api/auth/login", "/api/auth/logout", "/api/auth/forgot-password", "/api/auth/reset-password":
		if r.Method != http.MethodPost {
			w.Header().Set("Allow", "POST")
			return problem(http.StatusMethodNotAllowed, "Method not allowed.")
		}
		switch r.URL.Path {
		case "/api/auth/logout":
			return a.logout(w, r)
		case "/api/auth/forgot-password":
			return a.forgotPassword(w, r)
		case "/api/auth/reset-password":
			return a.resetPassword(w, r)
		}
		return a.credentials(w, r, r.URL.Path == "/api/auth/register")
	default:
		return problem(http.StatusNotFound, "Authentication route not found.")
	}
	return nil
}

func (a *authentication) current(r *http.Request) (sessionView, bool, error) {
	key := sessionKey(r)
	if key == "" {
		return sessionView{}, false, nil
	}
	if a.database != nil {
		return a.database.session(r.Context(), key)
	}
	a.mu.RLock()
	defer a.mu.RUnlock()
	entry, ok := a.state.Sessions[key]
	if !ok || !time.Now().Before(entry.ExpiresAt) {
		return sessionView{}, false, nil
	}
	user, ok := a.state.Accounts[entry.Email]
	return sessionView{User: user.profile, ExpiresAt: entry.ExpiresAt}, ok, nil
}

func sessionKey(r *http.Request) string {
	cookie, err := r.Cookie(sessionCookie)
	if err != nil || !sessionTokenPattern.MatchString(cookie.Value) {
		return ""
	}
	return digestToken(cookie.Value)
}

func digestToken(token string) string {
	digest := sha256.Sum256([]byte(token))
	return hex.EncodeToString(digest[:])
}

func (a *authentication) allowAttempt(r *http.Request, email string) bool {
	return a.allowLimited(r, "login", email, 12)
}

func (a *authentication) allowLimited(r *http.Request, scope, identifier string, limit int) bool {
	host, _, err := net.SplitHostPort(r.RemoteAddr)
	if err != nil {
		host = r.RemoteAddr
	}
	now := time.Now()
	a.rateMu.Lock()
	defer a.rateMu.Unlock()
	if now.After(a.nextSweep) {
		for key, value := range a.attempts {
			if !now.Before(value.until) {
				delete(a.attempts, key)
			}
		}
		a.nextSweep = now.Add(attemptWindow)
	}
	ipKey, emailKey := scope+":ip:"+host, scope+":target:"+identifier
	ipAttempt, emailAttempt := a.attempts[ipKey], a.attempts[emailKey]
	if !now.Before(ipAttempt.until) {
		ipAttempt = attempt{until: now.Add(attemptWindow)}
	}
	if !now.Before(emailAttempt.until) {
		emailAttempt = attempt{until: now.Add(attemptWindow)}
	}
	if ipAttempt.count >= 50 || emailAttempt.count >= limit {
		return false
	}
	ipAttempt.count++
	emailAttempt.count++
	a.attempts[ipKey], a.attempts[emailKey] = ipAttempt, emailAttempt
	return true
}

func readAuthInput(w http.ResponseWriter, r *http.Request, input any) error {
	media, _, _ := mime.ParseMediaType(r.Header.Get("Content-Type"))
	if media != "application/json" {
		return problem(http.StatusUnsupportedMediaType, "A JSON request body is required.")
	}
	body, err := io.ReadAll(http.MaxBytesReader(w, r.Body, 8192))
	if err != nil || json.Unmarshal(body, input) != nil {
		return problem(http.StatusBadRequest, "Invalid authentication request.")
	}
	return nil
}

func validEmail(email string) bool {
	address, err := mail.ParseAddress(email)
	return err == nil && address.Address == email && len(email) <= 254
}

func (a *authentication) credentials(w http.ResponseWriter, r *http.Request, register bool) error {
	var input struct {
		Name     string `json:"name"`
		Email    string `json:"email"`
		Password string `json:"password"`
	}
	if err := readAuthInput(w, r, &input); err != nil {
		return err
	}
	email := strings.ToLower(strings.TrimSpace(input.Email))
	name := strings.TrimSpace(input.Name)
	if !validEmail(email) {
		return problem(http.StatusUnprocessableEntity, "Enter a valid email address.")
	}
	if register && (name == "" || utf8.RuneCountInString(name) > 80) {
		return problem(http.StatusUnprocessableEntity, "Enter a name of up to 80 characters.")
	}
	if input.Password == "" {
		if register {
			return problem(http.StatusUnprocessableEntity, "Enter a password.")
		}
		return problem(http.StatusUnauthorized, "The email or password is incorrect.")
	}
	if !a.allowAttempt(r, email) {
		return problem(http.StatusTooManyRequests, "Too many attempts. Try again in a few minutes.")
	}
	select {
	case a.hashSlots <- struct{}{}:
		defer func() { <-a.hashSlots }()
	default:
		return problem(http.StatusTooManyRequests, "Too many requests. Wait a moment and try again.")
	}

	user, found, err := a.account(r.Context(), email)
	if err != nil {
		return err
	}
	if register {
		if found {
			return problem(http.StatusConflict, "Registration could not be completed with this email.")
		}
		user = account{profile: profile{ID: rand.Text(), Email: email, Name: name}, Salt: make([]byte, 16)}
		if _, err := rand.Read(user.Salt); err != nil {
			return err
		}
	} else if !found {
		// Run the same password computation for unknown addresses.
		user.Salt = make([]byte, 16)
	}
	hash, err := passwordHash(input.Password, user.Salt)
	if err != nil {
		return err
	}
	if register {
		user.Hash = hash
	} else if !found || subtle.ConstantTimeCompare(hash, user.Hash) != 1 {
		return problem(http.StatusUnauthorized, "The email or password is incorrect.")
	}
	return a.issue(w, r, user, register)
}

func passwordHash(password string, salt []byte) ([]byte, error) {
	return pbkdf2.Key(sha256.New, password, salt, passwordIterations, 32)
}

func (a *authentication) account(ctx context.Context, email string) (account, bool, error) {
	if a.database != nil {
		return a.database.account(ctx, email)
	}
	a.mu.RLock()
	defer a.mu.RUnlock()
	user, found := a.state.Accounts[email]
	return user, found, nil
}

func (a *authentication) issue(w http.ResponseWriter, r *http.Request, user account, register bool) error {
	var random [32]byte
	if _, err := rand.Read(random[:]); err != nil {
		return err
	}
	token := base64.RawURLEncoding.EncodeToString(random[:])
	now := time.Now().UTC()
	expires := now.Add(sessionDuration)
	key, replaced := digestToken(token), sessionKey(r)
	if a.database != nil {
		if err := a.database.issueSession(r.Context(), user, register, key, replaced, expires); err != nil {
			return err
		}
	} else if err := a.issueFileSession(user, register, key, replaced, now, expires); err != nil {
		return err
	}
	status := http.StatusOK
	if register {
		status = http.StatusCreated
	}
	a.cookie(w, r, token, expires, int(sessionDuration/time.Second))
	writeJSON(w, status, sessionView{User: user.profile, ExpiresAt: expires})
	return nil
}

func (a *authentication) issueFileSession(user account, register bool, key, replaced string, now, expires time.Time) error {
	a.mu.Lock()
	defer a.mu.Unlock()
	next := a.state
	if register {
		if _, exists := a.state.Accounts[user.Email]; exists {
			return problem(http.StatusConflict, "Registration could not be completed with this email.")
		}
		next.Accounts = maps.Clone(a.state.Accounts)
		next.Accounts[user.Email] = user
	} else if subtle.ConstantTimeCompare(next.Accounts[user.Email].Hash, user.Hash) != 1 {
		// A concurrent reset may have completed while we checked the password.
		return problem(http.StatusUnauthorized, "The email or password is incorrect.")
	}
	next.Sessions = make(map[string]sessionEntry, len(a.state.Sessions)+1)
	for key, entry := range a.state.Sessions {
		if key != replaced && now.Before(entry.ExpiresAt) {
			next.Sessions[key] = entry
		}
	}
	next.Sessions[key] = sessionEntry{Email: user.Email, ExpiresAt: expires}
	if err := writeJSONFile(a.path, next); err != nil {
		return err
	}
	a.state = next
	return nil
}

func (a *authentication) logout(w http.ResponseWriter, r *http.Request) error {
	if key := sessionKey(r); key != "" {
		if err := a.revokeSession(r.Context(), key); err != nil {
			return err
		}
	}
	a.cookie(w, r, "", time.Unix(0, 0), -1)
	writeJSON(w, http.StatusOK, map[string]bool{"ok": true})
	return nil
}

func (a *authentication) revokeSession(ctx context.Context, key string) error {
	if a.database != nil {
		return a.database.revokeSession(ctx, key)
	}
	a.mu.Lock()
	defer a.mu.Unlock()
	if _, exists := a.state.Sessions[key]; exists {
		next := a.state
		next.Sessions = maps.Clone(a.state.Sessions)
		delete(next.Sessions, key)
		if err := writeJSONFile(a.path, next); err != nil {
			return err
		}
		a.state = next
	}
	return nil
}

func (a *authentication) cookie(w http.ResponseWriter, r *http.Request, value string, expires time.Time, maxAge int) {
	http.SetCookie(w, &http.Cookie{
		Name: sessionCookie, Value: value, Path: "/", HttpOnly: true, Secure: a.secureCookies || r.TLS != nil,
		SameSite: http.SameSiteLaxMode, Expires: expires, MaxAge: maxAge,
	})
}
