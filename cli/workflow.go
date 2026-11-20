package main

import (
	"context"
	"encoding/json"
	"fmt"
	"strconv"
	"strings"

	common "go.temporal.io/api/common/v1"
	deployment "go.temporal.io/api/deployment/v1"
	enums "go.temporal.io/api/enums/v1"
	taskqueue "go.temporal.io/api/taskqueue/v1"
	workflow "go.temporal.io/api/workflow/v1"
	service "go.temporal.io/api/workflowservice/v1"
	"google.golang.org/grpc/status"
	"google.golang.org/protobuf/encoding/protojson"
	"google.golang.org/protobuf/types/known/durationpb"
	"google.golang.org/protobuf/types/known/timestamppb"
)

type execution struct {
	Kind         string `json:"kind"`
	ConnectionID string `json:"connectionId"`
	Namespace    string `json:"namespace"`
	WorkflowID   string `json:"workflowId"`
	RunID        string `json:"runId,omitempty"`
}

type describeInput struct {
	Selector execution `json:"selector"`
}

type preciseTime struct {
	Seconds string `json:"seconds"`
	Nanos   int32  `json:"nanos"`
}

type startInput struct {
	Namespace        string       `json:"namespace"`
	WorkflowID       string       `json:"workflowId"`
	WorkflowType     string       `json:"workflowType"`
	TaskQueue        string       `json:"taskQueue"`
	RequestID        string       `json:"requestId"`
	ExecutionTimeout *preciseTime `json:"executionTimeout,omitempty"`
	RunTimeout       *preciseTime `json:"runTimeout,omitempty"`
	TaskTimeout      *preciseTime `json:"taskTimeout,omitempty"`
	Arguments        struct {
		Encoding string            `json:"encoding"`
		Values   []json.RawMessage `json:"values"`
		Payloads []json.RawMessage `json:"payloads"`
	} `json:"arguments"`
	ConflictPolicy   string                     `json:"conflictPolicy,omitempty"`
	ReusePolicy      string                     `json:"reusePolicy,omitempty"`
	CronSchedule     string                     `json:"cronSchedule,omitempty"`
	Priority         json.RawMessage            `json:"priority,omitempty"`
	SearchAttributes map[string]json.RawMessage `json:"searchAttributes,omitempty"`
}

func timestamp(value *timestamppb.Timestamp) *preciseTime {
	if value == nil {
		return nil
	}
	return &preciseTime{Seconds: strconv.FormatInt(value.Seconds, 10), Nanos: value.Nanos}
}

func duration(value *preciseTime) (*durationpb.Duration, error) {
	if value == nil {
		return nil, nil
	}
	seconds, err := strconv.ParseInt(value.Seconds, 10, 64)
	if err != nil {
		return nil, err
	}
	result := &durationpb.Duration{Seconds: seconds, Nanos: value.Nanos}
	return result, result.CheckValid()
}

func payload(value json.RawMessage) *common.Payload {
	return &common.Payload{Metadata: map[string][]byte{"encoding": []byte("json/plain")}, Data: value}
}

func (input startInput) request() (*service.StartWorkflowExecutionRequest, error) {
	request := &service.StartWorkflowExecutionRequest{
		Namespace: input.Namespace, WorkflowId: input.WorkflowID,
		WorkflowType: &common.WorkflowType{Name: input.WorkflowType},
		TaskQueue:    &taskqueue.TaskQueue{Name: input.TaskQueue},
		RequestId:    input.RequestID, Identity: "temporal-toolkit-cli",
		Input: &common.Payloads{}, CronSchedule: input.CronSchedule,
		WorkflowIdConflictPolicy: map[string]enums.WorkflowIdConflictPolicy{
			"fail":               enums.WORKFLOW_ID_CONFLICT_POLICY_FAIL,
			"use-existing":       enums.WORKFLOW_ID_CONFLICT_POLICY_USE_EXISTING,
			"terminate-existing": enums.WORKFLOW_ID_CONFLICT_POLICY_TERMINATE_EXISTING,
		}[input.ConflictPolicy],
		WorkflowIdReusePolicy: map[string]enums.WorkflowIdReusePolicy{
			"allow-duplicate":             enums.WORKFLOW_ID_REUSE_POLICY_ALLOW_DUPLICATE,
			"allow-duplicate-failed-only": enums.WORKFLOW_ID_REUSE_POLICY_ALLOW_DUPLICATE_FAILED_ONLY,
			"reject-duplicate":            enums.WORKFLOW_ID_REUSE_POLICY_REJECT_DUPLICATE,
		}[input.ReusePolicy],
	}
	for _, time := range []struct {
		input *preciseTime
		field **durationpb.Duration
	}{{input.ExecutionTimeout, &request.WorkflowExecutionTimeout}, {input.RunTimeout, &request.WorkflowRunTimeout}, {input.TaskTimeout, &request.WorkflowTaskTimeout}} {
		value, err := duration(time.input)
		if err != nil {
			return nil, err
		}
		*time.field = value
	}
	for _, value := range input.Arguments.Values {
		request.Input.Payloads = append(request.Input.Payloads, payload(value))
	}
	for _, value := range input.Arguments.Payloads {
		var encoded common.Payload
		if err := protojson.Unmarshal(value, &encoded); err != nil {
			return nil, err
		}
		request.Input.Payloads = append(request.Input.Payloads, &encoded)
	}
	if input.Priority != nil {
		request.Priority = &common.Priority{}
		if err := protojson.Unmarshal(input.Priority, request.Priority); err != nil {
			return nil, err
		}
	}
	if input.SearchAttributes != nil {
		request.SearchAttributes = &common.SearchAttributes{IndexedFields: make(map[string]*common.Payload)}
		for key, value := range input.SearchAttributes {
			request.SearchAttributes.IndexedFields[key] = &common.Payload{
				Metadata: map[string][]byte{"encoding": []byte("json/plain")}, Data: value,
			}
		}
	}
	return request, nil
}

