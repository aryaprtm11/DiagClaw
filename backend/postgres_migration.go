package main

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"strings"
)

func importLegacy(ctx context.Context, tx *sql.Tx, directory string) error {
	const migration = "legacy-json-v1"
	var imported bool
	if err := tx.QueryRowContext(ctx, "SELECT EXISTS (SELECT 1 FROM diagclaw_migrations WHERE name = $1)", migration).Scan(&imported); err != nil || imported {
		return err
	}

	state, err := readAuthState(filepath.Join(directory, "auth", "accounts.json"))
	if err != nil {
		return fmt.Errorf("read legacy accounts: %w", err)
	}
	for _, user := range state.Accounts {
		if _, err := tx.ExecContext(ctx, `
			INSERT INTO diagclaw_accounts (id, email, name, salt, password_hash) VALUES ($1, $2, $3, $4, $5)
			ON CONFLICT (id) DO NOTHING
		`, user.ID, user.Email, user.Name, user.Salt, user.Hash); err != nil {
			return fmt.Errorf("import legacy accounts: %w", err)
		}
	}
	for key, entry := range state.Sessions {
		user, exists := state.Accounts[entry.Email]
		if !exists {
			continue
		}
		if _, err := tx.ExecContext(ctx, `
			INSERT INTO diagclaw_sessions (token_hash, account_id, expires_at)
			SELECT $1, $2, $3::timestamptz WHERE $3::timestamptz > CURRENT_TIMESTAMP
			ON CONFLICT (token_hash) DO NOTHING
		`, key, user.ID, entry.ExpiresAt); err != nil {
			return fmt.Errorf("import legacy sessions: %w", err)
		}
	}

	roomsDir := filepath.Join(directory, "collaboration", "rooms")
	rooms, err := legacyJSONIDs(roomsDir)
	if err != nil {
		return err
	}
	for _, id := range rooms {
		value, err := readRoomFile(roomsDir, id)
		if err != nil {
			return fmt.Errorf("read legacy board %s: %w", id, err)
		}
		if value.ID != id {
			return fmt.Errorf("legacy board %s has a mismatched ID", id)
		}
		if err := insertPostgresRoom(ctx, tx, value, true); err != nil {
			return fmt.Errorf("import legacy board %s: %w", id, err)
		}
	}

	snapshots, err := legacyJSONIDs(directory)
	if err != nil {
		return err
	}
	for _, id := range snapshots {
		value, err := readSnapshotFile(directory, id)
		if err != nil {
			return fmt.Errorf("read legacy snapshot %s: %w", id, err)
		}
		if value == nil {
			return fmt.Errorf("legacy snapshot %s disappeared during import", id)
		}
		history, err := json.Marshal(value.History)
		if err != nil {
			return fmt.Errorf("read legacy snapshot history %s: %w", id, err)
		}
		if _, err := tx.ExecContext(ctx, `
			INSERT INTO diagclaw_snapshots (id, revision, diagram, archived, history) VALUES ($1, $2, $3, $4, $5)
			ON CONFLICT (id) DO NOTHING
		`, id, value.Revision, string(value.Diagram), value.Archived, string(history)); err != nil {
			return fmt.Errorf("import legacy snapshot %s: %w", id, err)
		}
	}
	if len(state.Accounts)+len(rooms)+len(snapshots) == 0 {
		return nil
	}
	_, err = tx.ExecContext(ctx, "INSERT INTO diagclaw_migrations (name) VALUES ($1)", migration)
	return err
}

func legacyJSONIDs(directory string) ([]string, error) {
	entries, err := os.ReadDir(directory)
	if errors.Is(err, os.ErrNotExist) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	ids := make([]string, 0, len(entries))
	for _, entry := range entries {
		id, ok := strings.CutSuffix(entry.Name(), ".json")
		if ok && diagramID.MatchString(id) && entry.Type().IsRegular() {
			ids = append(ids, id)
		}
	}
	return ids, nil
}
