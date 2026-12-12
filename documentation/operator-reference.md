# CLI and MCP reference

Generated from the built-in Temporal operator registry. Run `pnpm reference:generate` to refresh this file.

Use `sempiternal help <command>` for flags, examples, and prerequisites. Use `sempiternal schema get <operation-id>` for the complete input and result schemas. MCP `tools/list` reports tools installed by the current host. Entries that require configuration appear in the built-in reference so you can discover them offline.

The [legacy CLI migration map](cli-migration.json) records old commands and flags, replacement input paths, and explicit gaps.

## Shared operations

Every shared command offers these common flags. The last column lists additional flags advertised for that command. MCP callers supply structured JSON matching the input schema.

`--profile`, `--profiles-file`, `--address`, `--tls`, `--tls-cert-path`, `--tls-key-path`, `--tls-ca-path`, `--tls-server-name`, `--namespace`, `--context`, `--cluster`, `--bearer-token-file`, `--oidc-session-file`, `--module`, `--timeout`, `--output`, `--codec-endpoint`, `--codec-bearer-token-file`

| CLI command | MCP tool | Effect | Required JSON fields | Additional flags |
| --- | --- | --- | --- | --- |
| `advanced search-attributes` | `temporal_advanced_search_attributes` | read | See schema | `--input`, `--request-file` |
| `advanced system-info` | `temporal_advanced_system_info` | read | See schema | `--input`, `--request-file` |
| `application describe` | `temporal_application_describe` | read | `namespace` | `--input`, `--request-file` |
| `approval decide` | `temporal_approval_decide` | command | `execution`, `approvalId`, `revision`, `actionDigest`, `outcome`, `commandId` | `--input`, `--request-file` |
| `approval inspect` | `temporal_approval_inspect` | read | `execution` | `--input`, `--request-file` |
| `archival workflow-search` | `temporal_archival_workflow_search` | read | `namespace` | `--input`, `--request-file` |
| `artifact append` | `temporal_artifact_append` | command | `namespace`, `artifactId`, `offset`, `data` | `--input`, `--request-file`, `--artifacts-directory` |
| `artifact begin` | `temporal_artifact_begin` | command | `namespace`, `kind`, `sizeBytes`, `sha256` | `--input`, `--request-file`, `--artifacts-directory` |
| `artifact compare-incidents` | `temporal_artifact_compare_incidents` | read | `namespace`, `leftArtifactId`, `rightArtifactId` | `--input`, `--request-file`, `--artifacts-directory` |
| `artifact discard` | `temporal_artifact_discard` | command | `namespace`, `artifactId` | `--input`, `--request-file`, `--artifacts-directory` |
| `artifact finalize` | `temporal_artifact_finalize` | command | `namespace`, `artifactId` | `--input`, `--request-file`, `--artifacts-directory` |
| `artifact list` | `temporal_artifact_list` | read | `namespace` | `--input`, `--request-file`, `--artifacts-directory` |
| `artifact read` | `temporal_artifact_read` | read | `namespace`, `artifactId` | `--input`, `--request-file`, `--artifacts-directory` |
| `attached-activity complete` | `temporal_attached_activity_complete` | command | `target`, `result` | `--input`, `--request-file` |
| `attached-activity fail` | `temporal_attached_activity_fail` | command | `target`, `failure` | `--input`, `--request-file` |
| `attached-activity heartbeat` | `temporal_attached_activity_heartbeat` | command | `target`, `details` | `--input`, `--request-file` |
| `attached-activity pause` | `temporal_attached_activity_pause` | command | `execution`, `activityId`, `requestId`, `reason` | `--input`, `--request-file` |
| `attached-activity report-cancellation` | `temporal_attached_activity_report_cancellation` | command | `target`, `details` | `--input`, `--request-file` |
| `attached-activity reset` | `temporal_attached_activity_reset` | command | `execution`, `activityId` | `--input`, `--request-file` |
| `attached-activity resume` | `temporal_attached_activity_resume` | command | `execution`, `activityId` | `--input`, `--request-file` |
| `attached-activity update-options` | `temporal_attached_activity_update_options` | command | `execution`, `activityId`, `change` | `--input`, `--request-file` |
| `attached-nexus describe` | `temporal_attached_nexus_describe` | read | `execution`, `scheduledEventId` | `--input`, `--request-file` |
| `batch describe` | `temporal_batch_describe` | read | `namespace`, `jobId` | `--input`, `--request-file` |
| `batch list` | `temporal_batch_list` | read | `namespace` | `--input`, `--request-file` |
| `batch start` | `temporal_batch_start` | command | `namespace`, `jobId`, `reason`, `target`, `action`, `maxOperationsPerSecond` | `--input`, `--request-file` |
| `batch stop` | `temporal_batch_stop` | command | `namespace`, `jobId`, `reason` | `--input`, `--request-file` |
| `cluster connect` | `temporal_cluster_connect` | command | `address`, `connectionEnabled`, `replicationEnabled` | `--input`, `--request-file` |
| `cluster list` | `temporal_cluster_list` | read | See schema | `--input`, `--request-file` |
| `cluster remove` | `temporal_cluster_remove` | command | `clusterName` | `--input`, `--request-file` |
| `connection capabilities` | `temporal_connection_capabilities` | read | `namespace`, `checks` | `--input`, `--request-file` |
| `connection schema` | `temporal_connection_schema` | read | `namespace` | `--input`, `--request-file` |
| `connection status` | `temporal_connection_status` | read | `namespace` | `--input`, `--request-file`, `--watch`, `--watch-samples`, `--watch-interval-ms` |
| `deployment create` | `temporal_deployment_create` | command | `namespace`, `deployment`, `requestId` | `--input`, `--request-file` |
| `deployment create-version` | `temporal_deployment_create_version` | command | `namespace`, `deployment`, `buildId`, `requestId` | `--input`, `--request-file` |
| `deployment delete` | `temporal_deployment_delete` | command | `namespace`, `deployment` | `--input`, `--request-file` |
| `deployment delete-version` | `temporal_deployment_delete_version` | command | `namespace`, `deployment`, `buildId` | `--input`, `--request-file` |
| `deployment describe` | `temporal_deployment_describe` | read | `namespace`, `deployment` | `--input`, `--request-file` |
| `deployment describe-version` | `temporal_deployment_describe_version` | read | `namespace`, `deployment`, `buildId` | `--input`, `--request-file` |
| `deployment list` | `temporal_deployment_list` | read | `namespace` | `--input`, `--request-file` |
| `deployment set-current` | `temporal_deployment_set_current` | command | `namespace`, `deployment`, `target`, `conflictToken` | `--input`, `--request-file` |
| `deployment set-manager` | `temporal_deployment_set_manager` | command | `namespace`, `deployment`, `change` | `--input`, `--request-file` |
| `deployment set-ramping` | `temporal_deployment_set_ramping` | command | `namespace`, `deployment`, `target`, `conflictToken`, `percentage` | `--input`, `--request-file` |
| `deployment update-version-metadata` | `temporal_deployment_update_version_metadata` | command | `namespace`, `deployment`, `buildId` | `--input`, `--request-file` |
| `doctor` | `temporal_connection_doctor` | read | `namespace` | — |
| `extension list` | `temporal_extension_list` | read | `namespace` | `--input`, `--request-file` |
| `history compare` | `temporal_history_compare` | read | `left`, `right` | `--input`, `--request-file`, `--left`, `--right` |
| `history corpus capture` | `temporal_history_corpus_capture` | read | `namespace`, `runs` | `--input`, `--request-file` |
| `history export` | `temporal_history_export` | read | `execution` | `--input`, `--request-file` |
| `history export-diagnostic` | `temporal_history_export_diagnostic` | read | `execution` | `--input`, `--request-file` |
| `history follow` | `temporal_history_follow` | observation | `execution` | `--input`, `--request-file` |
| `history page` | `temporal_history_page` | read | `execution` | `--input`, `--request-file` |
| `history reverse-page` | `temporal_history_reverse_page` | read | `execution` | `--input`, `--request-file` |
| `host auth login` | `temporal_host_auth_login` | command | `preset` | `--input`, `--request-file`, `--shutdown-on-stdin-close` |
| `host auth logout` | `temporal_host_auth_logout` | command | `preset` | `--input`, `--request-file`, `--shutdown-on-stdin-close` |
| `host auth status` | `temporal_host_auth_status` | read | `preset` | `--input`, `--request-file`, `--shutdown-on-stdin-close` |
| `host codec start` | `temporal_host_codec_start` | command | `preset` | `--input`, `--request-file`, `--shutdown-on-stdin-close` |
| `host codec status` | `temporal_host_codec_status` | read | `preset` | `--input`, `--request-file`, `--shutdown-on-stdin-close` |
| `host codec stop` | `temporal_host_codec_stop` | command | `preset` | `--input`, `--request-file`, `--shutdown-on-stdin-close` |
| `host dev down` | `temporal_host_dev_down` | command | `preset` | `--input`, `--request-file`, `--shutdown-on-stdin-close` |
| `host dev status` | `temporal_host_dev_status` | read | `preset` | `--input`, `--request-file`, `--shutdown-on-stdin-close` |
| `host dev up` | `temporal_host_dev_up` | command | `preset` | `--input`, `--request-file`, `--shutdown-on-stdin-close` |
| `host history replay` | `temporal_host_history_replay` | command | `preset` | `--input`, `--request-file`, `--shutdown-on-stdin-close` |
| `host server start` | `temporal_host_server_start` | command | `preset` | `--input`, `--request-file`, `--shutdown-on-stdin-close` |
| `host server status` | `temporal_host_server_status` | read | `preset` | `--input`, `--request-file`, `--shutdown-on-stdin-close` |
| `host server stop` | `temporal_host_server_stop` | command | `preset` | `--input`, `--request-file`, `--shutdown-on-stdin-close` |
| `incident capture` | `temporal_incident_capture` | read | `execution` | `--input`, `--request-file`, `--workflow-id`, `--run-id`, `--include-replay-history`, `--include-queue-diagnosis` |
| `namespace add-search-attributes` | `temporal_namespace_add_search_attributes` | command | `namespace`, `attributes` | `--input`, `--request-file` |
| `namespace delete` | `temporal_namespace_delete` | command | `namespace` | `--input`, `--request-file` |
| `namespace describe` | `temporal_namespace_describe` | read | `namespace` | `--input`, `--request-file` |
| `namespace list` | `temporal_namespace_list` | read | See schema | `--input`, `--request-file` |
| `namespace register` | `temporal_namespace_register` | command | `namespace`, `description`, `retention` | `--input`, `--request-file` |
| `namespace remove-search-attributes` | `temporal_namespace_remove_search_attributes` | command | `namespace`, `attributes` | `--input`, `--request-file` |
| `namespace search-attributes` | `temporal_namespace_search_attributes` | read | `namespace` | `--input`, `--request-file` |
| `namespace update` | `temporal_namespace_update` | command | `namespace`, `description` | `--input`, `--request-file` |
| `nexus-endpoint create` | `temporal_nexus_endpoint_create` | command | `name`, `targetNamespace`, `taskQueue` | `--input`, `--request-file` |
| `nexus-endpoint delete` | `temporal_nexus_endpoint_delete` | command | `endpointId`, `version` | `--input`, `--request-file` |
| `nexus-endpoint describe` | `temporal_nexus_endpoint_describe` | read | `endpointId` | `--input`, `--request-file` |
| `nexus-endpoint list` | `temporal_nexus_endpoint_list` | read | See schema | `--input`, `--request-file` |
| `nexus-endpoint update` | `temporal_nexus_endpoint_update` | command | `endpointId`, `version`, `name`, `targetNamespace`, `taskQueue` | `--input`, `--request-file` |
| `payload decode` | `temporal_payload_decode` | read | `resource`, `fieldPath` | `--input`, `--request-file` |
| `payload download` | `temporal_payload_download` | read | `resource`, `fieldPath` | `--input`, `--request-file` |
| `plan apply` | `temporal_plan_apply` | command | `plan`, `confirm` | `--input`, `--request-file` |
| `plan prepare` | `temporal_plan_prepare` | read | `request` | `--input`, `--request-file` |
| `plan show` | `temporal_plan_show` | read | `plan` | `--input`, `--request-file` |
| `receipt get` | `temporal_receipt_get` | read | `namespace`, `operationId` | `--input`, `--request-file`, `--receipt-directory` |
| `receipt inspect-write` | `temporal_receipt_inspect_write` | read | `receipt` | `--input`, `--request-file`, `--receipt-directory` |
| `receipt list` | `temporal_receipt_list` | read | `namespace` | `--input`, `--request-file`, `--receipt-directory` |
| `receipt reconcile` | `temporal_receipt_reconcile` | read | `receipt` | `--input`, `--request-file` |
| `reconciliation apply` | `temporal_reconciliation_apply` | command | `plan`, `confirm` | `--input`, `--request-file` |
| `reconciliation prepare` | `temporal_reconciliation_prepare` | read | `desired` | `--input`, `--request-file` |
| `schedule count` | `temporal_schedule_count` | read | `namespace` | `--input`, `--request-file` |
| `schedule create` | `temporal_schedule_create` | command | `namespace`, `scheduleId`, `requestId`, `definition` | `--input`, `--request-file` |
| `schedule delete` | `temporal_schedule_delete` | command | `namespace`, `scheduleId` | `--input`, `--request-file` |
| `schedule describe` | `temporal_schedule_describe` | read | `namespace`, `scheduleId` | `--input`, `--request-file` |
| `schedule list` | `temporal_schedule_list` | read | `namespace` | `--input`, `--request-file` |
| `schedule matching-times` | `temporal_schedule_matching_times` | read | `namespace`, `scheduleId`, `start`, `end` | `--input`, `--request-file` |
| `schedule patch` | `temporal_schedule_patch` | command | `namespace`, `scheduleId`, `requestId`, `change` | `--input`, `--request-file` |
| `schedule update` | `temporal_schedule_update` | command | `namespace`, `scheduleId`, `requestId`, `definition`, `conflictToken` | `--input`, `--request-file` |
| `server cluster-info` | `temporal_server_cluster_info` | read | See schema | `--input`, `--request-file` |
| `server health` | `temporal_server_health` | read | See schema | `--input`, `--request-file` |
| `server index-search-attributes` | `temporal_server_index_search_attributes` | read | See schema | `--input`, `--request-file` |
| `server system-info` | `temporal_server_system_info` | read | See schema | `--input`, `--request-file` |
| `standalone-activity cancel` | `temporal_standalone_activity_cancel` | command | `namespace`, `activityId`, `runId`, `requestId`, `reason` | `--input`, `--request-file` |
| `standalone-activity count` | `temporal_standalone_activity_count` | read | `namespace` | `--input`, `--request-file` |
| `standalone-activity delete` | `temporal_standalone_activity_delete` | command | `namespace`, `activityId`, `runId` | `--input`, `--request-file` |
| `standalone-activity describe` | `temporal_standalone_activity_describe` | read | `namespace`, `activityId`, `runId` | `--input`, `--request-file` |
| `standalone-activity list` | `temporal_standalone_activity_list` | read | `namespace` | `--input`, `--request-file` |
| `standalone-activity pause` | `temporal_standalone_activity_pause` | command | `namespace`, `activityId`, `runId`, `requestId`, `reason` | `--input`, `--request-file` |
| `standalone-activity reset` | `temporal_standalone_activity_reset` | command | `namespace`, `activityId`, `runId`, `requestId` | `--input`, `--request-file` |
| `standalone-activity result` | `temporal_standalone_activity_result` | observation | `namespace`, `activityId`, `runId` | `--input`, `--request-file` |
| `standalone-activity resume` | `temporal_standalone_activity_resume` | command | `namespace`, `activityId`, `runId`, `requestId`, `reason` | `--input`, `--request-file` |
| `standalone-activity start` | `temporal_standalone_activity_start` | command | `namespace`, `requestId`, `activityId`, `activityType`, `taskQueue`, `arguments` | `--input`, `--request-file` |
| `standalone-activity terminate` | `temporal_standalone_activity_terminate` | command | `namespace`, `activityId`, `runId`, `requestId`, `reason` | `--input`, `--request-file` |
| `standalone-activity update-options` | `temporal_standalone_activity_update_options` | command | `namespace`, `activityId`, `runId`, `requestId`, `change` | `--input`, `--request-file` |
| `standalone-nexus cancel` | `temporal_standalone_nexus_cancel` | command | `namespace`, `operationId`, `runId`, `requestId`, `reason` | `--input`, `--request-file` |
| `standalone-nexus count` | `temporal_standalone_nexus_count` | read | `namespace` | `--input`, `--request-file` |
| `standalone-nexus delete` | `temporal_standalone_nexus_delete` | command | `namespace`, `operationId`, `runId` | `--input`, `--request-file` |
| `standalone-nexus describe` | `temporal_standalone_nexus_describe` | read | `namespace`, `operationId`, `runId` | `--input`, `--request-file` |
| `standalone-nexus list` | `temporal_standalone_nexus_list` | read | `namespace` | `--input`, `--request-file` |
| `standalone-nexus result` | `temporal_standalone_nexus_result` | observation | `namespace`, `operationId`, `runId` | `--input`, `--request-file` |
| `standalone-nexus start` | `temporal_standalone_nexus_start` | command | `namespace`, `requestId`, `operationId`, `endpoint`, `service`, `operation`, `input`, `scheduleToCloseTimeout` | `--input`, `--request-file` |
| `standalone-nexus terminate` | `temporal_standalone_nexus_terminate` | command | `namespace`, `operationId`, `runId`, `requestId`, `reason` | `--input`, `--request-file` |
| `task-queue build-id-compatibility` | `temporal_task_queue_build_id_compatibility` | read | `namespace`, `taskQueue` | `--input`, `--request-file` |
| `task-queue build-id-reachability` | `temporal_task_queue_build_id_reachability` | read | `namespace`, `buildIds`, `taskQueues` | `--input`, `--request-file` |
| `task-queue change-configuration` | `temporal_task_queue_change_configuration` | command | `queue` | `--input`, `--request-file` |
| `task-queue diagnose` | `temporal_task_queue_diagnose` | read | `queue` | `--input`, `--request-file`, `--task-queue`, `--task-type`, `--sample-interval-ms` |
| `task-queue partitions` | `temporal_task_queue_partitions` | read | `queue` | `--input`, `--request-file` |
| `task-queue section` | `temporal_task_queue_section` | read | `queue`, `section` | `--input`, `--request-file` |
| `task-queue telemetry` | `temporal_task_queue_telemetry` | read | `queue`, `from`, `to` | `--input`, `--request-file` |
| `task-queue update-build-id-compatibility` | `temporal_task_queue_update_build_id_compatibility` | command | `namespace`, `taskQueue`, `change` | `--input`, `--request-file` |
| `task-queue update-versioning-rules` | `temporal_task_queue_update_versioning_rules` | command | `namespace`, `taskQueue`, `conflictToken`, `operation` | `--input`, `--request-file` |
| `task-queue versioning-rules` | `temporal_task_queue_versioning_rules` | read | `namespace`, `taskQueue` | `--input`, `--request-file` |
| `view delete` | `temporal_view_delete` | command | `namespace`, `name` | `--input`, `--request-file`, `--views-directory` |
| `view export` | `temporal_view_export` | read | `namespace`, `project` | `--input`, `--request-file`, `--views-directory` |
| `view get` | `temporal_view_get` | read | `namespace`, `name` | `--input`, `--request-file`, `--views-directory` |
| `view import` | `temporal_view_import` | command | `namespace`, `bundle` | `--input`, `--request-file`, `--views-directory` |
| `view list` | `temporal_view_list` | read | `namespace` | `--input`, `--request-file`, `--views-directory` |
| `view run` | `temporal_view_run` | read | `namespace`, `name` | `--input`, `--request-file`, `--views-directory` |
| `view save` | `temporal_view_save` | command | `name`, `preset` | `--input`, `--request-file`, `--views-directory` |
| `worker count` | `temporal_worker_count` | read | `namespace` | `--input`, `--request-file` |
| `worker describe` | `temporal_worker_describe` | read | `namespace`, `workerInstanceKey` | `--input`, `--request-file` |
| `worker list` | `temporal_worker_list` | read | `namespace` | `--input`, `--request-file` |
| `worker update-configuration` | `temporal_worker_update_configuration` | command | `namespace`, `workerInstanceKey`, `workerGroupingKey`, `reason`, `workflowCacheSize` | `--input`, `--request-file` |
| `worker-fleet apply` | `temporal_worker_fleet_apply` | command | `plan`, `confirm` | `--input`, `--request-file` |
| `worker-fleet prepare` | `temporal_worker_fleet_prepare` | read | `desired` | `--input`, `--request-file` |
| `workflow apply-reset-plan` | `temporal_workflow_apply_reset_plan` | command | `plan`, `confirm` | `--input`, `--request-file` |
| `workflow change-priority` | `temporal_workflow_change_priority` | command | `execution`, `change` | `--input`, `--request-file` |
| `workflow change-version` | `temporal_workflow_change_version` | command | `execution`, `override` | `--input`, `--request-file` |
| `workflow count` | `temporal_workflow_count` | read | `criteria` | `--input`, `--request-file` |
| `workflow delete` | `temporal_workflow_delete` | command | `execution` | `--input`, `--request-file` |
| `workflow describe` | `temporal_workflow_describe` | read | `selector` | `--input`, `--request-file`, `--workflow-id`, `--run-id` |
| `workflow explain` | `temporal_workflow_explain` | read | `execution` | `--input`, `--request-file`, `--workflow-id`, `--run-id` |
| `workflow metadata` | `temporal_workflow_metadata` | read | `execution` | `--input`, `--request-file`, `--workflow-id`, `--run-id` |
| `workflow pause` | `temporal_workflow_pause` | command | `execution`, `requestId`, `reason` | `--input`, `--request-file` |
| `workflow poll-update` | `temporal_workflow_poll_update` | observation | `execution`, `updateId` | `--input`, `--request-file` |
| `workflow prepare-reset` | `temporal_workflow_prepare_reset` | read | `execution`, `requestId`, `reason`, `workflowTaskFinishEventId` | `--input`, `--request-file` |
| `workflow query` | `temporal_workflow_query` | read | `execution`, `name`, `arguments` | `--input`, `--request-file` |
| `workflow request-cancellation` | `temporal_workflow_request_cancellation` | command | `execution`, `requestId` | `--input`, `--request-file` |
| `workflow reset` | `temporal_workflow_reset` | command | `execution`, `requestId`, `reason`, `workflowTaskFinishEventId` | `--input`, `--request-file` |
| `workflow reset-plan` | `temporal_workflow_reset_plan` | read | `execution`, `requestId`, `reason`, `workflowTaskFinishEventId` | `--input`, `--request-file` |
| `workflow reset-points` | `temporal_workflow_reset_points` | read | `execution` | `--input`, `--request-file` |
| `workflow result` | `temporal_workflow_result` | read | `execution` | `--input`, `--request-file`, `--workflow-id`, `--run-id`, `--follow-runs` |
| `workflow resume` | `temporal_workflow_resume` | command | `execution`, `requestId`, `reason` | `--input`, `--request-file` |
| `workflow search` | `temporal_workflow_search` | read | `criteria` | `--input`, `--request-file` |
| `workflow signal` | `temporal_workflow_signal` | command | `execution`, `requestId`, `name`, `arguments` | `--input`, `--request-file` |
| `workflow signal-with-start` | `temporal_workflow_signal_with_start` | command | `namespace`, `workflowId`, `workflowType`, `taskQueue`, `requestId`, `arguments`, `signalName`, `signalArguments` | `--input`, `--request-file` |
| `workflow stack-trace` | `temporal_workflow_stack_trace` | read | `execution` | `--input`, `--request-file`, `--workflow-id`, `--run-id` |
| `workflow start` | `temporal_workflow_start` | command | `namespace`, `workflowId`, `workflowType`, `taskQueue`, `requestId`, `arguments` | `--input`, `--request-file`, `--workflow-id`, `--workflow-type`, `--task-queue`, `--request-id`, `--arguments`, `--receipt-directory` |
| `workflow terminate` | `temporal_workflow_terminate` | command | `execution`, `reason` | `--input`, `--request-file` |
| `workflow trace` | `temporal_workflow_trace` | read | `execution` | `--input`, `--request-file`, `--workflow-id`, `--run-id` |
| `workflow update` | `temporal_workflow_update` | command | `execution`, `updateId`, `name`, `arguments` | `--input`, `--request-file` |
| `workflow update-with-start` | `temporal_workflow_update_with_start` | command | `namespace`, `workflowId`, `workflowType`, `taskQueue`, `requestId`, `arguments`, `update` | `--input`, `--request-file` |
| `workflow-rule create` | `temporal_workflow_rule_create` | command | `namespace`, `ruleId`, `description`, `activityPredicate`, `action` | `--input`, `--request-file` |
| `workflow-rule delete` | `temporal_workflow_rule_delete` | command | `namespace`, `ruleId` | `--input`, `--request-file` |
| `workflow-rule describe` | `temporal_workflow_rule_describe` | read | `namespace`, `ruleId` | `--input`, `--request-file` |
| `workflow-rule list` | `temporal_workflow_rule_list` | read | `namespace` | `--input`, `--request-file` |
| `workflow-rule trigger` | `temporal_workflow_rule_trigger` | command | `execution`, `ruleId` | `--input`, `--request-file` |
| `workflow-stream offset` | `temporal_workflow_stream_offset` | read | `execution` | `--input`, `--request-file` |
| `workflow-stream poll` | `temporal_workflow_stream_poll` | observation | `execution`, `topics`, `offset`, `pollId` | `--input`, `--request-file` |

