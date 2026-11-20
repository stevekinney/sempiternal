//go:build js && wasm

package main

import (
	"context"
	"fmt"
	"log/slog"
	"os"
	"strconv"
	"syscall/js"
	"time"

	"github.com/google/uuid"
	"go.temporal.io/sdk/activity"
	"go.temporal.io/sdk/client"
	sdklog "go.temporal.io/sdk/log"
	"go.temporal.io/sdk/worker"
	"go.temporal.io/sdk/workflow"
	"google.golang.org/protobuf/encoding/protojson"
)

const taskQueue = "playground"

var buildID = "temporal-browser"

func main() {
	address, err := startServer(buildID)
	if err != nil {
		post(map[string]any{"type": "fatal", "message": err.Error()})
		return
	}
	temporal, err := client.Dial(client.Options{
		HostPort: address, Namespace: namespace,
		Logger: sdklog.NewStructuredLogger(slog.New(slog.NewTextHandler(os.Stderr, &slog.HandlerOptions{
			Level: slog.LevelWarn,
		}))),
	})
	if err != nil {
		post(map[string]any{"type": "fatal", "message": err.Error()})
		return
	}
	defer temporal.Close()
	examples := worker.New(temporal, taskQueue, worker.Options{
		BuildID: buildID, Identity: "playground",
		MaxConcurrentWorkflowTaskExecutionSize: 2, MaxConcurrentActivityExecutionSize: 2,
		MaxConcurrentWorkflowTaskPollers: 2, MaxConcurrentActivityTaskPollers: 2,
	})
	examples.RegisterWorkflowWithOptions(exampleWorkflow, workflow.RegisterOptions{Name: "PlaygroundExample"})
	examples.RegisterActivityWithOptions(exampleActivity, activity.RegisterOptions{Name: "PrepareGreeting"})
	if err := examples.Start(); err != nil {
		post(map[string]any{"type": "fatal", "message": err.Error()})
		return
	}
	defer examples.Stop()
	listener := js.FuncOf(func(_ js.Value, arguments []js.Value) any {
		message := arguments[0].Get("data")
		switch message.Get("type").String() {
		case "run":
			go runExample(temporal)
		case "history":
			go inspectHistory(temporal, message.Get("workflowId").String(), message.Get("runId").String())
		}
		return nil
	})
	defer listener.Release()
	js.Global().Set("onmessage", listener)
	post(map[string]any{"type": "ready"})
	// The page owns this Web Worker. Terminating it clears the in-memory cluster.
	select {}
}

func post(message map[string]any) {
	js.Global().Call("postMessage", js.ValueOf(message))
}

func runExample(temporal client.Client) {
	ctx, cancel := context.WithTimeout(context.Background(), 20*time.Second)
	defer cancel()
	run, err := temporal.ExecuteWorkflow(ctx, client.StartWorkflowOptions{
		ID: "example-" + uuid.NewString(), TaskQueue: taskQueue,
	}, "PlaygroundExample")
	if err != nil {
		post(map[string]any{"type": "error", "message": fmt.Sprintf("Start Workflow: %v", err)})
		return
	}
	var result string
	if err := run.Get(ctx, &result); err != nil {
		post(map[string]any{"type": "error", "message": fmt.Sprintf("Complete Workflow: %v", err)})
		return
	}
	post(map[string]any{"type": "run", "workflowId": run.GetID(), "runId": run.GetRunID(), "result": result})
}

func inspectHistory(temporal client.Client, workflowID, runID string) {
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	events := temporal.GetWorkflowHistory(ctx, workflowID, runID, false, 0)
	rows := make([]any, 0)
	format := protojson.MarshalOptions{Indent: "  "}
	for events.HasNext() {
		event, err := events.Next()
		if err != nil {
			post(map[string]any{"type": "error", "message": fmt.Sprintf("Read History: %v", err)})
			return
		}
		raw, err := format.Marshal(event)
		if err != nil {
			post(map[string]any{"type": "error", "message": fmt.Sprintf("Display History: %v", err)})
			return
		}
		rows = append(rows, map[string]any{
			"id":    strconv.FormatInt(event.GetEventId(), 10),
			"event": event.GetEventType().String(),
			"time":  event.GetEventTime().AsTime().Format(time.RFC3339Nano),
			"raw":   string(raw),
		})
	}
	post(map[string]any{"type": "history", "events": rows})
}

func exampleWorkflow(ctx workflow.Context) (string, error) {
	if err := workflow.Sleep(ctx, 500*time.Millisecond); err != nil {
		return "", err
	}
	ctx = workflow.WithActivityOptions(ctx, workflow.ActivityOptions{StartToCloseTimeout: 5 * time.Second})
	var message string
	err := workflow.ExecuteActivity(ctx, "PrepareGreeting").Get(ctx, &message)
	return message, err
}

func exampleActivity(context.Context) (string, error) {
	return "Hello from Temporal.", nil
}
