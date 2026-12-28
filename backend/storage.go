package main

import (
	"context"
	"crypto/sha256"
	"crypto/subtle"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log"
	"mime"
	"net/http"
	"os"
	"path/filepath"
	"regexp"
	"sort"
	"strconv"
	"strings"
	"sync"
)

const (
	maxBodyBytes = 6 * 1024 * 1024
	maxRevision  = 9_007_199_254_740_991
	historyLimit = 3
	storagePath  = "/api/storage"
)

var diagramID = regexp.MustCompile(`^[A-Za-z0-9][A-Za-z0-9_-]{0,79}$`)

type apiError struct {
	status  int
	message string
}

func (e *apiError) Error() string { return e.message }

func problem(status int, message string) error { return &apiError{status, message} }

func writeJSON(w http.ResponseWriter, status int, value any) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.Header().Set("Cache-Control", "no-store")
	w.WriteHeader(status)
	if err := json.NewEncoder(w).Encode(value); err != nil {
		log.Printf("Write storage response: %v", err)
	}
}

func writeFailure(w http.ResponseWriter, err error) {
	var failure *apiError
	if !errors.As(err, &failure) {
		log.Printf("Storage operation failed: %v", err)
		failure = &apiError{http.StatusInternalServerError, "The storage operation failed."}
	}
	writeJSON(w, failure.status, map[string]string{"error": failure.message})
}

type storage struct {
	directory string
	database  *postgresStore
	enabled   bool
	authHash  [sha256.Size]byte
	mutex     sync.RWMutex
}

type snapshot struct {
	Revision int64           `json:"revision"`
	Diagram  json.RawMessage `json:"diagram"`
}

type record struct {
	snapshot
	Archived bool       `json:"archived,omitempty"`
	History  []snapshot `json:"history"`
}

type metadata struct {
	ID        string `json:"id"`
	Name      string `json:"name"`
	UpdatedAt string `json:"updatedAt"`
}

type listing struct {
	metadata
	Revision int64 `json:"revision"`
	Archived bool  `json:"archived"`
}

type change struct {
	Revision *int64          `json:"revision"`
	Diagram  json.RawMessage `json:"diagram"`
	Archived *bool           `json:"archived"`
}

func newStorage(directory, token string) *storage {
	return &storage{
		directory: directory, enabled: token != "",
		authHash: sha256.Sum256([]byte("Bearer " + token)),
	}
}

func (s *storage) serve(w http.ResponseWriter, r *http.Request) error {
	path := r.URL.Path
	if path == storagePath+"/status" && r.Method == http.MethodGet {
		writeJSON(w, http.StatusOK, map[string]bool{"enabled": s.enabled})
		return nil
	}
	if path != storagePath && !strings.HasPrefix(path, storagePath+"/") {
		return problem(http.StatusNotFound, "Storage route not found.")
	}
	if !s.enabled {
		return problem(http.StatusServiceUnavailable, "Server storage is disabled.")
	}
	presented := sha256.Sum256([]byte(r.Header.Get("Authorization")))
	if subtle.ConstantTimeCompare(s.authHash[:], presented[:]) != 1 {
		return problem(http.StatusUnauthorized, "A valid server storage token is required.")
	}
	if path == storagePath && r.Method == http.MethodGet {
		return s.list(w, r.Context())
	}

	parts := strings.Split(strings.TrimPrefix(path, storagePath+"/"), "/")
	if len(parts) == 0 || !diagramID.MatchString(parts[0]) {
		return problem(http.StatusNotFound, "Storage route not found.")
	}
	id := parts[0]
	if len(parts) == 3 && parts[1] == "history" && r.Method == http.MethodGet {
		revision, err := strconv.ParseInt(parts[2], 10, 64)
		if err != nil || revision <= 0 || revision > maxRevision || strconv.FormatInt(revision, 10) != parts[2] {
			return problem(http.StatusNotFound, "Backup revision not found.")
		}
		return s.get(w, r.Context(), id, revision)
	}
	if len(parts) != 1 {
		return problem(http.StatusNotFound, "Storage route not found.")
	}
	switch r.Method {
	case http.MethodGet:
		return s.get(w, r.Context(), id, 0)
	case http.MethodPut, http.MethodPatch:
		return s.update(w, r, id)
	default:
		w.Header().Set("Allow", "GET, PUT, PATCH")
		return problem(http.StatusMethodNotAllowed, "Method not allowed.")
	}
}