func workflowExecution(target target) execution {
	return execution{
		Kind: "workflow-execution", ConnectionID: target.Context, Namespace: target.Namespace,
		WorkflowID: target.WorkflowID, RunID: target.RunID,
	}
}

func versionIdentity(version *deployment.WorkerDeploymentVersion) map[string]string {
	return map[string]string{"deployment": version.GetDeploymentName(), "buildId": version.GetBuildId()}
}

func inspectOverride(value *workflow.VersioningOverride) (map[string]any, error) {
	switch {
	case value == nil:
		return map[string]any{"type": "none"}, nil
	case value.GetPinned() != nil:
		pin := value.GetPinned()
		if pin.GetVersion() == nil {
			return map[string]any{"type": "existing-pin", "behavior": pin.GetBehavior()}, nil
		}
		return map[string]any{"type": "pinned", "version": versionIdentity(pin.GetVersion()), "behavior": pin.GetBehavior()}, nil
	case value.GetOneTime() != nil:
		return map[string]any{"type": "one-time", "version": versionIdentity(value.GetOneTime().GetTargetDeploymentVersion())}, nil
	}
	if upgrade, ok := value.GetOverride().(*workflow.VersioningOverride_AutoUpgrade); ok {
		if !upgrade.AutoUpgrade {
			return nil, fmt.Errorf("invalid auto-upgrade override")
		}
		return map[string]any{"type": "auto-upgrade"}, nil
	}
	observation, err := (protojson.MarshalOptions{UseEnumNumbers: true}).Marshal(value)
	return map[string]any{"type": "unknown", "observation": json.RawMessage(observation)}, err
}

func describeWorkflow(ctx context.Context, client service.WorkflowServiceClient, r result) result {
	response, err := client.DescribeWorkflowExecution(ctx, &service.DescribeWorkflowExecutionRequest{
		Namespace: r.Target.Namespace,
		Execution: &common.WorkflowExecution{WorkflowId: r.Target.WorkflowID, RunId: r.Target.RunID},
	})
	if err != nil {
		return r.rpcFailure(status.Code(err), false)
	}
	info := response.GetWorkflowExecutionInfo()
	resolved := info.GetExecution()
	if resolved.GetWorkflowId() != r.Target.WorkflowID || resolved.GetRunId() == "" ||
		(r.Target.RunID != "" && resolved.GetRunId() != r.Target.RunID) {
		return r.fail("INVALID_RESPONSE", "Temporal returned a different or unresolved execution.", "do-not-retry")
	}
	r.Target.RunID = resolved.GetRunId()
	name, present := enums.WorkflowExecutionStatus_name[int32(info.GetStatus())]
	statusName := "unknown"
	if present {
		statusName = strings.ToLower(strings.ReplaceAll(strings.TrimPrefix(name, "WORKFLOW_EXECUTION_STATUS_"), "_", "-"))
	}
	override, err := inspectOverride(info.GetVersioningInfo().GetVersioningOverride())
	if err != nil {
		return r.fail("INVALID_RESPONSE", "Temporal returned invalid versioning information.", "do-not-retry")
	}
	r.Data = struct {
		Execution          execution      `json:"execution"`
		Status             string         `json:"status"`
		StatusCode         int32          `json:"statusCode"`
		WorkflowType       string         `json:"workflowType,omitempty"`
		StartTime          *preciseTime   `json:"startTime,omitempty"`
		CloseTime          *preciseTime   `json:"closeTime,omitempty"`
		VersioningOverride map[string]any `json:"versioningOverride"`
	}{workflowExecution(r.Target), statusName, int32(info.GetStatus()), info.GetType().GetName(), timestamp(info.GetStartTime()), timestamp(info.GetCloseTime()), override}
	return r
}

func startWorkflow(ctx context.Context, client service.WorkflowServiceClient, request *service.StartWorkflowExecutionRequest, r result) result {
	response, err := client.StartWorkflowExecution(ctx, request)
	if err != nil {
		return r.rpcFailure(status.Code(err), true)
	}
	r.Submission = "accepted"
	r.Target.RunID = response.GetRunId()
	r.Receipt.RunID = r.Target.RunID
	disposition := "reused"
	if response.GetStarted() {
		disposition = "started"
	}
	r.Data = struct {
		Outcome             string            `json:"outcome"`
		Correlation         map[string]string `json:"correlation"`
		Disposition         string            `json:"disposition"`
		FirstExecutionRunID string            `json:"firstExecutionRunId,omitempty"`
		Execution           execution         `json:"execution"`
	}{"accepted", map[string]string{"requestId": request.RequestId}, disposition, response.GetFirstExecutionRunId(), workflowExecution(r.Target)}
	return r
}
