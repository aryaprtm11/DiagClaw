package main

import (
	"encoding/json"
	"testing"
)

func TestSharedConnectorEndpoints(t *testing.T) {
	board := json.RawMessage(`{"icons":[],"notes":[],"groups":[],"nodes":[{"id":"a"},{"id":"b"}],"edges":[
		{"id":"e","from":"a","to":"b"},
		{"id":"missing","from":"b","to":"c"},
		{"id":"bad","from":"b","to":{"x":2}},
		{"id":"same","from":{"y":0,"x":1},"to":{"x":1,"y":0}}
	]}`)
	updated, err := applyBoardChanges(board, []boardChange{
		{Kind: "edges", ID: "e", Action: "patch", Values: boardObject{
			"from": json.RawMessage(`{"x":4,"y":-3}`), "to": json.RawMessage(`{"x":5,"y":6}`),
			"arrowSize": json.RawMessage(`200`), "waypoints": json.RawMessage(`[{"x":4,"y":6}]`),
		}},
		{Kind: "nodes", ID: "a", Action: "delete"},
	})
	if err != nil {
		t.Fatal(err)
	}
	var result struct {
		Edges []boardObject `json:"edges"`
	}
	if err := json.Unmarshal(updated, &result); err != nil || len(result.Edges) != 1 ||
		rawString(result.Edges[0]["id"]) != "e" || string(result.Edges[0]["arrowSize"]) != "200" {
		t.Fatalf("detached connector did not survive: %s", updated)
	}
	updated, err = applyBoardChanges(updated, []boardChange{
		{Kind: "edges", ID: "e", Action: "patch", Values: boardObject{"to": json.RawMessage(`"b"`)}},
		{Kind: "nodes", ID: "b", Action: "delete"},
	})
	if err != nil || json.Unmarshal(updated, &result) != nil || len(result.Edges) != 0 {
		t.Fatalf("connector remained after its new target was deleted: %s", updated)
	}
}
