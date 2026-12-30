package main

import (
	"context"
	"crypto/rand"
	"database/sql"
	"encoding/base64"
	"errors"
	"log"
	"maps"
	"net/http"
	"strings"
	"time"
)

const resetLifetime = 15 * time.Minute

func (a *authentication) forgotPassword(w http.ResponseWriter, r *http.Request) error {
	var input struct{ Email string }
	if err := readAuthInput(w, r, &input); err != nil {
		return err
	}
	email := strings.ToLower(strings.TrimSpace(input.Email))
	if !validEmail(email) {
		return problem(http.StatusUnprocessableEntity, "Enter a valid email address.")
	}
	if a.sendReset == nil {
		return problem(http.StatusServiceUnavailable, "Password reset email is not configured. Contact your administrator.")
	}
	if !a.allowLimited(r, "forgot", email, 3) {
		return problem(http.StatusTooManyRequests, "Too many requests. Try again in 15 minutes.")
	}
	// Keep account lookup and SMTP delivery out of the response timing.
	select {
	case a.mailSlots <- struct{}{}:
		go func() {
			defer func() { <-a.mailSlots }()
			ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
			defer cancel()
			var raw [32]byte
			rand.Read(raw[:])
			token := base64.RawURLEncoding.EncodeToString(raw[:])
			ok, err := a.saveReset(ctx, email, digestToken(token), time.Now().UTC().Add(resetLifetime))
			if err != nil {
				log.Print("Could not save password reset request")
			} else if ok {
				if err := a.sendReset(email, token); err != nil {
					log.Printf("Password reset email delivery failed. %s", mailDiagnostic(err))
				}
			}
		}()
	default:
		return problem(http.StatusServiceUnavailable, "Password reset is busy. Please try again shortly.")
	}
	writeJSON(w, http.StatusAccepted, map[string]bool{"ok": true})
	return nil
}

func (a *authentication) saveReset(ctx context.Context, email, digest string, expires time.Time) (bool, error) {
	if a.database != nil {
		return changed(a.database.ExecContext(ctx, `UPDATE diagclaw_accounts
			SET reset_hash = $1, reset_expires = $2 WHERE email = $3`, digest, expires, email))
	}
	a.mu.Lock()
	defer a.mu.Unlock()
	user, found := a.state.Accounts[email]
	if !found {
		return false, nil
	}
	user.ResetHash, user.ResetExpires = digest, expires
	next := a.state
	next.Accounts = maps.Clone(next.Accounts)
	next.Accounts[email] = user
	if err := writeJSONFile(a.path, next); err != nil {
		return false, err
	}
	a.state = next
	return true, nil
}

func invalidReset() error {
	return problem(http.StatusBadRequest, "This link is invalid or has expired. Request a new link.")
}

func (a *authentication) resetPassword(w http.ResponseWriter, r *http.Request) error {
	var input struct{ Token, Password string }
	if err := readAuthInput(w, r, &input); err != nil {
		return err
	}
	if !sessionTokenPattern.MatchString(input.Token) {
		return invalidReset()
	}
	if input.Password == "" {
		return problem(http.StatusUnprocessableEntity, "Enter a new password.")
	}
	digest := digestToken(input.Token)
	if !a.allowLimited(r, "reset", digest, 12) {
		return problem(http.StatusTooManyRequests, "Too many attempts. Try again in 15 minutes.")
	}
	select {
	case a.hashSlots <- struct{}{}:
		defer func() { <-a.hashSlots }()
	default:
		return problem(http.StatusTooManyRequests, "Too many requests. Wait a moment and try again.")
	}
	salt := make([]byte, 16)
	rand.Read(salt)
	hash, err := passwordHash(input.Password, salt)
	if err != nil {
		return err
	}
	if a.database != nil {
		err = a.database.consumeReset(r.Context(), digest, salt, hash)
	} else {
		err = a.consumeFileReset(digest, salt, hash)
	}
	if err != nil {
		return err
	}
	writeJSON(w, http.StatusOK, map[string]bool{"ok": true})
	return nil
}

func (a *authentication) consumeFileReset(digest string, salt, hash []byte) error {
	a.mu.Lock()
	defer a.mu.Unlock()
	for email, user := range a.state.Accounts {
		if user.ResetHash != digest || !time.Now().Before(user.ResetExpires) {
			continue
		}
		next := a.state
		next.Accounts = maps.Clone(next.Accounts)
		next.Accounts[email] = account{profile: user.profile, Salt: salt, Hash: hash}
		next.Sessions = maps.Clone(next.Sessions)
		maps.DeleteFunc(next.Sessions, func(_ string, entry sessionEntry) bool { return entry.Email == email })
		if err := writeJSONFile(a.path, next); err != nil {
			return err
		}
		a.state = next
		return nil
	}
	return invalidReset()
}

func (p *postgresStore) consumeReset(ctx context.Context, digest string, salt, hash []byte) error {
	tx, err := p.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer tx.Rollback()
	var id string
	err = tx.QueryRowContext(ctx, `UPDATE diagclaw_accounts
		SET salt = $1, password_hash = $2, reset_hash = NULL, reset_expires = NULL
		WHERE reset_hash = $3 AND reset_expires > clock_timestamp() RETURNING id`, salt, hash, digest).Scan(&id)
	if errors.Is(err, sql.ErrNoRows) {
		return invalidReset()
	}
	if err != nil {
		return err
	}
	if _, err := tx.ExecContext(ctx, "DELETE FROM diagclaw_sessions WHERE account_id = $1", id); err != nil {
		return err
	}
	return tx.Commit()
}
