package main

import (
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"testing/fstest"
)

func TestRoomToolsAndGuestIsolation(t *testing.T) {
	directory := t.TempDir()
	handler := testHandler(t, directory, false, fstest.MapFS{})
	owner := registerTestUser(t, handler)
	board := fixture("Team")
	board["nodes"] = []map[string]string{{"id": "db", "label": "Database"}}
	created := request(handler, "POST", collaborationPath, "", map[string]any{"diagram": board}, owner)
	var room map[string]string
	if json.Unmarshal(created.Body.Bytes(), &room) != nil || room["id"] == "" {
		t.Fatal(created.Body)
	}
	path := collaborationPath + "/" + room["id"]
	issue := request(handler, "POST", path+"/guest-link", "", map[string]bool{}, owner)
	var link map[string]string
	if json.Unmarshal(issue.Body.Bytes(), &link) != nil || link["token"] == "" {
		t.Fatal(issue.Body)
	}
	if r := request(handler, "POST", path+"/guest", "", map[string]string{"token": room["invite"]}); r.Code != 403 {
		t.Fatal("member invite accepted as a guest token")
	}
	comment := request(handler, "POST", path+"/comments", "", map[string]string{"node": "db", "text": "@Team private message"}, owner)
	if comment.Code != 200 {
		t.Fatal(comment.Body)
	}
	batch := map[string]any{"clientId": "client1", "sequence": 1, "changes": []map[string]any{
		{"kind": "nodes", "action": "patch", "id": "db", "values": map[string]any{
			"ip": "10.0.0.4", "locked": true, "label": "DB1", "services": []string{"PostgreSQL", "PgBouncer"},
		}},
	}}
	if r := request(handler, "POST", path+"/changes", "", batch, owner); r.Code != 200 {
		t.Fatal(r.Body)
	}
	handler = testHandler(t, directory, false, fstest.MapFS{})
	view := request(handler, "POST", path+"/guest", "", link)
	if !strings.Contains(view.Body.String(), `"services":["PostgreSQL","PgBouncer"]`) {
		t.Fatal("service list not preserved after restart")
	}
	if view.Code != 200 || !strings.Contains(view.Body.String(), "DB1") || strings.Contains(view.Body.String(), "private message") || strings.Contains(view.Body.String(), "Database") {
		t.Fatal(view.Body)
	}
	if r := request(handler, "GET", path+"/history", "", nil); r.Code != 401 {
		t.Fatal("anonymous history access")
	}
	if r := request(handler, "POST", path+"/changes", "", batch); r.Code != 401 {
		t.Fatal("anonymous edit")
	}
	history := request(handler, "GET", path+"/history", "", nil, owner)
	var list []checkpoint
	if json.Unmarshal(history.Body.Bytes(), &list) != nil || len(list) != 1 || !list[0].Available || list[0].Board != nil || list[0].Author != "Workspace Owner" {
		t.Fatal(history.Body)
	}
	previous := request(handler, "GET", fmt.Sprintf("%s/history?revision=%d", path, list[0].Revision), "", nil, owner)
	if !strings.Contains(previous.Body.String(), "Database") {
		t.Fatal(previous.Body)
	}
	if r := request(handler, "POST", path+"/guest-link", "", map[string]bool{"revoke": true}, owner); r.Code != 200 {
		t.Fatal(r.Body)
	}
	if r := request(handler, "POST", path+"/guest", "", link); r.Code != 403 {
		t.Fatal("revoked link still usable")
	}
}

func TestPrometheusStatus(t *testing.T) {
	handler := testHandler(t, t.TempDir(), false, fstest.MapFS{})
	user := registerTestUser(t, handler)
	input := map[string]any{"instances": []string{"db:9090", "api:9090"}}
	mock := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/api/v1/query" || r.URL.Query().Get("query") != "min by (instance) (up)" || r.Header.Get("Authorization") != "Bearer example" {
			t.Error("unexpected query")
		}
		fmt.Fprint(w, `{"status":"success","data":{"result":[{"metric":{"instance":"db:9090"},"value":[11,"1"]},{"metric":{"instance":"api:9090"},"value":[11,"0"]},{"metric":{"instance":"other"},"value":[11,"1"]}]}}`)
	}))
	defer mock.Close()
	t.Setenv("DIAGCLAW_PROMETHEUS_URL", mock.URL)
	t.Setenv("DIAGCLAW_PROMETHEUS_TOKEN", "example")
	t.Setenv("DIAGCLAW_MONITOR_USERS", "")
	if r := request(handler, "POST", "/api/monitor", "", input, user); !strings.Contains(r.Body.String(), `"enabled":false`) {
		t.Fatal(r.Body)
	}
	t.Setenv("DIAGCLAW_MONITOR_USERS", "owner@example.com")
	if r := request(handler, "POST", "/api/monitor", "", input); r.Code != 401 {
		t.Fatal("anonymous monitoring")
	}
	result := request(handler, "POST", "/api/monitor", "", input, user)
	for _, value := range []string{`"db:9090":"Online"`, `"api:9090":"Offline"`} {
		if !strings.Contains(result.Body.String(), value) || strings.Contains(result.Body.String(), "other") {
			t.Fatal(result.Body)
		}
	}
	mock.Close()
	if r := request(handler, "POST", "/api/monitor", "", input, user); r.Code != 502 {
		t.Fatal(r.Code)
	}
}
