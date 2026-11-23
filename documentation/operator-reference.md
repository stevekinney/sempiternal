# CLI and MCP reference

Generated from the built-in Temporal operator registry. Run `pnpm reference:generate` to refresh this file.

Use `temporal help <command>` for flags, examples, and prerequisites. Use `temporal schema get <operation-id>` for the complete input and result schemas. MCP `tools/list` reports tools installed by the current host. Entries that require configuration appear in the built-in reference so you can discover them offline.

The [legacy CLI migration map](cli-migration.json) records old commands and flags, replacement input paths, and explicit gaps.

## Shared operations

| CLI command | MCP tool | Effect | Required JSON fields |
| --- | --- | --- | --- |
| `advanced search-attributes` | `temporal_advanced_search_attributes` | read | See schema |
| `advanced system-info` | `temporal_advanced_system_info` | read | See schema |
| `archival workflow-search` | `temporal_archival_workflow_search` | read | `namespace` |
| `artifact append` | `temporal_artifact_append` | command | `namespace`, `artifactId`, `offset`, `data` |
| `artifact begin` | `temporal_artifact_begin` | command | `namespace`, `kind`, `sizeBytes`, `sha256` |
| `artifact compare-incidents` | `temporal_artifact_compare_incidents` | read | `namespace`, `leftArtifactId`, `rightArtifactId` |
| `artifact discard` | `temporal_artifact_discard` | command | `namespace`, `artifactId` |
| `artifact finalize` | `temporal_artifact_finalize` | command | `namespace`, `artifactId` |
| `artifact list` | `temporal_artifact_list` | read | `namespace` |
| `artifact read` | `temporal_artifact_read` | read | `namespace`, `artifactId` |
| `attached-activity complete` | `temporal_attached_activity_complete` | command | `target`, `result` |
| `attached-activity fail` | `temporal_attached_activity_fail` | command | `target`, `failure` |
| `attached-activity heartbeat` | `temporal_attached_activity_heartbeat` | command | `target`, `details` |
| `attached-activity pause` | `temporal_attached_activity_pause` | command | `execution`, `activityId`, `requestId`, `reason` |
| `attached-activity report-cancellation` | `temporal_attached_activity_report_cancellation` | command | `target`, `details` |
| `attached-activity reset` | `temporal_attached_activity_reset` | command | `execution`, `activityId` |
| `attached-activity resume` | `temporal_attached_activity_resume` | command | `execution`, `activityId` |
| `attached-activity update-options` | `temporal_attached_activity_update_options` | command | `execution`, `activityId`, `change` |
| `attached-nexus describe` | `temporal_attached_nexus_describe` | read | `execution`, `scheduledEventId` |
| `batch describe` | `temporal_batch_describe` | read | `namespace`, `jobId` |
| `batch list` | `temporal_batch_list` | read | `namespace` |
| `batch start` | `temporal_batch_start` | command | `namespace`, `jobId`, `reason`, `target`, `action`, `maxOperationsPerSecond` |
| `batch stop` | `temporal_batch_stop` | command | `namespace`, `jobId`, `reason` |
| `cluster connect` | `temporal_cluster_connect` | command | `address`, `connectionEnabled`, `replicationEnabled` |
| `cluster list` | `temporal_cluster_list` | read | See schema |
| `cluster remove` | `temporal_cluster_remove` | command | `clusterName` |
| `connection capabilities` | `temporal_connection_capabilities` | read | `namespace`, `checks` |
| `connection schema` | `temporal_connection_schema` | read | `namespace` |
| `connection status` | `temporal_connection_status` | read | `namespace` |
| `deployment create` | `temporal_deployment_create` | command | `namespace`, `deployment`, `requestId` |
| `deployment create-version` | `temporal_deployment_create_version` | command | `namespace`, `deployment`, `buildId`, `requestId` |
| `deployment delete` | `temporal_deployment_delete` | command | `namespace`, `deployment` |
| `deployment delete-version` | `temporal_deployment_delete_version` | command | `namespace`, `deployment`, `buildId` |
| `deployment describe` | `temporal_deployment_describe` | read | `namespace`, `deployment` |
| `deployment describe-version` | `temporal_deployment_describe_version` | read | `namespace`, `deployment`, `buildId` |
| `deployment list` | `temporal_deployment_list` | read | `namespace` |
| `deployment set-current` | `temporal_deployment_set_current` | command | `namespace`, `deployment`, `target`, `conflictToken` |
| `deployment set-manager` | `temporal_deployment_set_manager` | command | `namespace`, `deployment`, `change` |
| `deployment set-ramping` | `temporal_deployment_set_ramping` | command | `namespace`, `deployment`, `target`, `conflictToken`, `percentage` |
| `deployment update-version-metadata` | `temporal_deployment_update_version_metadata` | command | `namespace`, `deployment`, `buildId` |
| `doctor` | `temporal_connection_doctor` | read | `namespace` |
| `extension list` | `temporal_extension_list` | read | `namespace` |
| `history compare` | `temporal_history_compare` | read | `left`, `right` |
| `history corpus capture` | `temporal_history_corpus_capture` | read | `namespace`, `runs` |
| `history export` | `temporal_history_export` | read | `execution` |
| `history export-diagnostic` | `temporal_history_export_diagnostic` | read | `execution` |
| `history follow` | `temporal_history_follow` | observation | `execution` |
| `history page` | `temporal_history_page` | read | `execution` |
| `history reverse-page` | `temporal_history_reverse_page` | read | `execution` |
| `host auth login` | `temporal_host_auth_login` | command | `preset` |
| `host auth logout` | `temporal_host_auth_logout` | command | `preset` |
| `host auth status` | `temporal_host_auth_status` | read | `preset` |
| `host codec start` | `temporal_host_codec_start` | command | `preset` |
| `host codec status` | `temporal_host_codec_status` | read | `preset` |
| `host codec stop` | `temporal_host_codec_stop` | command | `preset` |
| `host dev down` | `temporal_host_dev_down` | command | `preset` |
| `host dev status` | `temporal_host_dev_status` | read | `preset` |
| `host dev up` | `temporal_host_dev_up` | command | `preset` |
| `host history replay` | `temporal_host_history_replay` | command | `preset` |
| `host server start` | `temporal_host_server_start` | command | `preset` |
| `host server status` | `temporal_host_server_status` | read | `preset` |
| `host server stop` | `temporal_host_server_stop` | command | `preset` |
| `incident capture` | `temporal_incident_capture` | read | `execution` |
| `namespace add-search-attributes` | `temporal_namespace_add_search_attributes` | command | `namespace`, `attributes` |
| `namespace delete` | `temporal_namespace_delete` | command | `namespace` |
| `namespace describe` | `temporal_namespace_describe` | read | `namespace` |
| `namespace list` | `temporal_namespace_list` | read | See schema |
| `namespace register` | `temporal_namespace_register` | command | `namespace`, `description`, `retention` |
| `namespace remove-search-attributes` | `temporal_namespace_remove_search_attributes` | command | `namespace`, `attributes` |
| `namespace search-attributes` | `temporal_namespace_search_attributes` | read | `namespace` |
| `namespace update` | `temporal_namespace_update` | command | `namespace`, `description` |
| `nexus-endpoint create` | `temporal_nexus_endpoint_create` | command | `name`, `targetNamespace`, `taskQueue` |
| `nexus-endpoint delete` | `temporal_nexus_endpoint_delete` | command | `endpointId`, `version` |
| `nexus-endpoint describe` | `temporal_nexus_endpoint_describe` | read | `endpointId` |
| `nexus-endpoint list` | `temporal_nexus_endpoint_list` | read | See schema |
| `nexus-endpoint update` | `temporal_nexus_endpoint_update` | command | `endpointId`, `version`, `name`, `targetNamespace`, `taskQueue` |
| `payload decode` | `temporal_payload_decode` | read | `resource`, `fieldPath` |
| `payload download` | `temporal_payload_download` | read | `resource`, `fieldPath` |
| `plan apply` | `temporal_plan_apply` | command | `plan`, `confirm` |
| `plan prepare` | `temporal_plan_prepare` | read | `request` |
| `plan show` | `temporal_plan_show` | read | `plan` |
| `receipt get` | `temporal_receipt_get` | read | `namespace`, `operationId` |
| `receipt inspect-write` | `temporal_receipt_inspect_write` | read | `receipt` |
| `receipt list` | `temporal_receipt_list` | read | `namespace` |
| `receipt reconcile` | `temporal_receipt_reconcile` | read | `receipt` |
| `reconciliation apply` | `temporal_reconciliation_apply` | command | `plan`, `confirm` |
| `reconciliation prepare` | `temporal_reconciliation_prepare` | read | `desired` |
| `schedule count` | `temporal_schedule_count` | read | `namespace` |
| `schedule create` | `temporal_schedule_create` | command | `namespace`, `scheduleId`, `requestId`, `definition` |
| `schedule delete` | `temporal_schedule_delete` | command | `namespace`, `scheduleId` |
| `schedule describe` | `temporal_schedule_describe` | read | `namespace`, `scheduleId` |
| `schedule list` | `temporal_schedule_list` | read | `namespace` |
| `schedule matching-times` | `temporal_schedule_matching_times` | read | `namespace`, `scheduleId`, `start`, `end` |
| `schedule patch` | `temporal_schedule_patch` | command | `namespace`, `scheduleId`, `requestId`, `change` |
| `schedule update` | `temporal_schedule_update` | command | `namespace`, `scheduleId`, `requestId`, `definition`, `conflictToken` |
| `server cluster-info` | `temporal_server_cluster_info` | read | See schema |
| `server health` | `temporal_server_health` | read | See schema |
| `server index-search-attributes` | `temporal_server_index_search_attributes` | read | See schema |
| `server system-info` | `temporal_server_system_info` | read | See schema |
| `standalone-activity cancel` | `temporal_standalone_activity_cancel` | command | `namespace`, `activityId`, `runId`, `requestId`, `reason` |
| `standalone-activity count` | `temporal_standalone_activity_count` | read | `namespace` |
| `standalone-activity delete` | `temporal_standalone_activity_delete` | command | `namespace`, `activityId`, `runId` |
| `standalone-activity describe` | `temporal_standalone_activity_describe` | read | `namespace`, `activityId`, `runId` |
| `standalone-activity list` | `temporal_standalone_activity_list` | read | `namespace` |
| `standalone-activity pause` | `temporal_standalone_activity_pause` | command | `namespace`, `activityId`, `runId`, `requestId`, `reason` |
| `standalone-activity reset` | `temporal_standalone_activity_reset` | command | `namespace`, `activityId`, `runId`, `requestId` |
| `standalone-activity result` | `temporal_standalone_activity_result` | observation | `namespace`, `activityId`, `runId` |
| `standalone-activity resume` | `temporal_standalone_activity_resume` | command | `namespace`, `activityId`, `runId`, `requestId`, `reason` |
| `standalone-activity start` | `temporal_standalone_activity_start` | command | `namespace`, `requestId`, `activityId`, `activityType`, `taskQueue`, `arguments` |
| `standalone-activity terminate` | `temporal_standalone_activity_terminate` | command | `namespace`, `activityId`, `runId`, `requestId`, `reason` |
| `standalone-activity update-options` | `temporal_standalone_activity_update_options` | command | `namespace`, `activityId`, `runId`, `requestId`, `change` |
| `standalone-nexus cancel` | `temporal_standalone_nexus_cancel` | command | `namespace`, `operationId`, `runId`, `requestId`, `reason` |
| `standalone-nexus count` | `temporal_standalone_nexus_count` | read | `namespace` |
| `standalone-nexus delete` | `temporal_standalone_nexus_delete` | command | `namespace`, `operationId`, `runId` |
| `standalone-nexus describe` | `temporal_standalone_nexus_describe` | read | `namespace`, `operationId`, `runId` |
| `standalone-nexus list` | `temporal_standalone_nexus_list` | read | `namespace` |
| `standalone-nexus result` | `temporal_standalone_nexus_result` | observation | `namespace`, `operationId`, `runId` |
| `standalone-nexus start` | `temporal_standalone_nexus_start` | command | `namespace`, `requestId`, `operationId`, `endpoint`, `service`, `operation`, `input`, `scheduleToCloseTimeout` |
| `standalone-nexus terminate` | `temporal_standalone_nexus_terminate` | command | `namespace`, `operationId`, `runId`, `requestId`, `reason` |
| `task-queue build-id-compatibility` | `temporal_task_queue_build_id_compatibility` | read | `namespace`, `taskQueue` |
| `task-queue build-id-reachability` | `temporal_task_queue_build_id_reachability` | read | `namespace`, `buildIds`, `taskQueues` |
| `task-queue change-configuration` | `temporal_task_queue_change_configuration` | command | `queue` |
| `task-queue diagnose` | `temporal_task_queue_diagnose` | read | `queue` |
| `task-queue partitions` | `temporal_task_queue_partitions` | read | `queue` |
| `task-queue section` | `temporal_task_queue_section` | read | `queue`, `section` |
| `task-queue telemetry` | `temporal_task_queue_telemetry` | read | `queue`, `from`, `to` |
| `task-queue update-build-id-compatibility` | `temporal_task_queue_update_build_id_compatibility` | command | `namespace`, `taskQueue`, `change` |
| `task-queue update-versioning-rules` | `temporal_task_queue_update_versioning_rules` | command | `namespace`, `taskQueue`, `conflictToken`, `operation` |
| `task-queue versioning-rules` | `temporal_task_queue_versioning_rules` | read | `namespace`, `taskQueue` |
| `view delete` | `temporal_view_delete` | command | `namespace`, `name` |
| `view export` | `temporal_view_export` | read | `namespace`, `project` |
| `view get` | `temporal_view_get` | read | `namespace`, `name` |
| `view import` | `temporal_view_import` | command | `namespace`, `bundle` |
| `view list` | `temporal_view_list` | read | `namespace` |
| `view run` | `temporal_view_run` | read | `namespace`, `name` |
| `view save` | `temporal_view_save` | command | `name`, `preset` |
| `worker count` | `temporal_worker_count` | read | `namespace` |
| `worker describe` | `temporal_worker_describe` | read | `namespace`, `workerInstanceKey` |
| `worker list` | `temporal_worker_list` | read | `namespace` |
| `worker update-configuration` | `temporal_worker_update_configuration` | command | `namespace`, `workerInstanceKey`, `workerGroupingKey`, `reason`, `workflowCacheSize` |
| `worker-fleet apply` | `temporal_worker_fleet_apply` | command | `plan`, `confirm` |
| `worker-fleet prepare` | `temporal_worker_fleet_prepare` | read | `desired` |
| `workflow apply-reset-plan` | `temporal_workflow_apply_reset_plan` | command | `plan`, `confirm` |
| `workflow change-priority` | `temporal_workflow_change_priority` | command | `execution`, `change` |
| `workflow change-version` | `temporal_workflow_change_version` | command | `execution`, `override` |
| `workflow count` | `temporal_workflow_count` | read | `criteria` |
| `workflow delete` | `temporal_workflow_delete` | command | `execution` |
| `workflow describe` | `temporal_workflow_describe` | read | `selector` |
| `workflow explain` | `temporal_workflow_explain` | read | `execution` |
| `workflow metadata` | `temporal_workflow_metadata` | read | `execution` |
| `workflow pause` | `temporal_workflow_pause` | command | `execution`, `requestId`, `reason` |
| `workflow poll-update` | `temporal_workflow_poll_update` | observation | `execution`, `updateId` |
| `workflow prepare-reset` | `temporal_workflow_prepare_reset` | read | `execution`, `requestId`, `reason`, `workflowTaskFinishEventId` |
| `workflow query` | `temporal_workflow_query` | read | `execution`, `name`, `arguments` |
| `workflow request-cancellation` | `temporal_workflow_request_cancellation` | command | `execution`, `requestId` |
| `workflow reset` | `temporal_workflow_reset` | command | `execution`, `requestId`, `reason`, `workflowTaskFinishEventId` |
| `workflow reset-plan` | `temporal_workflow_reset_plan` | read | `execution`, `requestId`, `reason`, `workflowTaskFinishEventId` |
| `workflow reset-points` | `temporal_workflow_reset_points` | read | `execution` |
| `workflow result` | `temporal_workflow_result` | read | `execution` |
| `workflow resume` | `temporal_workflow_resume` | command | `execution`, `requestId`, `reason` |
| `workflow search` | `temporal_workflow_search` | read | `criteria` |
| `workflow signal` | `temporal_workflow_signal` | command | `execution`, `requestId`, `name`, `arguments` |
| `workflow signal-with-start` | `temporal_workflow_signal_with_start` | command | `namespace`, `workflowId`, `workflowType`, `taskQueue`, `requestId`, `arguments`, `signalName`, `signalArguments` |
| `workflow stack-trace` | `temporal_workflow_stack_trace` | read | `execution` |
| `workflow start` | `temporal_workflow_start` | command | `namespace`, `workflowId`, `workflowType`, `taskQueue`, `requestId`, `arguments` |
| `workflow terminate` | `temporal_workflow_terminate` | command | `execution`, `reason` |
| `workflow trace` | `temporal_workflow_trace` | read | `execution` |
| `workflow update` | `temporal_workflow_update` | command | `execution`, `updateId`, `name`, `arguments` |
| `workflow update-with-start` | `temporal_workflow_update_with_start` | command | `namespace`, `workflowId`, `workflowType`, `taskQueue`, `requestId`, `arguments`, `update` |
| `workflow-rule create` | `temporal_workflow_rule_create` | command | `namespace`, `ruleId`, `description`, `activityPredicate`, `action` |
| `workflow-rule delete` | `temporal_workflow_rule_delete` | command | `namespace`, `ruleId` |
| `workflow-rule describe` | `temporal_workflow_rule_describe` | read | `namespace`, `ruleId` |
| `workflow-rule list` | `temporal_workflow_rule_list` | read | `namespace` |
| `workflow-rule trigger` | `temporal_workflow_rule_trigger` | command | `execution`, `ruleId` |
| `workflow-stream offset` | `temporal_workflow_stream_offset` | read | `execution` |
| `workflow-stream poll` | `temporal_workflow_stream_poll` | observation | `execution`, `topics`, `offset`, `pollId` |

