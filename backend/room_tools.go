package main

import (
	"crypto/rand"
	"crypto/subtle"
	"encoding/json"
	"net/http"
	"strconv"
	"strings"
	"time"
)

type viewport struct {
	X      float64 `json:"x"`
	Y      float64 `json:"y"`
	Zoom   float64 `json:"zoom"`
	Parent string  `json:"parent"`
}

type discussion struct {
	ID     string `json:"id"`
	Node   string `json:"node"`
	Author string `json:"author"`
	Text   string `json:"text"`
	At     string `json:"at"`
}

type checkpoint struct {
	Revision  int64           `json:"revision"`
	At        string          `json:"at"`
	Author    string          `json:"author"`
	Summary   string          `json:"summary"`
	Board     json.RawMessage `json:"board,omitempty"`
	Available bool            `json:"available"`
}

type roomExtras struct {
	GuestHash string        `json:"guestHash,omitempty"`
	History   []checkpoint  `json:"history,omitempty"`
	Comments  []discussion  `json:"comments,omitempty"`
	Workshop  workshopState `json:"workshop,omitempty"`
}

func (record *roomRecord) remember(name string, changes []boardChange) {
	var board map[string]json.RawMessage
	_ = json.Unmarshal(record.Board, &board)
	var parts []string
	for _, change := range changes {
		if len(parts) == 4 {
			parts = append(parts, "+"+strconv.Itoa(len(changes)-4)+" more")
			break
		}
		titleField := "label"
		if change.Kind == "objects" {
			titleField = "text"
		}
		label := rawString(change.Values[titleField])
		if label == "" && change.Kind != "diagram" {
			var entries []boardObject
			_ = json.Unmarshal(board[change.Kind], &entries)
			for _, entry := range entries {
				if rawString(entry["id"]) == change.ID {
					label = rawString(entry[titleField])
					if label == "" && change.Kind == "objects" {
						label = rawString(entry["type"])
					}
					break
				}
			}
		}
		if label == "" {
			label = rawString(change.Values["type"])
			if label == "" {
				label = change.ID
			}
		}
		if len([]rune(label)) > 100 {
			label = string([]rune(label)[:100])
		}
		action := map[string]string{"add": "Added", "patch": "Updated", "delete": "Deleted"}[change.Action]
		parts = append(parts, strings.TrimSpace(action+" "+strings.TrimSuffix(change.Kind, "s")+" "+label))
	}
	entry := checkpoint{record.Revision, time.Now().UTC().Format(time.RFC3339Nano), name, strings.Join(parts, ", "), record.Board, true}
	history := append([]checkpoint{entry}, record.Extras.History...)
	history = history[:min(len(history), 150)]
	size := 0
	for i := range history {
		size += len(history[i].Board)
		if size > 8<<20 || i >= 30 {
			history[i].Board = nil
			history[i].Available = false
		}
	}
	record.Extras.History = history
}

// Guest access is a separate, revocable read capability. Never join the room or issue a session.
func (c *collaboration) guest(w http.ResponseWriter, r *http.Request) error {
	id := strings.TrimSuffix(strings.TrimPrefix(r.URL.Path, collaborationPath+"/"), "/guest")
	denied := problem(403, "This guest link is invalid or has been revoked.")
	if !diagramID.MatchString(id) {
		return denied
	}
	var input struct {
		Token string `json:"token"`
	}
	if err := readRoomInput(w, r, &input, 512); err != nil {
		return err
	}
	room, err := c.room(r.Context(), id)
	if err != nil {
		return denied
	}
	if err = c.refreshRoom(r.Context(), room); err != nil {
		return err
	}
	room.mu.Lock()
	defer room.mu.Unlock()
	if input.Token == "" || subtle.ConstantTimeCompare([]byte(digestToken(input.Token)), []byte(room.record.Extras.GuestHash)) != 1 {
		return denied
	}
	writeJSON(w, 200, map[string]any{"board": room.record.Board, "revision": room.record.Revision})
	return nil
}

func (c *collaboration) roomTools(w http.ResponseWriter, r *http.Request, room *liveRoom, user profile, tool string) error {
	room.mu.Lock()
	defer room.mu.Unlock()
	next := room.record
	switch {
	case tool == "history" && r.Method == http.MethodGet:
		if rev := r.URL.Query().Get("revision"); rev != "" {
			for _, item := range next.Extras.History {
				if item.Available && strconv.FormatInt(item.Revision, 10) == rev {
					writeJSON(w, 200, item.Board)
					return nil
				}
			}
			return problem(404, "This snapshot has expired.")
		}
		list := append([]checkpoint{}, next.Extras.History...)
		for i := range list {
			list[i].Board = nil
		}
		writeJSON(w, 200, list)
	case tool == "guest-link" && r.Method == http.MethodPost:
		if user.ID != next.Owner {
			return problem(403, "Only the board owner can manage guest links.")
		}
		var input struct {
			Revoke bool `json:"revoke"`
		}
		if err := readRoomInput(w, r, &input, 512); err != nil {
			return err
		}
		token := ""
		next.Extras.GuestHash = ""
		if !input.Revoke {
			token = rand.Text() + rand.Text()
			next.Extras.GuestHash = digestToken(token)
		}
		if err := c.saveRoom(r.Context(), room, next); err != nil {
			return err
		}
		writeJSON(w, 200, map[string]string{"token": token})
	case tool == "comments" && r.Method == http.MethodGet:
		writeJSON(w, 200, append([]discussion{}, next.Extras.Comments...))
	case tool == "comments" && r.Method == http.MethodPost:
		if !next.Members[user.ID] {
			return problem(403, "Edit access required.")
		}
		var input struct {
			Node string `json:"node"`
			Text string `json:"text"`
		}
		if err := readRoomInput(w, r, &input, 8192); err != nil {
			return err
		}
		input.Text = strings.TrimSpace(input.Text)
		var board struct {
			Mode           string
			Nodes, Objects []struct{ ID string }
		}
		if input.Text == "" || len([]rune(input.Text)) > 1000 || json.Unmarshal(next.Board, &board) != nil {
			return problem(422, "Invalid comment.")
		}
		found := false
		targets := board.Nodes
		if board.Mode == "whiteboard" {
			targets = board.Objects
		}
		for _, item := range targets {
			if item.ID == input.Node {
				found = true
				break
			}
		}
		if !found {
			return problem(404, "Component not found.")
		}
		msg := discussion{rand.Text(), input.Node, user.Name, input.Text, time.Now().UTC().Format(time.RFC3339Nano)}
		list := append([]discussion{msg}, next.Extras.Comments...)
		next.Extras.Comments = list[:min(500, len(list))]
		if err := c.saveRoom(r.Context(), room, next); err != nil {
			return err
		}
		room.broadcast("comment", msg, true)
		writeJSON(w, 200, msg)
	default:
		return problem(405, "Method not allowed.")
	}
	return nil
}
