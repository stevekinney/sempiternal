package main

import (
	_ "embed"
	"encoding/json"
	"fmt"
	"slices"

	"github.com/google/jsonschema-go/jsonschema"
)

//go:embed contracts/workflow-v1.json
var contractDocument []byte

type operation struct {
	ID          string         `json:"id"`
	Path        []string       `json:"path"`
	Tool        string         `json:"tool"`
	Description string         `json:"description"`
	Behavior    string         `json:"behavior"`
	Input       map[string]any `json:"input"`
	Output      map[string]any `json:"output"`
	input       *jsonschema.Resolved
	output      *jsonschema.Resolved
}

type catalog struct {
	Version    string      `json:"version"`
	Operations []operation `json:"operations"`
}

func loadCatalog() (catalog, error) {
	var shared catalog
	if err := json.Unmarshal(contractDocument, &shared); err != nil {
		return shared, err
	}
	seen := make(map[string]bool)
	for index := range shared.Operations {
		entry := &shared.Operations[index]
		if seen[entry.ID] || seen[entry.Tool] {
			return shared, fmt.Errorf("duplicate operation or tool %q", entry.ID)
		}
		seen[entry.ID], seen[entry.Tool] = true, true
		for _, schema := range []struct {
			document map[string]any
			target   **jsonschema.Resolved
		}{{entry.Input, &entry.input}, {entry.Output, &entry.output}} {
			encoded, err := json.Marshal(schema.document)
			if err != nil {
				return shared, err
			}
			var definition jsonschema.Schema
			if err := json.Unmarshal(encoded, &definition); err != nil {
				return shared, err
			}
			*schema.target, err = definition.Resolve(nil)
			if err != nil {
				return shared, fmt.Errorf("resolve %s: %w", entry.ID, err)
			}
		}
	}
	return shared, nil
}

func (c catalog) forPath(path []string) *operation {
	for index := range c.Operations {
		if slices.Equal(c.Operations[index].Path, path) {
			return &c.Operations[index]
		}
	}
	return nil
}
