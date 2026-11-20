package main

import (
	"context"
	"encoding/json"
	"errors"
	"flag"
	"fmt"
	"io"
	"os"
	"os/signal"
	"path/filepath"
	"strings"
	"syscall"
	"time"
)

const maximumRequestBytes = 4 * 1024 * 1024

func main() {
	ctx, cancel := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer cancel()
	os.Exit(run(ctx, os.Args[1:], os.Stdin, os.Stdout, os.Stderr))
}

func usage(out io.Writer, shared catalog) {
	fmt.Fprintln(out, "Usage: temporal <operation> [options]")
	for _, op := range shared.Operations {
		fmt.Fprintf(out, "  %-23s %s\n", strings.Join(op.Path, " "), op.Description)
	}
	fmt.Fprintln(out, "  server start            Run a local Temporal server")
	fmt.Fprintln(out, "  auth                    Manage a local OIDC session")
	fmt.Fprintln(out, "  mcp                     Serve the operation catalog over STDIO")
	fmt.Fprintln(out, "  schema                  Print the shared operation catalog as JSON")
	fmt.Fprintln(out, "Use --help after an operation for options.")
}

func run(ctx context.Context, args []string, stdin io.Reader, stdout, stderr io.Writer) int {
	if len(args) > 0 && args[0] == "server" {
		return runServer(ctx, args[1:], stdin, stdout, stderr)
	}
	if len(args) > 0 && args[0] == "auth" {
		return runAuth(ctx, args[1:], stdout, stderr)
	}
	shared, err := loadCatalog()
	if err != nil {
		fmt.Fprintln(stderr, err)
		return 1
	}
	if len(args) == 0 || args[0] == "--help" || args[0] == "-h" {
		usage(stdout, shared)
		return 0
	}
	if args[0] == "schema" {
		if len(args) > 2 || (len(args) == 2 && args[1] != "--help" && args[1] != "-h") {
			fmt.Fprintln(stderr, "Usage: temporal schema")
			return 2
		}
		if len(args) == 2 {
			fmt.Fprintln(stdout, "Usage: temporal schema")
			return 0
		}
		if _, err := stdout.Write(contractDocument); err != nil {
			return 1
		}
		return 0
	}

	var op *operation
	var command string
	serve := args[0] == "mcp"
	switch {
	case serve:
		command, args = args[0], args[1:]
	case len(args) > 1 && args[0] == "workflow":
		op = shared.forPath(args[:2])
		if op != nil {
			command, args = strings.Join(op.Path, " "), args[2:]
		}
	}
	if command == "" {
		if args[0] == "workflow" && (len(args) == 1 || args[1] == "--help" || args[1] == "-h") {
			usage(stdout, shared)
			return 0
		}
		fmt.Fprintln(stderr, "Unknown command. Run temporal --help.")
		return 2
	}

	directory := ""
	if home, err := os.UserConfigDir(); err == nil {
		directory = filepath.Join(home, "temporal-toolkit", "receipts")
	}
	settings := configuration{}
	flags := flag.NewFlagSet(command, flag.ContinueOnError)
	flags.SetOutput(io.Discard)
	flags.StringVar(&settings.address, "address", "127.0.0.1:7233", "Temporal service host:port")
	flags.StringVar(&settings.namespace, "namespace", "default", "Namespace available to this invocation")
	flags.StringVar(&settings.connectionID, "context", "local", "Effective connection identifier")
	flags.StringVar(&settings.receiptDirectory, "receipt-directory", directory, "Directory for local start receipts")
	flags.DurationVar(&settings.timeout, "timeout", 15*time.Second, "Deadline per operation")
	flags.BoolVar(&settings.tls, "tls", false, "Use TLS with the system trust store")
	flags.StringVar(&settings.bearerTokenFile, "bearer-token-file", "", "Read a Temporal bearer token from this file for each call")
	flags.StringVar(&settings.oidcSessionFile, "oidc-session-file", "", "Use an OIDC session created by temporal auth login")
	var inputFile, inline, output, workflowID, runID, workflowType, taskQueue, requestID, arguments string
	if !serve {
		flags.StringVar(&inputFile, "request-file", "", "Read JSON from a file, or - for stdin")
		flags.StringVar(&inline, "input", "", "Read a JSON request directly")
		flags.StringVar(&output, "output", "text", "Output format (text, json, ndjson, none)")
		flags.StringVar(&workflowID, "workflow-id", "", "Workflow ID")
		if op.ID == "workflow.describe" {
			flags.StringVar(&runID, "run-id", "", "Exact Run ID")
		} else {
			flags.StringVar(&workflowType, "workflow-type", "", "Workflow type")
			flags.StringVar(&taskQueue, "task-queue", "", "Workflow task queue")
			flags.StringVar(&requestID, "request-id", "", "Temporal request ID")
			flags.StringVar(&arguments, "arguments", "[]", "JSON array of application arguments")
		}
	}
	if err := flags.Parse(args); errors.Is(err, flag.ErrHelp) {
		fmt.Fprintf(stdout, "Usage: temporal %s [options]\n", command)
		if op != nil {
			fmt.Fprintln(stdout, op.Description)
		}
		flags.SetOutput(stdout)
		flags.PrintDefaults()
		return 0
	} else if err != nil || flags.NArg() != 0 {
		if serve {
			fmt.Fprintln(stderr, "Invalid MCP options. Run temporal mcp --help.")
			return 2
		}
		return printResult(stdout, stderr, output, newResult(op.ID, settings.target()).fail("INVALID_INPUT", "Invalid command options.", "do-not-retry"))
	}

	if settings.bearerTokenFile != "" && settings.oidcSessionFile != "" {
		const message = "Use one credential source: --bearer-token-file or --oidc-session-file."
		if serve {
			fmt.Fprintln(stderr, message)
			return 2
		}
		return printResult(stdout, stderr, output, newResult(op.ID, settings.target()).fail("INVALID_INPUT", message, "do-not-retry"))
	}

	if settings.namespace == "" || settings.connectionID == "" || settings.timeout <= 0 {
		if serve {
			fmt.Fprintln(stderr, "MCP requires a namespace, context, and positive timeout.")
			return 2
		}
		return printResult(stdout, stderr, output, newResult(op.ID, settings.target()).fail("INVALID_INPUT", "A namespace, context, and positive timeout are required.", "do-not-retry"))
	}
	if serve {
		if err := runMCP(ctx, shared, settings); err != nil && ctx.Err() == nil {
			fmt.Fprintln(stderr, "The STDIO MCP server stopped with an error.")
			return 1
		}
		return 0
	}
	if output != "text" && output != "json" && output != "ndjson" && output != "none" {
		fmt.Fprintln(stderr, "Invalid output format.")
		return 2
	}
	usedFields := false
	flags.Visit(func(flag *flag.Flag) {
		switch flag.Name {
		case "workflow-id", "run-id", "workflow-type", "task-queue", "request-id", "arguments":
			usedFields = true
		}
	})
	r := newResult(op.ID, settings.target())
	if (inputFile != "" && inline != "") || ((inputFile != "" || inline != "") && usedFields) {
		return printResult(stdout, stderr, output, r.fail("INVALID_INPUT", "Use one input form: typed flags, --input, or --request-file.", "do-not-retry"))
	}
	var body []byte
	switch {
	case inline != "":
		body = []byte(inline)
	case inputFile != "":
		body, err = readRequest(stdin, inputFile)
	case op.ID == "workflow.describe":
		kind := "workflow-chain"
		if runID != "" {
			kind = "workflow-execution"
		}
		body, err = json.Marshal(describeInput{Selector: execution{
			Kind: kind, ConnectionID: settings.connectionID, Namespace: settings.namespace, WorkflowID: workflowID, RunID: runID,
		}})
	default:
		var values []json.RawMessage
		if err = json.Unmarshal([]byte(arguments), &values); err == nil && values != nil {
			body, err = json.Marshal(map[string]any{
				"namespace": settings.namespace, "workflowId": workflowID, "workflowType": workflowType,
				"taskQueue": taskQueue, "requestId": requestID,
				"arguments": map[string]any{"encoding": "application", "values": values},
			})
		}
	}
	if err != nil || len(body) == 0 || len(body) > maximumRequestBytes {
		return printResult(stdout, stderr, output, r.fail("INVALID_INPUT", "Could not read a valid request within the input size limit.", "do-not-retry"))
	}
	r = settings.execute(ctx, *op, body)
	exit := printResult(stdout, stderr, output, r)
	if ctx.Err() != nil {
		return 130
	}
	return exit
}

func printResult(stdout, stderr io.Writer, format string, value result) int {
	switch format {
	case "json", "ndjson":
		if err := json.NewEncoder(stdout).Encode(value); err != nil {
			return 1
		}
	case "none":
	default:
		if value.Error != nil {
			fmt.Fprintln(stderr, value.Error.Message)
		} else {
			fmt.Fprintf(stdout, "%s %s/%s %s\n", value.Operation, value.Target.Namespace, value.Target.WorkflowID, value.Target.RunID)
		}
	}
	return value.exitCode()
}

func readRequest(stdin io.Reader, path string) ([]byte, error) {
	if path == "-" {
		return io.ReadAll(io.LimitReader(stdin, maximumRequestBytes+1))
	}
	file, err := os.Open(path)
	if err != nil {
		return nil, err
	}
	defer file.Close()
	return io.ReadAll(io.LimitReader(file, maximumRequestBytes+1))
}
