package main

import "google.golang.org/grpc/codes"

type target struct {
	Context    string `json:"context"`
	Namespace  string `json:"namespace"`
	WorkflowID string `json:"workflowId,omitempty"`
	RunID      string `json:"runId,omitempty"`
}

type operationError struct {
	Code     string `json:"code"`
	Message  string `json:"message"`
	Retry    string `json:"retry"`
	GRPCCode *int   `json:"grpcCode,omitempty"`
}

type result struct {
	SchemaVersion string          `json:"schemaVersion"`
	Operation     string          `json:"operation"`
	Outcome       string          `json:"outcome"`
	Submission    string          `json:"submission"`
	Target        target          `json:"target"`
	Data          any             `json:"data"`
	Page          any             `json:"page"`
	Error         *operationError `json:"error"`
	Warnings      []string        `json:"warnings"`
	Receipt       *receipt        `json:"receipt"`
}

func newResult(id string, target target) result {
	return result{
		SchemaVersion: "temporal.cli/v1", Operation: id, Outcome: "succeeded",
		Submission: "none", Target: target, Warnings: []string{},
	}
}

func (r result) fail(code, message, retry string) result {
	r.Outcome = "failed"
	r.Error = &operationError{Code: code, Message: message, Retry: retry}
	return r
}

func (r result) rpcFailure(code codes.Code, dispatched bool) result {
	v := int(code)
	if dispatched {
		switch code {
		case codes.Canceled, codes.Unknown, codes.DeadlineExceeded, codes.Internal, codes.Unavailable, codes.DataLoss:
			r = r.fail("UNKNOWN_OUTCOME", "Start acceptance could not be confirmed. Reconcile before retrying with the same request ID.", "reconcile-first")
			r.Outcome, r.Submission = "unknown", "unknown"
			r.Error.GRPCCode = &v
			return r
		}
		r.Submission = "rejected"
	}
	switch code {
	case codes.InvalidArgument:
		r = r.fail("INVALID_INPUT", "Temporal rejected the input.", "do-not-retry")
	case codes.AlreadyExists, codes.Aborted, codes.FailedPrecondition:
		r = r.fail("CONFLICT", "Temporal rejected the operation because its preconditions were not met.", "do-not-retry")
	case codes.NotFound:
		r = r.fail("NOT_FOUND", "Temporal could not find the requested resource.", "do-not-retry")
	case codes.PermissionDenied:
		r = r.fail("FORBIDDEN", "Temporal denied the operation.", "do-not-retry")
	case codes.Unauthenticated:
		r = r.fail("UNAUTHENTICATED", "Temporal could not authenticate the caller.", "do-not-retry")
	case codes.Unimplemented:
		r = r.fail("UNSUPPORTED", "The server does not support this operation.", "do-not-retry")
	case codes.DeadlineExceeded:
		r = r.fail("DEADLINE_EXCEEDED", "The request deadline elapsed.", "safe-to-retry")
	case codes.Unavailable:
		r = r.fail("UNAVAILABLE", "Temporal is unavailable.", "safe-to-retry")
	case codes.Canceled:
		r = r.fail("CANCELED", "The request was canceled.", "safe-to-retry")
	default:
		r = r.fail("INTERNAL", "The operation could not be completed.", "unknown")
	}
	r.Error.GRPCCode = &v
	return r
}

func (r result) exitCode() int {
	if r.Error == nil {
		return 0
	}
	switch r.Error.Code {
	case "INVALID_INPUT":
		return 2
	case "UNAUTHENTICATED", "FORBIDDEN":
		return 4
	case "NOT_FOUND":
		return 3
	case "CONFLICT":
		return 5
	case "UNAVAILABLE", "DEADLINE_EXCEEDED":
		return 6
	case "UNKNOWN_OUTCOME":
		return 9
	case "UNSUPPORTED":
		return 10
	case "CANCELED":
		return 130
	default:
		return 1
	}
}
