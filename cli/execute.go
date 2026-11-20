package main

import (
	"context"
	"crypto/tls"
	"encoding/json"
	"errors"
	"net"
	"os"
	"time"

	service "go.temporal.io/api/workflowservice/v1"
	"google.golang.org/grpc"
	"google.golang.org/grpc/credentials"
	"google.golang.org/grpc/credentials/insecure"
	"google.golang.org/grpc/metadata"
)

type configuration struct {
	address          string
	namespace        string
	connectionID     string
	receiptDirectory string
	bearerTokenFile  string
	oidcSessionFile  string
	timeout          time.Duration
	tls              bool
}

func (settings configuration) target() target {
	return target{Context: settings.connectionID, Namespace: settings.namespace}
}

func (settings configuration) connect() (*grpc.ClientConn, error) {
	if _, _, err := net.SplitHostPort(settings.address); err != nil {
		return nil, err
	}
	transport := insecure.NewCredentials()
	if settings.tls {
		transport = credentials.NewTLS(&tls.Config{MinVersion: tls.VersionTLS12})
	}
	return grpc.NewClient(settings.address, grpc.WithTransportCredentials(transport), grpc.WithDisableRetry())
}

func (settings configuration) execute(ctx context.Context, op operation, body json.RawMessage) result {
	r := newResult(op.ID, settings.target())
	var value any
	if len(body) > maximumRequestBytes || json.Unmarshal(body, &value) != nil || op.input.Validate(value) != nil {
		return r.fail("INVALID_INPUT", "The request does not match the operation input schema.", "do-not-retry")
	}

	var startRequest *service.StartWorkflowExecutionRequest
	var requestID string
	switch op.ID {
	case "workflow.describe":
		var input describeInput
		if err := json.Unmarshal(body, &input); err != nil {
			return r.fail("INVALID_INPUT", "The Workflow selector is invalid.", "do-not-retry")
		}
		if input.Selector.ConnectionID != settings.connectionID || input.Selector.Namespace != settings.namespace {
			return r.fail("FORBIDDEN", "The selector is outside the configured context or namespace.", "do-not-retry")
		}
		r.Target.WorkflowID, r.Target.RunID = input.Selector.WorkflowID, input.Selector.RunID
	case "workflow.start":
		var input startInput
		if err := json.Unmarshal(body, &input); err != nil {
			return r.fail("INVALID_INPUT", "The Workflow start request is invalid.", "do-not-retry")
		}
		if input.Namespace != settings.namespace {
			return r.fail("FORBIDDEN", "The start is outside the configured namespace.", "do-not-retry")
		}
		r.Target.WorkflowID, requestID = input.WorkflowID, input.RequestID
		request, err := input.request()
		if err != nil {
			return r.fail("INVALID_INPUT", "The Workflow start uses an invalid duration, priority, or encoded payload.", "do-not-retry")
		}
		startRequest = request
	default:
		return r.fail("INTERNAL", "The operation has no handler.", "do-not-retry")
	}

	connection, err := settings.connect()
	if err != nil {
		return r.fail("INVALID_INPUT", "The Temporal address must be a valid host:port.", "do-not-retry")
	}
	defer connection.Close()
	ctx, cancel := context.WithTimeout(ctx, settings.timeout)
	defer cancel()
	bearer, err := settings.bearerToken(ctx)
	if errors.Is(err, errBearerTransport) {
		return r.fail("INVALID_INPUT", errBearerTransport.Error(), "do-not-retry")
	}
	if err != nil {
		return r.fail("UNAUTHENTICATED", err.Error(), "do-not-retry")
	}
	if bearer != "" {
		ctx = metadata.AppendToOutgoingContext(ctx, "authorization", "Bearer "+bearer)
	}
	client := service.NewWorkflowServiceClient(connection)

	if startRequest == nil {
		return validateResult(op, describeWorkflow(ctx, client, r))
	}
	if ctx.Err() != nil {
		return r.fail("CANCELED", "The request ended before dispatch.", "safe-to-retry")
	}
	endpoint := "grpc://" + settings.address
	if settings.tls {
		endpoint = "grpcs://" + settings.address
	}
	if bearer != "" {
		// Store only the transport's auth mode. Receipt replay must always
		// go through the server with the currently supplied credentials.
		endpoint += "#bearer"
	}
	identity, err := prepareReceipt(settings.receiptDirectory, endpoint, r.Target, requestID, value)
	if errors.Is(err, errReceiptConflict) {
		return r.fail("CONFLICT", "The request ID is already bound to different start inputs.", "do-not-retry")
	}
	if err != nil {
		return r.fail("INTERNAL", "The pre-dispatch receipt could not be persisted.", "safe-to-retry")
	}
	r.Receipt = &identity
	path := acceptedReceiptPath(settings.receiptDirectory, identity.OperationID)
	if bearer == "" {
		confirmed, err := os.ReadFile(path)
		if err == nil {
			var previous result
			if err := json.Unmarshal(confirmed, &previous); err != nil || previous.Submission != "accepted" ||
				previous.Receipt == nil || previous.Receipt.OperationID != identity.OperationID || previous.Receipt.RequestID != requestID ||
				previous.Target.Context != r.Target.Context || previous.Target.Namespace != r.Target.Namespace ||
				previous.Target.WorkflowID != r.Target.WorkflowID || previous.Target.RunID == "" ||
				previous.Receipt.RunID != previous.Target.RunID {
				return r.fail("INTERNAL", "The accepted receipt is invalid.", "reconcile-first")
			}
			return validateResult(op, previous)
		}
		if !errors.Is(err, os.ErrNotExist) {
			return r.fail("INTERNAL", "The accepted receipt could not be read.", "reconcile-first")
		}
	}
	if ctx.Err() != nil {
		return r.fail("CANCELED", "The request ended before dispatch.", "safe-to-retry")
	}
	r = validateResult(op, startWorkflow(ctx, client, startRequest, r))
	if r.Submission == "accepted" && r.Error == nil {
		err := writeReceipt(settings.receiptDirectory, path, r)
		if errors.Is(err, os.ErrExist) {
			var concurrent result
			contents, readError := os.ReadFile(path)
			if readError != nil || json.Unmarshal(contents, &concurrent) != nil || concurrent.Target != r.Target {
				err = errReceiptConflict
			} else {
				err = nil
			}
		}
		if err != nil {
			r = r.fail("INTERNAL", "Temporal accepted the start, but its receipt could not be updated.", "reconcile-first")
			r.Outcome = "partial"
		}
	}
	return r
}

func validateResult(op operation, r result) result {
	if r.Error != nil {
		return r
	}
	bytes, err := json.Marshal(r.Data)
	var value any
	if err != nil || json.Unmarshal(bytes, &value) != nil || op.output.Validate(value) != nil {
		r.Data = nil
		r = r.fail("INVALID_RESPONSE", "The response did not match the operation result schema.", "do-not-retry")
		if r.Submission == "accepted" {
			r.Outcome = "partial"
			r.Error.Retry = "reconcile-first"
		}
	}
	return r
}
