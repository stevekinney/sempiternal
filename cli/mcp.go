package main

import (
	"context"
	"encoding/json"

	"github.com/modelcontextprotocol/go-sdk/mcp"
)

func runMCP(ctx context.Context, shared catalog, settings configuration) error {
	server := mcp.NewServer(&mcp.Implementation{Name: "temporal", Version: "0.1.0"}, nil)
	for _, op := range shared.Operations {
		server.AddTool(&mcp.Tool{
			Name: op.Tool, Description: op.Description,
			InputSchema: op.Input, OutputSchema: toolResultSchema(op.Output),
			Annotations: &mcp.ToolAnnotations{ReadOnlyHint: op.Behavior == "read"},
		}, func(ctx context.Context, request *mcp.CallToolRequest) (*mcp.CallToolResult, error) {
			r := settings.execute(ctx, op, request.Params.Arguments)
			text, err := json.Marshal(r)
			if err != nil {
				return nil, err
			}
			return &mcp.CallToolResult{
				Content:           []mcp.Content{&mcp.TextContent{Text: string(text)}},
				StructuredContent: r, IsError: r.Error != nil,
			}, nil
		})
	}
	return server.Run(ctx, &mcp.StdioTransport{})
}

func toolResultSchema(output map[string]any) map[string]any {
	stringSchema := map[string]any{"type": "string"}
	properties := map[string]any{
		"schemaVersion": map[string]any{"const": "temporal.cli/v1"},
		"operation":     stringSchema,
		"outcome":       map[string]any{"enum": []string{"succeeded", "failed", "incomplete", "partial", "unknown"}},
		"submission":    map[string]any{"enum": []string{"none", "accepted", "rejected", "unknown"}},
		"target": map[string]any{"type": "object", "required": []string{"namespace", "context"}, "properties": map[string]any{
			"context": stringSchema, "namespace": stringSchema, "workflowId": stringSchema, "runId": stringSchema,
		}},
		"data": map[string]any{"anyOf": []any{output, map[string]any{"type": "null"}}},
		"page": map[string]any{"type": "null"},
		"error": map[string]any{
			"type": []string{"object", "null"}, "required": []string{"code", "message", "retry"},
			"properties": map[string]any{"code": stringSchema, "message": stringSchema, "retry": stringSchema, "grpcCode": map[string]any{"type": "integer"}},
		},
		"warnings": map[string]any{"type": "array", "items": stringSchema},
		"receipt": map[string]any{
			"type": []string{"object", "null"}, "required": []string{"operationId", "requestId"},
			"properties": map[string]any{"operationId": stringSchema, "requestId": stringSchema, "runId": stringSchema},
		},
	}
	schema := map[string]any{
		"type": "object", "additionalProperties": false, "properties": properties,
		"required": []string{"schemaVersion", "operation", "outcome", "submission", "target", "data", "page", "error", "warnings", "receipt"},
	}
	if definitions, present := output["$defs"]; present {
		schema["$defs"] = definitions
	}
	return schema
}
