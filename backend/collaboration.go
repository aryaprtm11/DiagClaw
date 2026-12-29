package main

import (
	"context"
	"crypto/rand"
	"crypto/subtle"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"maps"
	"mime"
	"net/http"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"sync"
	"time"
)

const collaborationPath = "/api/collab/rooms"

type roomRecord struct {
	Extras     roomExtras `json:"extras"`
	ID         string     `json:"id"`
	Owner      string     `json:"owner"`
	InviteHash string     `json:"inviteHash"`
	// A present key grants membership. Existing true entries retain edit access.
	Members   map[string]bool   `json:"members"`
	Board     json.RawMessage   `json:"board"`
	Revision  int64             `json:"revision"`
	UpdatedAt string            `json:"updatedAt"`
	Clients   map[string]client `json:"clients"`
}

type client struct {
	User string `json:"user"`
	Seq  int64  `json:"seq"`
}

type roomSummary struct {
	Mode      string `json:"mode,omitempty"`
	ID        string `json:"id"`
	Name      string `json:"name"`
	UpdatedAt string `json:"updatedAt"`
	Owner     bool   `json:"owner"`
	CanEdit   bool   `json:"canEdit"`
}

type editBatch struct {
	ClientID string        `json:"clientId"`
	Sequence int64         `json:"sequence"`
	Changes  []boardChange `json:"changes"`
}

type cursor struct {
	View    *viewport `json:"view,omitempty"`
	X       float64   `json:"x"`
	Y       float64   `json:"y"`
	Visible bool      `json:"visible"`
}

type memberCursor struct {
	ClientID   string `json:"clientId"`
	UserID     string `json:"userId"`
	Name       string `json:"name"`
	ColorIndex int    `json:"colorIndex"`
	Role       string `json:"role"`
	cursor
}

type laserSample struct {
	ID string  `json:"id"`
	X  float64 `json:"x"`
	Y  float64 `json:"y"`
}

type subscriber struct {
	memberCursor
	last   time.Time
	events chan roomEvent
}

type roomEvent struct {
	kind string
	json []byte
}

type liveRoom struct {
	mu         sync.Mutex
	record     roomRecord
	generation int64
	streams    map[string]*subscriber
}

type collaboration struct {
	directory string
	database  *postgresStore
	mu        sync.Mutex
	rooms     map[string]*liveRoom
}

func newCollaboration(directory string, database *postgresStore) *collaboration {
	return &collaboration{directory: directory, database: database, rooms: make(map[string]*liveRoom)}
}

func (c *collaboration) path(id string) string { return filepath.Join(c.directory, id+".json") }

func (c *collaboration) room(ctx context.Context, id string) (*liveRoom, error) {
	c.mu.Lock()
	room := c.rooms[id]
	c.mu.Unlock()
	if room != nil {
		return room, nil
	}
	var value roomRecord
	var generation int64
	var err error
	if c.database != nil {
		value, generation, err = c.database.readRoom(ctx, id)
	} else {
		value, err = readRoomFile(c.directory, id)
	}
	if err != nil {
		return nil, err
	}
	c.mu.Lock()
	defer c.mu.Unlock()
	if room = c.rooms[id]; room == nil {
		room = &liveRoom{record: value, generation: generation, streams: make(map[string]*subscriber)}
		c.rooms[id] = room
	}
	return room, nil
}

func readRoomFile(directory, id string) (roomRecord, error) {
	var value roomRecord
	data, err := os.ReadFile(filepath.Join(directory, id+".json"))
	if errors.Is(err, os.ErrNotExist) {
		return value, problem(http.StatusNotFound, "Shared board not found.")
	}
	if err != nil {
		return value, err
	}
	err = json.Unmarshal(data, &value)
	return value, err
}

func (c *collaboration) refreshRoom(ctx context.Context, room *liveRoom) error {
	if c.database == nil {
		return nil
	}
	room.mu.Lock()
	defer room.mu.Unlock()
	var generation int64
	err := c.database.QueryRowContext(ctx, "SELECT generation FROM diagclaw_rooms WHERE id = $1", room.record.ID).Scan(&generation)
	if err != nil || room.generation == generation {
		return err
	}
	value, generation, err := c.database.readRoom(ctx, room.record.ID)
	if err != nil {
		return err
	}
	if value.Revision != room.record.Revision || !maps.Equal(value.Members, room.record.Members) {
		// Reconnected streams receive the latest board and their acknowledged edit sequence.
		for id, stream := range room.streams {
			delete(room.streams, id)
			close(stream.events)
		}
	}
	room.record, room.generation = value, generation
	return nil
}