## Local and discovery commands

| CLI command | Purpose |
| --- | --- |
| `auth login` | Sign in to an OIDC provider and persist the session for later invocations. |
| `auth logout` | Remove the local OIDC session. |
| `auth status` | Inspect the state of a saved OIDC session. |
| `codec start` | Serve Temporal Payload Codec requests on loopback. |
| `completion` | Print Bash, Zsh, Fish, or PowerShell command and flag completions. |
| `completion bash` | Print command and flag completions for bash. |
| `completion fish` | Print command and flag completions for fish. |
| `completion powershell` | Print command and flag completions for powershell. |
| `completion zsh` | Print command and flag completions for zsh. |
| `dev down` | Stop the worktree development environment. |
| `dev status` | Inspect the worktree development environment. |
| `dev up` | Start a worktree-scoped server, Worker, and seed scenario. |
| `help` | Show help for a command or return its machine-readable entry. |
| `help search` | Search command paths, flags, and descriptions. |
| `history replay` | Replay an encoded History or a frozen corpus with an SDK Workflow bundle. |
| `mcp` | Serve the installed Temporal operations through MCP over stdin and stdout. |
| `mcp check` | Start a STDIO MCP subprocess, validate tool discovery, and run Temporal doctor through it. |
| `mcp configuration` | Print STDIO client launch configuration with credential paths redacted by default. |
| `mcp tools` | Describe the built-in MCP tool catalog and its input and output contract identifiers. |
| `schema` | Print the schemas installed by the selected operator configuration. |
| `schema get` | Print one built-in input and output schema by operation ID. |
| `schema list` | List the built-in operation schemas offline. |
| `server start` | Start an embedded OSS Temporal server on loopback and report its address. |
| `ui start` | Serve the bundled Web UI on loopback for an existing Temporal frontend. |
