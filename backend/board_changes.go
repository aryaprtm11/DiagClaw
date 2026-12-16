package main

import (
	"bytes"
	"encoding/json"
	"errors"
	"reflect"
	"strings"
)

type boardChange struct {
	Kind     string      `json:"kind"`
	ID       string      `json:"id,omitempty"`
	Action   string      `json:"action"`
	Values   boardObject `json:"values,omitempty"`
	Expected boardObject `json:"expected,omitempty"`
}

type boardObject = map[string]json.RawMessage

var boardFields = map[string]string{
	"diagram": " name description grid arrows font ",
	"nodes":   " type x y scale label subtitle description color iconPlane ",
	"edges":   " from to label color arrow style waypoints ",
	"groups":  " x y width height label color ",
	"notes":   " x y label color ",
	"icons":   " label image iconPlane ",
}

func rawString(raw json.RawMessage) string {
	var value string
	_ = json.Unmarshal(raw, &value)
	return value
}

func sameBoardValue(raw, expected json.RawMessage) bool {
	if bytes.Equal(raw, expected) {
		return true
	}
	var left, right any
	return json.Unmarshal(raw, &left) == nil && json.Unmarshal(expected, &right) == nil && reflect.DeepEqual(left, right)
}

func matchesBoardFields(object, expected boardObject) bool {
	for key, value := range expected {
		if !sameBoardValue(object[key], value) {
			return false
		}
	}
	return true
}

func setBoardFields(object boardObject, change boardChange) error {
	if len(change.Values) == 0 {
		return errors.New("An update needs at least one field.")
	}
	for key, value := range change.Values {
		if key == "" || strings.ContainsAny(key, " \t\r\n") || !strings.Contains(boardFields[change.Kind], " "+key+" ") {
			return errors.New("Unknown board field.")
		}
		if expected, checked := change.Expected[key]; !checked || sameBoardValue(object[key], expected) {
			object[key] = value
		}
	}
	return nil
}

func applyBoardChanges(model json.RawMessage, changes []boardChange) (json.RawMessage, error) {
	var diagram boardObject
	if err := json.Unmarshal(model, &diagram); err != nil {
		return nil, err
	}
	collections := make(map[string][]boardObject, len(boardFields)-1)
	for kind := range boardFields {
		if kind == "diagram" {
			continue
		}
		var rows []boardObject
		if err := json.Unmarshal(diagram[kind], &rows); err != nil {
			return nil, err
		}
		collections[kind] = rows
	}
	for _, change := range changes {
		if change.Kind == "diagram" && change.Action == "patch" && change.ID == "" {
			if err := setBoardFields(diagram, change); err != nil {
				return nil, err
			}
			continue
		}
		rows, known := collections[change.Kind]
		if !known || !diagramID.MatchString(change.ID) {
			return nil, errors.New("Unknown board element.")
		}
		index := -1
		for i, row := range rows {
			if rawString(row["id"]) == change.ID {
				index = i
				break
			}
		}
		switch change.Action {
		case "add":
			if index == -1 {
				id, _ := json.Marshal(change.ID)
				object := boardObject{"id": id}
				if err := setBoardFields(object, change); err != nil {
					return nil, err
				}
				collections[change.Kind] = append(rows, object)
			}
		case "patch":
			if index != -1 {
				if err := setBoardFields(rows[index], change); err != nil {
					return nil, err
				}
			}
		case "delete":
			if index != -1 && matchesBoardFields(rows[index], change.Expected) {
				collections[change.Kind] = append(rows[:index], rows[index+1:]...)
			}
		default:
			return nil, errors.New("Unknown board action.")
		}
	}
	nodes := make(map[string]bool)
	for _, node := range collections["nodes"] {
		nodes[rawString(node["id"])] = true
	}
	edges := collections["edges"]
	kept := edges[:0]
	for _, edge := range edges {
		from, to := rawString(edge["from"]), rawString(edge["to"])
		if from != to && nodes[from] && nodes[to] {
			kept = append(kept, edge)
		}
	}
	collections["edges"] = kept
	for kind, rows := range collections {
		if rows == nil {
			rows = []boardObject{}
		}
		value, err := json.Marshal(rows)
		if err != nil {
			return nil, err
		}
		diagram[kind] = value
	}
	return json.Marshal(diagram)
}