// The caller holds room.mu to keep durable writes and stream events in order.
func (c *collaboration) saveRoom(ctx context.Context, room *liveRoom, value roomRecord) error {
	if c.database != nil {
		saved, err := c.database.writeRoom(ctx, value, room.generation)
		if err != nil {
			return err
		}
		if !saved {
			return problem(http.StatusConflict, "Reconnect to get the latest board state.")
		}
		room.generation++
	} else if err := writeJSONFile(c.path(value.ID), value); err != nil {
		return err
	}
	room.record = value
	return nil
}

func readRoomInput(w http.ResponseWriter, r *http.Request, input any, maxBytes int64) error {
	media, _, _ := mime.ParseMediaType(r.Header.Get("Content-Type"))
	if media != "application/json" {
		return problem(http.StatusUnsupportedMediaType, "A JSON request body is required.")
	}
	body, err := io.ReadAll(http.MaxBytesReader(w, r.Body, maxBytes))
	var limit *http.MaxBytesError
	if errors.As(err, &limit) {
		return problem(http.StatusRequestEntityTooLarge, "The shared board request is too large.")
	}
	if err != nil || json.Unmarshal(body, input) != nil {
		return problem(http.StatusBadRequest, "Invalid collaboration request.")
	}
	return nil
}

func (r roomRecord) summary(user string) roomSummary {
	var info struct{ Name, Mode string }
	_ = json.Unmarshal(r.Board, &info)
	return roomSummary{ID: r.ID, Name: info.Name, Mode: info.Mode, UpdatedAt: r.UpdatedAt, Owner: r.Owner == user, CanEdit: r.Members[user]}
}

func (r roomRecord) role(user string) string {
	if user == r.Owner {
		return "owner"
	}
	if r.Members[user] {
		return "edit"
	}
	return "view"
}

func (c *collaboration) serve(w http.ResponseWriter, r *http.Request, auth *authentication) error {
	if strings.HasSuffix(r.URL.Path, "/guest") && r.Method == http.MethodPost {
		return c.guest(w, r)
	}
	session, ok, err := auth.current(r)
	if err != nil {
		return err
	}
	if !ok {
		return problem(http.StatusUnauthorized, "Sign in to collaborate.")
	}
	user := session.User
	if r.URL.Path == collaborationPath {
		switch r.Method {
		case http.MethodGet:
			return c.list(w, r.Context(), user.ID)
		case http.MethodPost:
			return c.create(w, r, user.ID)
		default:
			return problem(http.StatusMethodNotAllowed, "Method not allowed.")
		}
	}
	parts := strings.Split(strings.TrimPrefix(r.URL.Path, collaborationPath+"/"), "/")
	if len(parts) < 1 || len(parts) > 2 || !diagramID.MatchString(parts[0]) {
		return problem(http.StatusNotFound, "Shared board not found.")
	}
	room, err := c.room(r.Context(), parts[0])
	if err != nil {
		return err
	}
	if len(parts) == 1 || parts[1] != "cursor" {
		if err := c.refreshRoom(r.Context(), room); err != nil {
			return err
		}
	}
	if len(parts) == 2 && parts[1] == "join" && r.Method == http.MethodPost {
		return c.join(w, r, room, user.ID)
	}
	room.mu.Lock()
	_, member := room.record.Members[user.ID]
	room.mu.Unlock()
	if !member {
		return problem(http.StatusForbidden, "Ask the owner for an invitation to this board.")
	}
	if len(parts) == 1 && r.Method == http.MethodGet {
		room.mu.Lock()
		info := room.record.summary(user.ID)
		room.mu.Unlock()
		writeJSON(w, http.StatusOK, info)
		return nil
	}
	if len(parts) == 2 {
		switch {
		case parts[1] == "workshop":
			return c.workshop(w, r, room, user.ID)
		case parts[1] == "guest-link" || parts[1] == "history" || parts[1] == "comments":
			return c.roomTools(w, r, room, user, parts[1])
		case parts[1] == "invite" && r.Method == http.MethodPost:
			return c.invite(w, r.Context(), room, user.ID)
		case parts[1] == "access" && r.Method == http.MethodPost:
			return c.setAccess(w, r, room, user.ID)
		case parts[1] == "events" && r.Method == http.MethodGet:
			return streamRoom(w, r, room, user, auth)
		case parts[1] == "changes" && r.Method == http.MethodPost:
			return c.edit(w, r, room, user.ID, user.Name)
		case parts[1] == "cursor" && r.Method == http.MethodPost:
			return updateCursor(w, r, room, user.ID)
		}
	}
	return problem(http.StatusNotFound, "Collaboration route not found.")
}

