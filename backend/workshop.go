package main

import (
	"encoding/json"
	"maps"
	"net/http"
	"time"
)

type workshopState struct {
	TimerEnds int64             `json:"timerEnds,omitempty"`
	Voting    bool              `json:"voting,omitempty"`
	Ballots   map[string]string `json:"ballots,omitempty"`
}

func (c *collaboration) workshop(w http.ResponseWriter, r *http.Request, room *liveRoom, user string) error {
	room.mu.Lock()
	defer room.mu.Unlock()

	next := room.record
	var board struct {
		Mode    string
		Objects []struct{ ID, Type string }
	}
	if json.Unmarshal(next.Board, &board) != nil || board.Mode != "whiteboard" {
		return problem(http.StatusNotFound, "Workshop tools are available on whiteboards.")
	}
	sticky := make(map[string]bool)
	for _, item := range board.Objects {
		if item.Type == "sticky" {
			sticky[item.ID] = true
		}
	}

	state := next.Extras.Workshop
	switch r.Method {
	case http.MethodGet:
	case http.MethodPost:
		var command struct {
			Action  string `json:"action"`
			Minutes int    `json:"minutes"`
			Note    string `json:"note"`
		}
		if err := readRoomInput(w, r, &command, 1024); err != nil {
			return err
		}
		if command.Action == "vote" {
			if !next.Members[user] {
				return problem(http.StatusForbidden, "Edit access required to vote.")
			}
			if !state.Voting || !sticky[command.Note] {
				return problem(http.StatusConflict, "There is no open vote for that note.")
			}
			state.Ballots = maps.Clone(state.Ballots)
			if state.Ballots == nil {
				state.Ballots = make(map[string]string)
			}
			if state.Ballots[user] == command.Note {
				delete(state.Ballots, user)
			} else {
				state.Ballots[user] = command.Note
			}
		} else {
			if next.Owner != user {
				return problem(http.StatusForbidden, "Only the whiteboard owner can run a workshop.")
			}
			switch command.Action {
			case "timer":
				if command.Minutes < 1 || command.Minutes > 60 {
					return problem(http.StatusUnprocessableEntity, "Choose between 1 and 60 minutes.")
				}
				state.TimerEnds = time.Now().Add(time.Duration(command.Minutes) * time.Minute).UnixMilli()
			case "stop-timer":
				state.TimerEnds = 0
			case "open-vote":
				state.Voting = true
				state.Ballots = nil
			case "close-vote":
				state.Voting = false
			default:
				return problem(http.StatusUnprocessableEntity, "Unknown workshop action.")
			}
		}
		next.Extras.Workshop = state
		if err := c.saveRoom(r.Context(), room, next); err != nil {
			return err
		}
		room.broadcast("workshop", struct{}{}, true)
	default:
		return problem(http.StatusMethodNotAllowed, "Method not allowed.")
	}
	counts := make(map[string]int)
	for _, id := range state.Ballots {
		if sticky[id] {
			counts[id]++
		}
	}
	writeJSON(w, http.StatusOK, struct {
		TimerEnds int64          `json:"timerEnds"`
		Voting    bool           `json:"voting"`
		Mine      string         `json:"mine"`
		Votes     map[string]int `json:"votes"`
	}{state.TimerEnds, state.Voting, state.Ballots[user], counts})
	return nil
}