## Local and discovery commands

| CLI command | Purpose | Flags |
| --- | --- | --- |
| `auth login` | Sign in to an OIDC provider and persist the session for later invocations. | `--session-file`, `--profile`, `--profiles-file`, `--issuer`, `--client-id`, `--address`, `--tls`, `--scopes`, `--callback-port` |
| `auth logout` | Remove the local OIDC session. | `--profile`, `--profiles-file`, `--session-file` |
| `auth status` | Inspect the state of a saved OIDC session. | `--profile`, `--profiles-file`, `--session-file` |
| `codec start` | Serve Temporal Payload Codec requests on loopback. | `--port`, `--key-file`, `--module`, `--allow-origin`, `--shutdown-on-stdin-close` |
| `completion` | Print Bash, Zsh, Fish, or PowerShell command and flag completions. | — |
| `completion bash` | Print command and flag completions for bash. | — |
| `completion fish` | Print command and flag completions for fish. | — |
| `completion powershell` | Print command and flag completions for powershell. | — |
| `completion zsh` | Print command and flag completions for zsh. | — |
| `dev down` | Stop the worktree development environment. | `--worktree` |
| `dev status` | Inspect the worktree development environment. | `--worktree` |
| `dev up` | Start a worktree-scoped server, Worker, and seed scenario. | `--module`, `--worktree` |
| `help` | Show help for a command or return its machine-readable entry. | `--json` |
| `help search` | Search command paths, flags, and descriptions. | `--json` |
| `history replay` | Replay an encoded History or a frozen corpus with an SDK Workflow bundle. | `--bundle`, `--history`, `--corpus`, `--module` |
| `mcp` | Serve the installed Temporal operations through MCP over stdin and stdout. | `--profile`, `--profiles-file`, `--address`, `--tls`, `--tls-cert-path`, `--tls-key-path`, `--tls-ca-path`, `--tls-server-name`, `--namespace`, `--context`, `--cluster`, `--bearer-token-file`, `--oidc-session-file`, `--module`, `--timeout`, `--output`, `--codec-endpoint`, `--codec-bearer-token-file`, `--views-directory`, `--artifacts-directory`, `--receipt-directory` |
| `mcp check` | Start a STDIO MCP subprocess, validate tool discovery, and run Temporal doctor through it. | `--profile`, `--profiles-file`, `--address`, `--tls`, `--tls-cert-path`, `--tls-key-path`, `--tls-ca-path`, `--tls-server-name`, `--namespace`, `--context`, `--cluster`, `--bearer-token-file`, `--oidc-session-file`, `--module`, `--timeout`, `--output`, `--codec-endpoint`, `--codec-bearer-token-file`, `--receipt-directory`, `--views-directory`, `--artifacts-directory` |
| `mcp configuration` | Print STDIO client launch configuration with credential paths redacted by default. | `--profile`, `--profiles-file`, `--address`, `--tls`, `--tls-cert-path`, `--tls-key-path`, `--tls-ca-path`, `--tls-server-name`, `--namespace`, `--context`, `--cluster`, `--bearer-token-file`, `--oidc-session-file`, `--module`, `--timeout`, `--output`, `--codec-endpoint`, `--codec-bearer-token-file`, `--include-credential-paths`, `--receipt-directory`, `--views-directory`, `--artifacts-directory` |
| `mcp tools` | Describe the built-in MCP tool catalog and its input and output contract identifiers. | — |
| `schema` | Print the schemas installed by the selected operator configuration. | `--profile`, `--profiles-file`, `--address`, `--tls`, `--tls-cert-path`, `--tls-key-path`, `--tls-ca-path`, `--tls-server-name`, `--namespace`, `--context`, `--cluster`, `--bearer-token-file`, `--oidc-session-file`, `--module`, `--timeout`, `--output`, `--codec-endpoint`, `--codec-bearer-token-file`, `--views-directory`, `--artifacts-directory` |
| `schema get` | Print one built-in input and output schema by operation ID. | — |
| `schema list` | List the built-in operation schemas offline. | — |
| `server start` | Start an embedded OSS Temporal server on loopback and report its address. | `--mcp-port`, `--mcp-token-file`, `--mcp-temporal-token-file`, `--native-executable`, `--codec-key-file`, `--codec-module`, `--codec-port`, `--ui`, `--ui-port`, `--ui-codec-endpoint`, `--ui-oidc-config`, `--shutdown-on-stdin-close`, `--port`, `--namespace`, `--database`, `--persistence-config`, `--jwks-file`, `--archive-directory`, `--cluster-name`, `--initial-failover-version`, `--global-namespaces`, `--dynamic-config-file`, `--dynamic-config-value` |
| `ui start` | Serve the Temporal UI on loopback for an existing Temporal frontend. | `--address`, `--namespace`, `--port`, `--oidc-config`, `--public-origin`, `--codec-endpoint`, `--tls`, `--tls-ca-path`, `--tls-cert-path`, `--tls-key-path`, `--tls-server-name`, `--shutdown-on-stdin-close` |
