package main

import (
	"context"
	"database/sql"
	_ "embed"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/stdlib"
)

//go:embed postgres.sql
var postgresSchema string

type postgresStore struct {
	*sql.DB
}

func openPostgres(ctx context.Context, dsn, directory string) (*postgresStore, error) {
	config, err := pgx.ParseConfig(dsn)
	if err != nil {
		return nil, errors.New("invalid DATABASE_URL for PostgreSQL")
	}
	db := stdlib.OpenDB(*config)
	store := &postgresStore{db}
	if err := db.PingContext(ctx); err != nil {
		db.Close()
		return nil, fmt.Errorf("connect to PostgreSQL: %w", err)
	}
	if err := store.initialize(ctx, directory); err != nil {
		db.Close()
		return nil, fmt.Errorf("initialize PostgreSQL: %w", err)
	}
	return store, nil
}

func (p *postgresStore) initialize(ctx context.Context, directory string) error {
	tx, err := p.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer tx.Rollback()
	// Serialize startup schema creation and import against other DiagClaw processes.
	if _, err := tx.ExecContext(ctx, "SELECT pg_advisory_xact_lock(484849593688423323)"); err != nil {
		return err
	}
	if _, err := tx.ExecContext(ctx, postgresSchema); err != nil {
		return err
	}
	if err := importLegacy(ctx, tx, directory); err != nil {
		return err
	}
	return tx.Commit()
}

func (p *postgresStore) account(ctx context.Context, email string) (account, bool, error) {
	var user account
	err := p.QueryRowContext(ctx, `
		SELECT id, name, email, salt, password_hash FROM diagclaw_accounts WHERE email = $1
	`, email).Scan(&user.ID, &user.Name, &user.Email, &user.Salt, &user.Hash)
	if errors.Is(err, sql.ErrNoRows) {
		return account{}, false, nil
	}
	return user, err == nil, err
}

func (p *postgresStore) session(ctx context.Context, key string) (sessionView, bool, error) {
	var view sessionView
	err := p.QueryRowContext(ctx, `
		SELECT a.id, a.name, a.email, s.expires_at
		FROM diagclaw_sessions s JOIN diagclaw_accounts a ON a.id = s.account_id
		WHERE s.token_hash = $1 AND s.expires_at > CURRENT_TIMESTAMP
	`, key).Scan(&view.User.ID, &view.User.Name, &view.User.Email, &view.ExpiresAt)
	if errors.Is(err, sql.ErrNoRows) {
		return sessionView{}, false, nil
	}
	view.ExpiresAt = view.ExpiresAt.UTC()
	return view, err == nil, err
}

func (p *postgresStore) issueSession(ctx context.Context, user account, register bool, key, replaced string, expires time.Time) error {
	tx, err := p.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer tx.Rollback()
	if register {
		created, err := changed(tx.ExecContext(ctx, `
			INSERT INTO diagclaw_accounts (id, email, name, salt, password_hash)
			VALUES ($1, $2, $3, $4, $5) ON CONFLICT (email) DO NOTHING
		`, user.ID, user.Email, user.Name, user.Salt, user.Hash))
		if err != nil {
			return err
		}
		if !created {
			return problem(http.StatusConflict, "Registration could not be completed with this email.")
		}
	} else {
		// Serialize session creation with password changes on this account.
		var id string
		err := tx.QueryRowContext(ctx, `SELECT id FROM diagclaw_accounts
			WHERE id = $1 AND password_hash = $2 FOR SHARE`, user.ID, user.Hash).Scan(&id)
		if errors.Is(err, sql.ErrNoRows) {
			return problem(http.StatusUnauthorized, "The email or password is incorrect.")
		}
		if err != nil {
			return err
		}
	}
	if _, err := tx.ExecContext(ctx, `
		DELETE FROM diagclaw_sessions WHERE token_hash = $1 OR expires_at <= CURRENT_TIMESTAMP
	`, replaced); err != nil {
		return err
	}
	if _, err := tx.ExecContext(ctx, `
		INSERT INTO diagclaw_sessions (token_hash, account_id, expires_at) VALUES ($1, $2, $3)
	`, key, user.ID, expires); err != nil {
		return err
	}
	return tx.Commit()
}

func (p *postgresStore) revokeSession(ctx context.Context, key string) error {
	_, err := p.ExecContext(ctx, "DELETE FROM diagclaw_sessions WHERE token_hash = $1", key)
	return err
}

func (p *postgresStore) readSnapshot(ctx context.Context, id string) (*record, error) {
	var value record
	var history []byte
	err := p.QueryRowContext(ctx, `
		SELECT revision, diagram, archived, history FROM diagclaw_snapshots WHERE id = $1
	`, id).Scan(&value.Revision, &value.Diagram, &value.Archived, &history)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	if err := json.Unmarshal(history, &value.History); err != nil {
		return nil, err
	}
	return &value, nil
}

