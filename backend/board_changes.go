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
	"nodes":   " type x y scale label subtitle description color iconPlane locked parentId hostname ip network os cpu ram storage environment location status instance services ",
	"edges":   " from to label color arrow arrowSize style waypoints locked parentId fromPort toPort both traffic startLabel endLabel thickness ",
	"groups":  " x y width height label color locked parentId ",
	"notes":   " x y label color locked parentId ",
	"icons":   " label image iconPlane ",
	"objects": " type x y width height text stroke fill strokeWidth fontSize opacity order locked dashed sketch bold group points image format symbol connector start end ",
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

// Attached ends refer to a component. A detached end is a grid coordinate.
type connectorEnd struct {
	id   string
	x, y float64
}

func parseConnectorEnd(raw json.RawMessage, nodes map[string]bool) (connectorEnd, bool) {
	if id := rawString(raw); id != "" {
		return connectorEnd{id: id}, nodes[id]
	}
	var point struct {
		X *float64 `json:"x"`
		Y *float64 `json:"y"`
	}
	if json.Unmarshal(raw, &point) != nil || point.X == nil || point.Y == nil {
		return connectorEnd{}, false
	}
	p := connectorEnd{x: *point.X, y: *point.Y}
	return p, p.x >= -250 && p.x <= 250 && p.y >= -250 && p.y <= 250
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
		if kind == "objects" && rawString(diagram["mode"]) != "whiteboard" {
			continue
		}
		var rows []boardObject
		if kind == "objects" && len(diagram[kind]) == 0 {
			collections[kind] = rows
			continue
		}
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
		from, validFrom := parseConnectorEnd(edge["from"], nodes)
		to, validTo := parseConnectorEnd(edge["to"], nodes)
		if validFrom && validTo && from != to {
			kept = append(kept, edge)
		}
	}
	collections["edges"] = kept
	if len(collections["objects"]) > 1000 {
		return nil, errors.New("The whiteboard has reached its object limit.")
	}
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