func (s *storage) list(w http.ResponseWriter, ctx context.Context) error {
	if s.database != nil {
		diagrams, err := s.database.listSnapshots(ctx)
		if err != nil {
			return err
		}
		writeJSON(w, http.StatusOK, map[string]any{"diagrams": diagrams})
		return nil
	}
	s.mutex.RLock()
	defer s.mutex.RUnlock()
	ids, err := legacyJSONIDs(s.directory)
	if err != nil {
		return err
	}
	diagrams := make([]listing, 0, len(ids))
	for _, id := range ids {
		current, err := readSnapshotFile(s.directory, id)
		if err != nil {
			log.Printf("Skipping unreadable diagram %s: %v", id, err)
			continue
		}
		var details metadata
		if current != nil && json.Unmarshal(current.Diagram, &details) == nil && details.ID == id {
			diagrams = append(diagrams, listing{details, current.Revision, current.Archived})
		}
	}
	sort.SliceStable(diagrams, func(i, j int) bool { return diagrams[i].UpdatedAt > diagrams[j].UpdatedAt })
	writeJSON(w, http.StatusOK, map[string]any{"diagrams": diagrams})
	return nil
}

func (s *storage) get(w http.ResponseWriter, ctx context.Context, id string, revision int64) error {
	s.mutex.RLock()
	current, err := s.read(ctx, id)
	s.mutex.RUnlock()
	if err != nil {
		return err
	}
	if current == nil {
		return problem(http.StatusNotFound, "Diagram not found.")
	}
	if revision != 0 {
		for _, item := range current.History {
			if item.Revision == revision {
				writeJSON(w, http.StatusOK, item)
				return nil
			}
		}
		return problem(http.StatusNotFound, "Backup revision not found.")
	}
	type backup struct {
		Revision  int64  `json:"revision"`
		UpdatedAt string `json:"updatedAt"`
	}
	history := make([]backup, 0, len(current.History))
	for _, item := range current.History {
		var details metadata
		_ = json.Unmarshal(item.Diagram, &details)
		history = append(history, backup{item.Revision, details.UpdatedAt})
	}
	writeJSON(w, http.StatusOK, struct {
		snapshot
		Archived bool     `json:"archived"`
		History  []backup `json:"history"`
	}{current.snapshot, current.Archived, history})
	return nil
}

func readChange(w http.ResponseWriter, r *http.Request) (change, error) {
	var input change
	media, _, _ := mime.ParseMediaType(r.Header.Get("Content-Type"))
	if media != "application/json" {
		return input, problem(http.StatusUnsupportedMediaType, "A JSON request body is required.")
	}
	body, err := io.ReadAll(http.MaxBytesReader(w, r.Body, maxBodyBytes))
	if err != nil {
		var limit *http.MaxBytesError
		if errors.As(err, &limit) {
			return input, problem(http.StatusRequestEntityTooLarge, "The diagram exceeds the 6 MB limit.")
		}
		return input, problem(http.StatusBadRequest, "Invalid JSON request.")
	}
	if json.Unmarshal(body, &input) != nil {
		return input, problem(http.StatusBadRequest, "Invalid JSON request.")
	}
	if input.Revision == nil || *input.Revision < 0 || *input.Revision >= maxRevision {
		return input, problem(http.StatusUnprocessableEntity, "A valid revision is required.")
	}
	return input, nil
}