func (p *postgresStore) listSnapshots(ctx context.Context) ([]listing, error) {
	rows, err := p.QueryContext(ctx, `
		SELECT id, COALESCE(diagram->>'name', ''), COALESCE(diagram->>'updatedAt', ''), revision, archived
		FROM diagclaw_snapshots WHERE id = diagram->>'id' ORDER BY diagram->>'updatedAt' DESC NULLS LAST, id
	`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	diagrams := []listing{}
	for rows.Next() {
		var item listing
		if err := rows.Scan(&item.ID, &item.Name, &item.UpdatedAt, &item.Revision, &item.Archived); err != nil {
			return nil, err
		}
		diagrams = append(diagrams, item)
	}
	return diagrams, rows.Err()
}

func (p *postgresStore) writeSnapshot(ctx context.Context, id string, expected int64, value *record) (bool, error) {
	history, err := json.Marshal(value.History)
	if err != nil {
		return false, err
	}
	if expected == 0 {
		return changed(p.ExecContext(ctx, `
			INSERT INTO diagclaw_snapshots (id, revision, diagram, archived, history)
			VALUES ($1, $2, $3, $4, $5) ON CONFLICT (id) DO NOTHING
		`, id, value.Revision, string(value.Diagram), value.Archived, string(history)))
	}
	return changed(p.ExecContext(ctx, `
		UPDATE diagclaw_snapshots SET revision = $2, diagram = $3, archived = $4, history = $5
		WHERE id = $1 AND revision = $6
	`, id, value.Revision, string(value.Diagram), value.Archived, string(history), expected))
}

type queryExecutor interface {
	ExecContext(context.Context, string, ...any) (sql.Result, error)
}

func insertPostgresRoom(ctx context.Context, db queryExecutor, value roomRecord, importRoom bool) error {
	updatedAt, err := time.Parse(time.RFC3339Nano, value.UpdatedAt)
	if err != nil {
		return err
	}
	query := `
		INSERT INTO diagclaw_rooms (id, owner_id, invite_hash, members, board, revision, updated_at, clients, extras)
    VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
	`
	if importRoom {
		query += " ON CONFLICT (id) DO NOTHING"
	}
	_, err = db.ExecContext(ctx, query, value.ID, value.Owner, value.InviteHash, value.Members, value.Board, value.Revision, updatedAt, value.Clients, value.Extras)
	return err
}

func (p *postgresStore) readRoom(ctx context.Context, id string) (roomRecord, int64, error) {
	var value roomRecord
	var generation int64
	var members, clients, extras []byte
	var updatedAt time.Time
	err := p.QueryRowContext(ctx, `
		SELECT id, owner_id, invite_hash, members, board, revision, updated_at, clients, extras, generation
		FROM diagclaw_rooms WHERE id = $1
	`, id).Scan(&value.ID, &value.Owner, &value.InviteHash, &members, &value.Board, &value.Revision, &updatedAt, &clients, &extras, &generation)
	if errors.Is(err, sql.ErrNoRows) {
		return value, 0, problem(http.StatusNotFound, "Shared board not found.")
	}
	if err != nil {
		return value, 0, err
	}
	if err := json.Unmarshal(members, &value.Members); err != nil {
		return value, 0, err
	}
	if err := json.Unmarshal(extras, &value.Extras); err != nil {
		return value, 0, err
	}
	if err := json.Unmarshal(clients, &value.Clients); err != nil {
		return value, 0, err
	}
	value.UpdatedAt = updatedAt.UTC().Format(time.RFC3339Nano)
	return value, generation, nil
}

func (p *postgresStore) writeRoom(ctx context.Context, value roomRecord, generation int64) (bool, error) {
	updatedAt, err := time.Parse(time.RFC3339Nano, value.UpdatedAt)
	if err != nil {
		return false, err
	}
	return changed(p.ExecContext(ctx, `
		UPDATE diagclaw_rooms
		SET invite_hash = $2, members = $3, board = $4, revision = $5, updated_at = $6, clients = $7, extras = $9, generation = generation + 1
		WHERE id = $1 AND generation = $8
	`, value.ID, value.InviteHash, value.Members, value.Board, value.Revision, updatedAt, value.Clients, generation, value.Extras))
}

func (p *postgresStore) listRooms(ctx context.Context, user string) ([]roomSummary, error) {
	rows, err := p.QueryContext(ctx, `
		SELECT id, COALESCE(board->>'name', ''), updated_at, owner_id = $1, members @> jsonb_build_object($1::text, true), COALESCE(board->>'mode', '')
		FROM diagclaw_rooms WHERE members ? $1::text
		ORDER BY updated_at DESC, id
	`, user)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	rooms := []roomSummary{}
	for rows.Next() {
		var item roomSummary
		var updatedAt time.Time
		if err := rows.Scan(&item.ID, &item.Name, &updatedAt, &item.Owner, &item.CanEdit, &item.Mode); err != nil {
			return nil, err
		}
		item.UpdatedAt = updatedAt.UTC().Format(time.RFC3339Nano)
		rooms = append(rooms, item)
	}
	return rooms, rows.Err()
}

func changed(result sql.Result, err error) (bool, error) {
	if err != nil {
		return false, err
	}
	count, err := result.RowsAffected()
	return count > 0, err
}
