package main

import (
	"bytes"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"sync"
	"testing"
	"testing/fstest"
)

const testToken = "diagram-integration-token"

func request(handler http.Handler, method, path, token string, body any, cookies ...*http.Cookie) *httptest.ResponseRecorder {
	payload, _ := json.Marshal(body)
	req := httptest.NewRequest(method, path, bytes.NewReader(payload))
	for _, cookie := range cookies {
		req.AddCookie(cookie)
	}
	if token != "" {
		req.Header.Set("Authorization", "Bearer "+token)
	}
	if body != nil {
		req.Header.Set("Content-Type", "application/json")
	}
	response := httptest.NewRecorder()
	handler.ServeHTTP(response, req)
	return response
}

func fixture(name string) map[string]any {
	return map[string]any{
		"format": "diagram-ic", "version": 1, "id": "architecture", "name": name, "updatedAt": "2026-12-14T08:00:00.000Z",
		"icons": []any{}, "nodes": []any{}, "edges": []any{}, "groups": []any{}, "notes": []any{},
	}
}

func TestStorageRevisions(t *testing.T) {
	directory := t.TempDir()
	handler := testHandler(t, directory, false, fstest.MapFS{})
	cookie := registerTestUser(t, handler)
	const route = "/api/storage/architecture"
	write := func(revision int, document map[string]any) int {
		return request(handler, http.MethodPut, route, testToken,
			map[string]any{"revision": revision, "diagram": document}, cookie).Code
	}
	if result := request(handler, http.MethodGet, "/api/storage/status", "", nil, cookie); result.Code != 200 || !bytes.Contains(result.Body.Bytes(), []byte("true")) {
		t.Fatalf("health: %d %s", result.Code, result.Body)
	}
	if result := request(handler, http.MethodGet, "/api/storage", "", nil, cookie); result.Code != http.StatusUnauthorized {
		t.Fatalf("unauthorized storage read returned %d", result.Code)
	}
	if status := write(0, fixture("Version one")); status != http.StatusCreated {
		t.Fatalf("create returned %d", status)
	}

	results := make(chan int, 2)
	var workers sync.WaitGroup
	for _, name := range []string{"Version two A", "Version two B"} {
		workers.Add(1)
		go func(name string) {
			defer workers.Done()
			results <- write(1, fixture(name))
		}(name)
	}
	workers.Wait()
	close(results)
	statuses := map[int]int{}
	for status := range results {
		statuses[status]++
	}
	if statuses[http.StatusOK] != 1 || statuses[http.StatusConflict] != 1 {
		t.Fatalf("concurrent writes returned %v", statuses)
	}
	invalid := fixture("Invalid diagram")
	invalid["nodes"] = false
	if status := write(2, invalid); status != http.StatusUnprocessableEntity {
		t.Fatalf("overwriting with an invalid document returned %d", status)
	}
	data, err := os.ReadFile(filepath.Join(directory, "architecture.json"))
	if err != nil {
		t.Fatal(err)
	}
	var saved record
	if err := json.Unmarshal(data, &saved); err != nil || saved.Revision != 2 || len(saved.History) != 1 {
		t.Fatalf("saved record changed after failed updates: %s (%v)", data, err)
	}
	backup := request(handler, http.MethodGet, route+"/history/1", testToken, nil, cookie)
	if backup.Code != 200 || !bytes.Contains(backup.Body.Bytes(), []byte("Version one")) {
		t.Fatalf("backup: %d %s", backup.Code, backup.Body)
	}
	archive := request(handler, http.MethodPatch, route, testToken, map[string]any{"revision": 2, "archived": true}, cookie)
	if archive.Code != 200 || write(3, fixture("Archived")) != http.StatusConflict {
		t.Fatalf("archive did not protect the document: %d %s", archive.Code, archive.Body)
	}
	if err := os.WriteFile(filepath.Join(directory, "broken.json"), []byte("{"), 0o600); err != nil {
		t.Fatal(err)
	}
	list := request(handler, http.MethodGet, "/api/storage", testToken, nil, cookie)
	var summary struct {
		Diagrams []listing `json:"diagrams"`
	}
	if err := json.Unmarshal(list.Body.Bytes(), &summary); list.Code != 200 || err != nil ||
		len(summary.Diagrams) != 1 || !summary.Diagrams[0].Archived || summary.Diagrams[0].Revision != 3 {
		t.Fatalf("list: %d %s (%v)", list.Code, list.Body, err)
	}
}

func TestExistingSnapshotAndReactEntry(t *testing.T) {
	directory := t.TempDir()
	old, err := json.Marshal(map[string]any{"revision": 1, "diagram": fixture("Legacy record"), "history": []any{}})
	if err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(directory, "architecture.json"), old, 0o600); err != nil {
		t.Fatal(err)
	}
	frontend := fstest.MapFS{
		"index.html": &fstest.MapFile{Data: []byte("<div id=\"root\"></div>")},
		"sw.js":      &fstest.MapFile{Data: []byte("/* worker */")},
	}
	handler := testHandler(t, directory, false, frontend)
	for _, path := range []string{"/", "/editor?id=architecture", "/login", "/register"} {
		result := request(handler, http.MethodGet, path, "", nil)
		if result.Code != 200 || !bytes.Contains(result.Body.Bytes(), []byte("id=\"root\"")) {
			t.Fatalf("React entry %s: %d %s", path, result.Code, result.Body)
		}
	}
	worker := request(handler, http.MethodGet, "/sw.mjs", "", nil)
	if worker.Code != 200 || worker.Body.String() != "/* worker */" {
		t.Fatalf("worker migration: %d %s", worker.Code, worker.Body)
	}
	cookie := registerTestUser(t, handler)
	result := request(handler, http.MethodGet, "/api/storage/architecture", testToken, nil, cookie)
	if result.Code != 200 || !bytes.Contains(result.Body.Bytes(), []byte("Legacy record")) {
		t.Fatalf("legacy record: %d %s", result.Code, result.Body)
	}
}
