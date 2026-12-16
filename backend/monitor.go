package main

import (
	"encoding/json"
	"io"
	"net/http"
	"net/url"
	"os"
	"strings"
	"time"
)

// Only query the configured server and a fixed metric, never an address supplied by a diagram.
func monitor(w http.ResponseWriter, r *http.Request, auth *authentication) error {
	session, ok, err := auth.current(r)
	if err != nil {
		return err
	}
	if !ok {
		return problem(401, "Sign in to continue.")
	}
	if r.Method != http.MethodPost {
		return problem(405, "Method not allowed.")
	}
	base := strings.TrimRight(os.Getenv("DIAGCLAW_PROMETHEUS_URL"), "/")
	allowed := false
	for _, email := range strings.Split(os.Getenv("DIAGCLAW_MONITOR_USERS"), ",") {
		if strings.EqualFold(strings.TrimSpace(email), session.User.Email) {
			allowed = true
			break
		}
	}
	if !allowed || base == "" {
		writeJSON(w, 200, map[string]bool{"enabled": false})
		return nil
	}
	var input struct {
		Instances []string `json:"instances"`
	}
	if err := readRoomInput(w, r, &input, 256<<10); err != nil {
		return err
	}
	if len(input.Instances) > 400 {
		return problem(422, "Too many instances.")
	}
	wanted := map[string]bool{}
	for _, instance := range input.Instances {
		if instance != "" {
			wanted[instance] = true
		}
	}
	status := map[string]string{}
	if len(wanted) > 0 {
		failed := problem(502, "Prometheus is unavailable.")
		req, err := http.NewRequestWithContext(r.Context(), "GET", base+"/api/v1/query?query="+url.QueryEscape("min by (instance) (up)"), nil)
		if err != nil {
			return failed
		}
		if token := os.Getenv("DIAGCLAW_PROMETHEUS_TOKEN"); token != "" {
			req.Header.Set("Authorization", "Bearer "+token)
		}
		client := http.Client{Timeout: 5 * time.Second, CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}
		res, err := client.Do(req)
		if err != nil {
			return failed
		}
		defer res.Body.Close()
		var data struct {
			Status string
			Data   struct {
				Result []struct {
					Metric map[string]string
					Value  []json.RawMessage
				}
			}
		}
		if res.StatusCode != 200 || json.NewDecoder(io.LimitReader(res.Body, 4<<20)).Decode(&data) != nil || data.Status != "success" {
			return failed
		}
		for _, row := range data.Data.Result {
			id := row.Metric["instance"]
			if wanted[id] && len(row.Value) == 2 {
				switch rawString(row.Value[1]) {
				case "1":
					status[id] = "Online"
				case "0":
					status[id] = "Offline"
				}
			}
		}
	}
	writeJSON(w, 200, map[string]any{"enabled": true, "statuses": status})
	return nil
}