func validDocument(id string, raw json.RawMessage) bool {
	var value struct {
		metadata
		Format  string            `json:"format"`
		Version int               `json:"version"`
		Mode    string            `json:"mode"`
		Objects []json.RawMessage `json:"objects"`
		Icons   []json.RawMessage `json:"icons"`
		Nodes   []json.RawMessage `json:"nodes"`
		Edges   []json.RawMessage `json:"edges"`
		Groups  []json.RawMessage `json:"groups"`
		Notes   []json.RawMessage `json:"notes"`
	}
	return json.Unmarshal(raw, &value) == nil &&
		value.ID == id && value.Format == "diagram-ic" && value.Version == 1 && strings.TrimSpace(value.Name) != "" &&
		value.Icons != nil && len(value.Icons) <= 32 && value.Nodes != nil && len(value.Nodes) <= 400 &&
		value.Edges != nil && len(value.Edges) <= 900 && value.Groups != nil && len(value.Groups) <= 80 &&
		value.Notes != nil && len(value.Notes) <= 100 &&
		(value.Mode != "whiteboard" || (value.Objects != nil && len(value.Objects) <= 1000))
}

func (s *storage) update(w http.ResponseWriter, r *http.Request, id string) error {
	input, err := readChange(w, r)
	if err != nil {
		return err
	}
	archive := r.Method == http.MethodPatch
	if archive && input.Archived == nil {
		return problem(http.StatusUnprocessableEntity, "An archive state is required.")
	}
	if !archive && !validDocument(id, input.Diagram) {
		return problem(http.StatusUnprocessableEntity, "A valid DiagClaw document with a matching ID is required.")
	}

	s.mutex.Lock()
	defer s.mutex.Unlock()
	current, err := s.read(r.Context(), id)
	if err != nil {
		return err
	}
	status := http.StatusOK
	if current == nil {
		if archive {
			return problem(http.StatusNotFound, "Diagram not found.")
		}
		current = &record{History: []snapshot{}}
		status = http.StatusCreated
	}
	if current.Revision != *input.Revision {
		return problem(http.StatusConflict, "The server has a newer version. Reopen it or publish a new copy.")
	}
	if archive {
		current.Archived = *input.Archived
	} else {
		if current.Archived {
			return problem(http.StatusConflict, "Restore the archived diagram before publishing edits.")
		}
		if current.Revision > 0 {
			current.History = append([]snapshot{current.snapshot}, current.History...)
			if len(current.History) > historyLimit {
				current.History = current.History[:historyLimit]
			}
		}
		current.Diagram = input.Diagram
	}
	current.Revision++
	if err := s.write(r.Context(), id, *input.Revision, current); err != nil {
		return err
	}
	writeJSON(w, status, map[string]any{"revision": current.Revision, "archived": current.Archived})
	return nil
}

func (s *storage) read(ctx context.Context, id string) (*record, error) {
	if s.database != nil {
		return s.database.readSnapshot(ctx, id)
	}
	return readSnapshotFile(s.directory, id)
}

func readSnapshotFile(directory, id string) (*record, error) {
	data, err := os.ReadFile(filepath.Join(directory, id+".json"))
	if errors.Is(err, os.ErrNotExist) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	var value record
	if err := json.Unmarshal(data, &value); err != nil {
		return nil, fmt.Errorf("read revision: %w", err)
	}
	return &value, nil
}

func (s *storage) write(ctx context.Context, id string, expected int64, value *record) error {
	if s.database != nil {
		saved, err := s.database.writeSnapshot(ctx, id, expected, value)
		if err != nil {
			return err
		}
		if !saved {
			return problem(http.StatusConflict, "The server has a newer version. Reopen it or publish a new copy.")
		}
		return nil
	}
	return writeJSONFile(filepath.Join(s.directory, id+".json"), value)
}

func writeJSONFile(path string, value any) error {
	directory := filepath.Dir(path)
	if err := os.MkdirAll(directory, 0o700); err != nil {
		return err
	}
	temp, err := os.CreateTemp(directory, ".diagram-*.tmp")
	if err != nil {
		return err
	}
	defer os.Remove(temp.Name())
	if err = json.NewEncoder(temp).Encode(value); err == nil {
		err = temp.Sync()
	}
	closeErr := temp.Close()
	if err != nil {
		return err
	}
	if closeErr != nil {
		return closeErr
	}
	return os.Rename(temp.Name(), path)
}