func (c *collaboration) create(w http.ResponseWriter, r *http.Request, user string) error {
	var input struct {
		Diagram json.RawMessage `json:"diagram"`
	}
	if err := readRoomInput(w, r, &input, maxBodyBytes); err != nil {
		return err
	}
	var info metadata
	if json.Unmarshal(input.Diagram, &info) != nil || !diagramID.MatchString(info.ID) || !validDocument(info.ID, input.Diagram) {
		return problem(http.StatusUnprocessableEntity, "A valid DiagClaw document is required.")
	}
	invite := rand.Text() + rand.Text()
	record := roomRecord{
		ID: rand.Text(), Owner: user, InviteHash: digestToken(invite), Board: input.Diagram,
		Members: map[string]bool{user: true}, Clients: make(map[string]client),
		UpdatedAt: time.Now().UTC().Format(time.RFC3339Nano),
	}
	var err error
	if c.database != nil {
		err = insertPostgresRoom(r.Context(), c.database, record, false)
	} else {
		err = writeJSONFile(c.path(record.ID), record)
	}
	if err != nil {
		return err
	}
	writeJSON(w, http.StatusCreated, map[string]string{"id": record.ID, "invite": invite})
	return nil
}

func (c *collaboration) list(w http.ResponseWriter, ctx context.Context, user string) error {
	if c.database != nil {
		rooms, err := c.database.listRooms(ctx, user)
		if err != nil {
			return err
		}
		writeJSON(w, http.StatusOK, map[string]any{"rooms": rooms})
		return nil
	}
	ids, err := legacyJSONIDs(c.directory)
	if err != nil {
		return err
	}
	rooms := make([]roomSummary, 0)
	for _, id := range ids {
		room, err := c.room(ctx, id)
		if err != nil {
			continue
		}
		room.mu.Lock()
		if _, member := room.record.Members[user]; member {
			rooms = append(rooms, room.record.summary(user))
		}
		room.mu.Unlock()
	}
	sort.Slice(rooms, func(i, j int) bool { return rooms[i].UpdatedAt > rooms[j].UpdatedAt })
	writeJSON(w, http.StatusOK, map[string]any{"rooms": rooms})
	return nil
}

func (c *collaboration) join(w http.ResponseWriter, r *http.Request, room *liveRoom, user string) error {
	var input struct {
		Invite string `json:"invite"`
	}
	if err := readRoomInput(w, r, &input, 2048); err != nil {
		return err
	}
	room.mu.Lock()
	defer room.mu.Unlock()
	if _, member := room.record.Members[user]; !member {
		if subtle.ConstantTimeCompare([]byte(digestToken(input.Invite)), []byte(room.record.InviteHash)) != 1 {
			return problem(http.StatusForbidden, "This invitation is invalid or was replaced.")
		}
		next := room.record
		next.Members = maps.Clone(next.Members)
		next.Members[user] = false
		if err := c.saveRoom(r.Context(), room, next); err != nil {
			return err
		}
	}
	writeJSON(w, http.StatusOK, room.record.summary(user))
	return nil
}

func (c *collaboration) invite(w http.ResponseWriter, ctx context.Context, room *liveRoom, user string) error {
	room.mu.Lock()
	defer room.mu.Unlock()
	if room.record.Owner != user {
		return problem(http.StatusForbidden, "Only the board owner can create invitations.")
	}
	invite := rand.Text() + rand.Text()
	next := room.record
	next.InviteHash = digestToken(invite)
	if err := c.saveRoom(ctx, room, next); err != nil {
		return err
	}
	writeJSON(w, http.StatusOK, map[string]string{"id": next.ID, "invite": invite})
	return nil
}

