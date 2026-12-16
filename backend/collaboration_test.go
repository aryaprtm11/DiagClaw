package main

import (
	"bufio"
	"bytes"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"testing/fstest"
	"time"
)

func TestColorPerActiveAccount(t *testing.T) {
	room := liveRoom{streams: make(map[string]*subscriber)}
	for i := range 32 {
		user := fmt.Sprint(i)
		if room.colorIndex(user) != i {
			t.Fatal("duplicate active color")
		}
		room.streams[user] = &subscriber{memberCursor: memberCursor{UserID: user, ColorIndex: i}}
	}
	delete(room.streams, "3")
	if room.colorIndex("new") != 3 || room.colorIndex("7") != 7 {
		t.Fatal("color assignment changed for an active account")
	}
}

func TestSharedBoardEditsAndPresence(t *testing.T) {
	directory := t.TempDir()
	handler := testHandler(t, directory, false, fstest.MapFS{})
	owner := registerTestUser(t, handler)
	registration := request(handler, http.MethodPost, "/api/auth/register", "", map[string]string{
		"name": "Guest Editor", "email": "guest@example.com", "password": "x",
	})
	if registration.Code != http.StatusCreated {
		t.Fatalf("guest registration: %d %s", registration.Code, registration.Body)
	}
	guest := registration.Result().Cookies()[0]
	var session sessionView
	if err := json.Unmarshal(registration.Body.Bytes(), &session); err != nil {
		t.Fatal(err)
	}
	diagram := fixture("Shared diagram")
	diagram["nodes"] = []map[string]any{{"id": "server", "type": "server", "label": "Server", "x": 0, "y": 0}}
	created := request(handler, http.MethodPost, collaborationPath, "", map[string]any{"diagram": diagram}, owner)
	var access map[string]string
	if created.Code != http.StatusCreated || json.Unmarshal(created.Body.Bytes(), &access) != nil || access["invite"] == "" {
		t.Fatalf("create shared board: %d %s", created.Code, created.Body)
	}
	path := collaborationPath + "/" + access["id"]
	if result := request(handler, http.MethodGet, path, "", nil, guest); result.Code != http.StatusForbidden {
		t.Fatalf("guest accessed the board before joining: %d", result.Code)
	}
	if result := request(handler, http.MethodPost, path+"/join", "", access, guest); result.Code != http.StatusOK {
		t.Fatalf("join shared board: %d %s", result.Code, result.Body)
	}

	server := httptest.NewServer(handler)
	defer server.Close()
	client := &http.Client{Timeout: 5 * time.Second}
	stream := func(id string, cookie *http.Cookie) (*http.Response, *bufio.Scanner) {
		t.Helper()
		req, err := http.NewRequest(http.MethodGet, server.URL+path+"/events?client="+id, nil)
		if err != nil {
			t.Fatal(err)
		}
		req.AddCookie(cookie)
		response, err := client.Do(req)
		if err != nil {
			t.Fatal(err)
		}
		if response.StatusCode != http.StatusOK || !strings.HasPrefix(response.Header.Get("Content-Type"), "text/event-stream") {
			response.Body.Close()
			t.Fatalf("stream: %d %v", response.StatusCode, response.Header)
		}
		return response, bufio.NewScanner(response.Body)
	}
	ownerStream, ownerEvents := stream("owner-tab", owner)
	defer ownerStream.Body.Close()
	readBoardEvent(t, ownerEvents, "snapshot", "Shared diagram")
	guestStream, guestEvents := stream("guest-tab", guest)
	defer guestStream.Body.Close()
	readBoardEvent(t, guestEvents, "snapshot", "Workspace Owner")
	if response := request(handler, http.MethodPost, path+"/cursor", "", map[string]any{
		"clientId": "guest-tab", "x": 31, "y": 50, "visible": true,
		"laser": []map[string]any{{"id": "guest-laser", "x": 31, "y": 50}},
	}, guest); response.Code != http.StatusNoContent {
		t.Fatalf("cursor update: %d %s", response.Code, response.Body)
	}
	readBoardEvent(t, ownerEvents, "peer", `"laser":[{"id":"guest-laser","x":31,"y":50}]`)

	edit := func(cookie *http.Cookie, id string, sequence int, values, expected map[string]string) *httptest.ResponseRecorder {
		return request(handler, http.MethodPost, path+"/changes", "", map[string]any{
			"clientId": id, "sequence": sequence, "changes": []map[string]any{{
				"kind": "diagram", "action": "patch", "values": values, "expected": expected,
			}},
		}, cookie)
	}
	setRole := func(cookie *http.Cookie, role string, status int) {
		t.Helper()
		result := request(handler, http.MethodPost, path+"/access", "", map[string]string{"userId": session.User.ID, "role": role}, cookie)
		if result.Code != status {
			t.Fatalf("set access: %d %s", result.Code, result.Body)
		}
	}
	if edit(guest, "guest-tab", 1, map[string]string{"name": "Denied"}, nil).Code != http.StatusForbidden {
		t.Fatal("a new viewer edited the board")
	}
	setRole(guest, "edit", http.StatusForbidden)
	setRole(owner, "owner", http.StatusUnprocessableEntity)
	setRole(owner, "edit", http.StatusOK)
	readBoardEvent(t, guestEvents, "access", `"role":"edit"`)
	responses := make(chan *httptest.ResponseRecorder, 2)
	go func() {
		responses <- edit(owner, "owner-tab", 1, map[string]string{"name": "Owner title"}, nil)
	}()
	go func() {
		responses <- edit(guest, "guest-tab", 1, map[string]string{"description": "Guest notes", "font": "Poppins"}, nil)
	}()
	for range 2 {
		if response := <-responses; response.Code != http.StatusOK {
			t.Fatalf("concurrent edit: %d %s", response.Code, response.Body)
		}
	}
	readBoardEvent(t, ownerEvents, "edit", `"revision":1`)
	readBoardEvent(t, ownerEvents, "edit", `"revision":2`)
	readBoardEvent(t, guestEvents, "edit", `"revision":1`)
	readBoardEvent(t, guestEvents, "edit", `"revision":2`)
	duplicate := edit(owner, "owner-tab", 1, map[string]string{"name": "Duplicate title"}, nil)
	if duplicate.Code != http.StatusOK || !bytes.Contains(duplicate.Body.Bytes(), []byte(`"revision":2`)) {
		t.Fatalf("duplicate applied again: %d %s", duplicate.Code, duplicate.Body)
	}
	undo := edit(owner, "owner-tab", 2, map[string]string{"name": "Shared diagram"}, map[string]string{"name": "An old title"})
	if undo.Code != http.StatusOK {
		t.Fatalf("conditional undo: %d %s", undo.Code, undo.Body)
	}
	resize := request(handler, http.MethodPost, path+"/changes", "", map[string]any{
		"clientId": "guest-tab", "sequence": 2, "changes": []map[string]any{{
			"kind": "nodes", "id": "server", "action": "patch", "values": map[string]any{"scale": 1.75, "subtitle": "Web\nPrimary"},
		}},
	}, guest)
	if resize.Code != http.StatusOK {
		t.Fatalf("resize component: %d %s", resize.Code, resize.Body)
	}
	readBoardEvent(t, ownerEvents, "edit", `"scale":1.75`)
	setRole(owner, "view", http.StatusOK)
	readBoardEvent(t, guestEvents, "access", `"role":"view"`)
	if edit(guest, "guest-tab", 3, map[string]string{"name": "Denied"}, nil).Code != http.StatusForbidden {
		t.Fatal("revoked editor could still edit")
	}
	guestStream.Body.Close()
	readBoardEvent(t, ownerEvents, "gone", `"guest-tab"`)

	data, err := os.ReadFile(filepath.Join(directory, "collaboration", "rooms", access["id"]+".json"))
	if err != nil {
		t.Fatal(err)
	}
	if bytes.Contains(data, []byte(access["invite"])) || !bytes.Contains(data, []byte("Guest notes")) || !bytes.Contains(data, []byte("Owner title")) ||
		!bytes.Contains(data, []byte(`"font":"Poppins"`)) || !bytes.Contains(data, []byte(`"subtitle":"Web\nPrimary"`)) ||
		!bytes.Contains(data, []byte(`"scale":1.75`)) || bytes.Contains(data, []byte("guest-laser")) {
		t.Fatal("persisted room lost an edit, contains the raw invite, or contains temporary laser data")
	}
	restarted := testHandler(t, directory, false, fstest.MapFS{})
	if result := request(restarted, http.MethodPost, path+"/join", "", access, guest); result.Code != http.StatusOK ||
		!bytes.Contains(result.Body.Bytes(), []byte(`"canEdit":false`)) {
		t.Fatal("rejoining changed view access")
	}
	if response := request(restarted, http.MethodGet, collaborationPath, "", nil, guest); response.Code != http.StatusOK ||
		!bytes.Contains(response.Body.Bytes(), []byte("Owner title")) {
		t.Fatalf("shared board not listed after restart: %d %s", response.Code, response.Body)
	}
}

func readBoardEvent(t *testing.T, stream *bufio.Scanner, kind, content string) {
	t.Helper()
	var event string
	for stream.Scan() {
		line := stream.Text()
		if name, ok := strings.CutPrefix(line, "event: "); ok {
			event = name
		}
		if event == kind && strings.HasPrefix(line, "data: ") && strings.Contains(line, content) {
			return
		}
	}
	t.Fatalf("missing %s event containing %s: %v", kind, content, stream.Err())
}
