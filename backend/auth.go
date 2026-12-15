package main

import (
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
	Salt []byte `json:"salt"`
	Hash []byte `json:"hash"`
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
	secureCookies bool
	mu            sync.RWMutex
	state         authState
	rateMu        sync.Mutex
	attempts      map[string]attempt
	nextSweep     time.Time
	hashSlots     chan struct{}
}

func newAuthentication(path string, secureCookies bool) (*authentication, error) {
	auth := &authentication{
		path: path, secureCookies: secureCookies,
		attempts: make(map[string]attempt), hashSlots: make(chan struct{}, 4),
	}
	data, err := os.ReadFile(path)
	if err != nil && !errors.Is(err, os.ErrNotExist) {
		return nil, err
	}
	if err == nil {
		if err := json.Unmarshal(data, &auth.state); err != nil {
			return nil, err
		}
	}
	if auth.state.Accounts == nil {
		auth.state.Accounts = make(map[string]account)
	}
	if auth.state.Sessions == nil {
		auth.state.Sessions = make(map[string]sessionEntry)
	}
	return auth, nil
}

func (a *authentication) serve(w http.ResponseWriter, r *http.Request) error {
	switch r.URL.Path {
	case "/api/auth/session":
		if r.Method != http.MethodGet {
			w.Header().Set("Allow", "GET")
			return problem(http.StatusMethodNotAllowed, "Method not allowed.")
		}
		view, ok := a.current(r)
		if !ok {
			return problem(http.StatusUnauthorized, "Sign in to continue.")
		}
		writeJSON(w, http.StatusOK, view)
	case "/api/auth/register", "/api/auth/login", "/api/auth/logout":
		if r.Method != http.MethodPost {
			w.Header().Set("Allow", "POST")
			return problem(http.StatusMethodNotAllowed, "Method not allowed.")
		}
		if r.URL.Path == "/api/auth/logout" {
			return a.logout(w, r)
		}
		return a.credentials(w, r, r.URL.Path == "/api/auth/register")
	default:
		return problem(http.StatusNotFound, "Authentication route not found.")
	}
	return nil
}

func (a *authentication) current(r *http.Request) (sessionView, bool) {
	key := sessionKey(r)
	if key == "" {
		return sessionView{}, false
	}
	a.mu.RLock()
	defer a.mu.RUnlock()
	entry, ok := a.state.Sessions[key]
	if !ok || !time.Now().Before(entry.ExpiresAt) {
		return sessionView{}, false
	}
	user, ok := a.state.Accounts[entry.Email]
	return sessionView{User: user.profile, ExpiresAt: entry.ExpiresAt}, ok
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
	ipKey, emailKey := "ip:"+host, "email:"+email
	ipAttempt, emailAttempt := a.attempts[ipKey], a.attempts[emailKey]
	if !now.Before(ipAttempt.until) {
		ipAttempt = attempt{until: now.Add(attemptWindow)}
	}
	if !now.Before(emailAttempt.until) {
		emailAttempt = attempt{until: now.Add(attemptWindow)}
	}
	if ipAttempt.count >= 50 || emailAttempt.count >= 12 {
		return false
	}
	ipAttempt.count++
	emailAttempt.count++
	a.attempts[ipKey], a.attempts[emailKey] = ipAttempt, emailAttempt
	return true
}

func (a *authentication) credentials(w http.ResponseWriter, r *http.Request, register bool) error {
	var input struct {
		Name     string `json:"name"`
		Email    string `json:"email"`
		Password string `json:"password"`
	}
	media, _, _ := mime.ParseMediaType(r.Header.Get("Content-Type"))
	if media != "application/json" {
		return problem(http.StatusUnsupportedMediaType, "A JSON request body is required.")
	}
	body, err := io.ReadAll(http.MaxBytesReader(w, r.Body, 8192))
	if err != nil || json.Unmarshal(body, &input) != nil {
		return problem(http.StatusBadRequest, "Invalid authentication request.")
	}
	email := strings.ToLower(strings.TrimSpace(input.Email))
	name := strings.TrimSpace(input.Name)
	address, err := mail.ParseAddress(email)
	if err != nil || address.Address != email || len(email) > 254 {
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

	a.mu.RLock()
	user, found := a.state.Accounts[email]
	a.mu.RUnlock()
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
	hash, err := pbkdf2.Key(sha256.New, input.Password, user.Salt, passwordIterations, 32)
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

func (a *authentication) issue(w http.ResponseWriter, r *http.Request, user account, register bool) error {
	var random [32]byte
	if _, err := rand.Read(random[:]); err != nil {
		return err
	}
	token := base64.RawURLEncoding.EncodeToString(random[:])
	a.mu.Lock()
	defer a.mu.Unlock()
	next := a.state
	status := http.StatusOK
	if register {
		if _, exists := a.state.Accounts[user.Email]; exists {
			return problem(http.StatusConflict, "Registration could not be completed with this email.")
		}
		next.Accounts = maps.Clone(a.state.Accounts)
		next.Accounts[user.Email] = user
		status = http.StatusCreated
	}
	now := time.Now().UTC()
	next.Sessions = make(map[string]sessionEntry, len(a.state.Sessions)+1)
	replaced := sessionKey(r)
	for key, entry := range a.state.Sessions {
		if key != replaced && now.Before(entry.ExpiresAt) {
			next.Sessions[key] = entry
		}
	}
	expires := now.Add(sessionDuration)
	next.Sessions[digestToken(token)] = sessionEntry{Email: user.Email, ExpiresAt: expires}
	if err := writeJSONFile(a.path, next); err != nil {
		return err
	}
	a.state = next
	a.cookie(w, r, token, expires, int(sessionDuration/time.Second))
	writeJSON(w, status, sessionView{User: user.profile, ExpiresAt: expires})
	return nil
}

func (a *authentication) logout(w http.ResponseWriter, r *http.Request) error {
	a.mu.Lock()
	defer a.mu.Unlock()
	if key := sessionKey(r); key != "" {
		if _, exists := a.state.Sessions[key]; exists {
			next := a.state
			next.Sessions = maps.Clone(a.state.Sessions)
			delete(next.Sessions, key)
			if err := writeJSONFile(a.path, next); err != nil {
				return err
			}
			a.state = next
		}
	}
	a.cookie(w, r, "", time.Unix(0, 0), -1)
	writeJSON(w, http.StatusOK, map[string]bool{"ok": true})
	return nil
}

func (a *authentication) cookie(w http.ResponseWriter, r *http.Request, value string, expires time.Time, maxAge int) {
	http.SetCookie(w, &http.Cookie{
		Name: sessionCookie, Value: value, Path: "/", HttpOnly: true, Secure: a.secureCookies || r.TLS != nil,
		SameSite: http.SameSiteLaxMode, Expires: expires, MaxAge: maxAge,
	})
}