func (c *collaboration) setAccess(w http.ResponseWriter, r *http.Request, room *liveRoom, user string) error {
	var input struct {
		UserID string `json:"userId"`
		Role   string `json:"role"`
	}
	if err := readRoomInput(w, r, &input, 2048); err != nil {
		return err
	}
	room.mu.Lock()
	defer room.mu.Unlock()
	next := room.record
	if next.Owner != user || input.UserID == next.Owner {
		return problem(http.StatusForbidden, "Only the owner can change a participant's access.")
	}
	if _, member := next.Members[input.UserID]; !member || (input.Role != "view" && input.Role != "edit") {
		return problem(http.StatusUnprocessableEntity, "Invalid participant or role.")
	}
	if next.role(input.UserID) != input.Role {
		next.Members = maps.Clone(next.Members)
		next.Members[input.UserID] = input.Role == "edit"
		if err := c.saveRoom(r.Context(), room, next); err != nil {
			return err
		}
		for _, stream := range room.streams {
			if stream.UserID == input.UserID {
				stream.Role = input.Role
			}
		}
		room.broadcast("access", input, true)
	}
	writeJSON(w, http.StatusOK, input)
	return nil
}

func (c *collaboration) edit(w http.ResponseWriter, r *http.Request, room *liveRoom, user, name string) error {
	var input editBatch
	if err := readRoomInput(w, r, &input, maxBodyBytes); err != nil {
		return err
	}
	if !diagramID.MatchString(input.ClientID) || input.Sequence < 1 || input.Sequence > maxRevision || len(input.Changes) == 0 || len(input.Changes) > 2000 {
		return problem(http.StatusUnprocessableEntity, "Invalid edit batch.")
	}
	room.mu.Lock()
	defer room.mu.Unlock()
	current := room.record
	if !current.Members[user] {
		return problem(http.StatusForbidden, "You have view-only access to this board.")
	}
	previous := current.Clients[input.ClientID]
	subscriber := room.streams[input.ClientID]
	if previous.User != "" && previous.User != user || subscriber != nil && subscriber.UserID != user {
		return problem(http.StatusForbidden, "This editor belongs to another user.")
	}
	if input.Sequence <= previous.Seq {
		writeJSON(w, http.StatusOK, map[string]int64{"sequence": previous.Seq, "revision": current.Revision})
		return nil
	}
	if input.Sequence != previous.Seq+1 || current.Revision >= maxRevision {
		return problem(http.StatusConflict, "Reconnect to get the latest board state.")
	}
	updated, err := applyBoardChanges(current.Board, input.Changes)
	if err != nil || len(updated) > maxBodyBytes || !validDocument(rawBoardID(current.Board), updated) {
		return problem(http.StatusUnprocessableEntity, "This edit could not be applied to the shared board.")
	}
	current.remember(name, input.Changes)
	current.Board = updated
	current.Revision++
	current.UpdatedAt = time.Now().UTC().Format(time.RFC3339Nano)
	current.Clients = maps.Clone(current.Clients)
	if current.Clients == nil {
		current.Clients = make(map[string]client)
	}
	current.Clients[input.ClientID] = client{User: user, Seq: input.Sequence}
	if err := c.saveRoom(r.Context(), room, current); err != nil {
		return err
	}
	room.broadcast("edit", struct {
		editBatch
		Revision int64 `json:"revision"`
	}{input, current.Revision}, true)
	writeJSON(w, http.StatusOK, map[string]int64{"sequence": input.Sequence, "revision": current.Revision})
	return nil
}

func rawBoardID(board json.RawMessage) string {
	var data metadata
	_ = json.Unmarshal(board, &data)
	return data.ID
}

func validPresencePoint(x, y float64) bool {
	return x >= -1_000_000 && x <= 1_000_000 && y >= -1_000_000 && y <= 1_000_000
}

func updateCursor(w http.ResponseWriter, r *http.Request, room *liveRoom, user string) error {
	var input struct {
		ClientID string        `json:"clientId"`
		Laser    []laserSample `json:"laser"`
		cursor
	}
	if err := readRoomInput(w, r, &input, 2048); err != nil {
		return err
	}
	if !diagramID.MatchString(input.ClientID) || !validPresencePoint(input.X, input.Y) || len(input.Laser) > 12 {
		return problem(http.StatusUnprocessableEntity, "Invalid cursor position.")
	}
	if v := input.View; v != nil && (!validPresencePoint(v.X, v.Y) || v.Zoom < .12 || v.Zoom > 3 || (v.Parent != "" && !diagramID.MatchString(v.Parent))) {
		return problem(422, "Invalid viewport.")
	}
	for _, point := range input.Laser {
		if !diagramID.MatchString(point.ID) || !validPresencePoint(point.X, point.Y) {
			return problem(http.StatusUnprocessableEntity, "Invalid laser point.")
		}
	}
	room.mu.Lock()
	defer room.mu.Unlock()
	if stream := room.streams[input.ClientID]; stream != nil && stream.UserID == user {
		now := time.Now()
		if (!input.Visible && len(input.Laser) == 0) || now.Sub(stream.last) >= 25*time.Millisecond {
			stream.cursor, stream.last = input.cursor, now
			room.broadcast("peer", struct {
				memberCursor
				Laser []laserSample `json:"laser,omitempty"`
			}{stream.memberCursor, input.Laser}, false)
		}
	}
	w.Header().Set("Cache-Control", "no-store")
	w.WriteHeader(http.StatusNoContent)
	return nil
}

// The caller holds the room lock so updates and stream registration stay ordered.
func (room *liveRoom) broadcast(kind string, value any, reliable bool) {
	event := newRoomEvent(kind, value)
	var dropped []string
	for id, stream := range room.streams {
		select {
		case stream.events <- event:
		default:
			if reliable {
				delete(room.streams, id)
				close(stream.events)
				dropped = append(dropped, id)
			}
		}
	}
	for _, id := range dropped {
		room.broadcast("gone", map[string]string{"clientId": id}, false)
	}
}

func newRoomEvent(kind string, value any) roomEvent {
	data, _ := json.Marshal(value)
	return roomEvent{kind: kind, json: data}
}

// Allocate once per active account, even if it has several tabs open.
// Caller holds room.mu.
func (room *liveRoom) colorIndex(user string) int {
	used := make(map[int]bool)
	for _, stream := range room.streams {
		if stream.UserID == user {
			return stream.ColorIndex
		}
		used[stream.ColorIndex] = true
	}
	index := 0
	for used[index] {
		index++
	}
	return index
}

func streamRoom(w http.ResponseWriter, r *http.Request, room *liveRoom, user profile, auth *authentication) error {
	id := r.URL.Query().Get("client")
	if !diagramID.MatchString(id) {
		return problem(http.StatusUnprocessableEntity, "Invalid collaboration client.")
	}
	stream := &subscriber{
		events:       make(chan roomEvent, 64),
		memberCursor: memberCursor{ClientID: id, UserID: user.ID, Name: user.Name},
	}
	room.mu.Lock()
	prior := room.streams[id]
	client := room.record.Clients[id]
	if prior != nil && prior.UserID != user.ID || client.User != "" && client.User != user.ID {
		room.mu.Unlock()
		return problem(http.StatusForbidden, "This editor belongs to another user.")
	}
	if prior != nil {
		close(prior.events)
	}
	stream.ColorIndex = room.colorIndex(user.ID)
	stream.Role = room.record.role(user.ID)
	room.streams[id] = stream
	peers := make([]memberCursor, 0, len(room.streams))
	for _, member := range room.streams {
		peers = append(peers, member.memberCursor)
	}
	initial := newRoomEvent("snapshot", struct {
		Board    json.RawMessage `json:"board"`
		Revision int64           `json:"revision"`
		Ack      int64           `json:"ack"`
		Peers    []memberCursor  `json:"peers"`
	}{room.record.Board, room.record.Revision, client.Seq, peers})
	room.broadcast("peer", stream.memberCursor, true)
	room.mu.Unlock()

	defer func() {
		room.mu.Lock()
		defer room.mu.Unlock()
		if room.streams[id] == stream {
			delete(room.streams, id)
			close(stream.events)
			room.broadcast("gone", map[string]string{"clientId": id}, true)
		}
	}()
	w.Header().Set("Content-Type", "text/event-stream; charset=utf-8")
	w.Header().Set("Cache-Control", "no-store, no-transform")
	w.Header().Set("X-Accel-Buffering", "no")
	out := http.NewResponseController(w)
	send := func(content string, args ...any) bool {
		_ = out.SetWriteDeadline(time.Now().Add(5 * time.Second))
		_, err := fmt.Fprintf(w, content, args...)
		ok := err == nil && out.Flush() == nil
		_ = out.SetWriteDeadline(time.Time{})
		return ok
	}
	if !send("retry: 1500\nevent: %s\ndata: %s\n\n", initial.kind, initial.json) {
		return nil
	}
	heartbeat := time.NewTicker(12 * time.Second)
	defer heartbeat.Stop()
	for {
		select {
		case <-r.Context().Done():
			return nil
		case <-heartbeat.C:
			if _, ok, err := auth.current(r); err != nil || !ok || !send(": heartbeat\n\n") {
				return nil
			}
		case event, ok := <-stream.events:
			if !ok || !send("event: %s\ndata: %s\n\n", event.kind, event.json) {
				return nil
			}
		}
	}
}
