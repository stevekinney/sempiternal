# Product-update coverage

This ledger maps the pinned [product checklist](https://gist.github.com/stevekinney/c9984532cc2c4b7a469445ee7cb4ca1f/ba2f4993ca22416b2d67df2fd31a8fc660ebe767) to the packages. The checklist informs scope. The released Server, SDK, API definitions, and fixture results establish compatibility. Planned tests here identify what would establish support.

| Checklist item | OSS disposition and release-specific evidence | Owner and acceptance |
| --- | --- | --- |
| Audit Log UI | Cloud control plane. [Temporal Cloud](https://docs.temporal.io/cloud) | Out of scope. Core operation hooks are host-owned. |
| SCIM user management | Cloud identity management. [Temporal Cloud](https://docs.temporal.io/cloud) | Out of scope. |
| Namespace Tags | Cloud metadata. The pinned OSS namespace message is a separate model. [Pinned namespace API](https://github.com/temporalio/sdk-core/tree/c675c32469af707e1c979a7b808c70b4a0608b82/crates/protos/protos/api_upstream/temporal/api/namespace/v1) | Namespace contracts preserve OSS fields. |
| Saved Views | OSS query-preset seam. [Saved Views](https://temporal.io/blog/introducing-saved-views-in-temporal-web-ui) | Core preset schema and round-trip tests. |
| Task Issues | OSS Workflow Task problem metadata and Visibility. [Web UI](https://docs.temporal.io/web-ui) | The standard profile observes a running Workflow enter the Task Issues view after repeated task failures, then leave it after a compatible Worker completes a task on the same run. A separately failed Workflow stays outside the view. |
| Unified Single Email Login | Cloud login. OSS application login uses its own OIDC session. [Web UI configuration](https://docs.temporal.io/references/web-ui-configuration) | Host authentication seam and OIDC fixture. |
| Task Queue Priority & Fairness | OSS matching settings and priority fields. [Server 1.32.2 configuration](https://github.com/temporalio/temporal/blob/v1.32.2/common/dynamicconfig/constants.go) | Standard and preview dispatch an owned backlog with one execution slot and an identical stored weight override. The fixture checks weighted progress with fairness on, unweighted progress with it off, and independent rate resets and weight removal. |
| Principal attribution | Namespace-scoped OSS feature. [Server 1.32.2 authorization](https://github.com/temporalio/temporal/tree/v1.32.2/common/authorization) | The authenticated profile records the JWT principal alongside the client identity, verifies absence when disabled, and enforces expiry and namespace grants. |
| Worker Status UI | OSS heartbeat and inventory wire surface. [Pinned service inventory](api-coverage.json) | The standard fixtures distinguish duplicate display identities, graceful shutdown, abrupt death with a stale entry, and a poller with heartbeats disabled. |
| Cloud UI Strict Session Mode | Cloud authentication policy. [Temporal Cloud](https://docs.temporal.io/cloud) | Out of scope. |
| OSS UI News Feed | Product UI. [Temporal OSS UI](https://github.com/temporalio/ui) | Future application. |
| Cloud User Groups | Cloud IAM. [Temporal Cloud](https://docs.temporal.io/cloud) | Out of scope. |
| Custom Roles | Cloud IAM. [Temporal Cloud](https://docs.temporal.io/cloud) | Out of scope. |
| Projects for Temporal Cloud | Cloud organization. [Temporal Cloud](https://docs.temporal.io/cloud) | Out of scope. |
| Namespace descriptions | Native OSS `NamespaceInfo.description` is in scope. [Pinned namespace API](https://github.com/temporalio/sdk-core/tree/c675c32469af707e1c979a7b808c70b4a0608b82/crates/protos/protos/api_upstream/temporal/api/namespace/v1) | Namespace contracts and authorization tests. |
| Worker Versioning | Modern OSS deployment model. [Server 1.32 release](https://github.com/temporalio/temporal/releases/tag/v1.32.0) | The two-build fixture verifies pinned and auto-upgrade routing, ramping, drainage, a missing destination, a consumed one-time override, and replay of the prior build’s history with the upgraded bundle. |
| Serverless Workers | Compute provisioning is excluded. Compatible metadata remains within the raw wire DTO. [Pinned service inventory](api-coverage.json) | DTO preservation checks. |
| Standalone Activities | Separate OSS execution family and independently gated operator and batch actions. [Standalone Activities](https://docs.temporal.io/standalone-activity) | The standard profile covers delayed start, conflicts, retry and heartbeat, terminal states, operator changes, and an exact-target batch with separate success and failure counts. The preview profile explicitly disables operator and batch actions while allowing execution. |
| Batch operations | OSS exact and query targets, job status, and stop. [Pinned service inventory](api-coverage.json) | The fixture runs a zero-target query, stops a bounded Workflow batch after exact-target progress, and compares the acknowledgement, terminal job record, listing, and target statuses. |
| High Availability | Managed Cloud replication and failover. [Temporal Cloud](https://docs.temporal.io/cloud) | Out of scope. |
| Provisioned Capacity | Managed Cloud capacity. [Temporal Cloud](https://docs.temporal.io/cloud) | Out of scope. |
| Ruby SDK | SDK metadata and encodings. [Ruby SDK](https://github.com/temporalio/sdk-ruby) | Core preserves raw DTOs. |
| Rust SDK | SDK metadata and encodings. [Rust SDK](https://github.com/temporalio/sdk-rust) | Core preserves raw DTOs. |
| OpenAI Agents SDK, Braintrust, Google ADK | Application integrations. [TypeScript SDK 1.26](https://github.com/temporalio/sdk-typescript/releases/tag/v1.26.0) | The approval fixture uses registered message schemas and an evidence-linked projection. It verifies denied, duplicate, conflicting, and expired decisions, handler failure after acceptance, and reconnection across a Worker restart. |
| Cursor plugin, Developer Skill | Developer tooling. [Temporal skills](https://github.com/temporalio/skill-temporal-developer) | Out of scope. |
| OpenMetrics | Managed metrics endpoint excluded. OSS observations and injected telemetry remain in scope. [OSS Service metrics](https://docs.temporal.io/references/cluster-metrics) | Host operation hooks. |
| Environment Config | Use a configured official SDK client and host-owned credential settings. [Environment configuration](https://docs.temporal.io/develop/environment-configuration) | Node SDK integration and per-request scope tests. |
| Namespace Endpoints and Stable IPs | Managed infrastructure. [Temporal Cloud](https://docs.temporal.io/cloud) | Out of scope. |
| External Payload Storage | Reference-preserving OSS SDK capability with explicit lazy resolution. [SDK 1.26](https://github.com/temporalio/sdk-typescript/releases/tag/v1.26.0), [external storage](https://docs.temporal.io/external-storage) | Core codecs and unavailable-reference fixture. |
| Kubernetes Worker Controller | Deployment data is observable through Temporal. Controller administration is separate. [Controller docs](https://docs.temporal.io/production-deployment/worker-deployments/kubernetes-controller) | Core deployment observations. |
| Workflow Streams | Optional preview application protocol. [SDK guide](https://docs.temporal.io/develop/typescript/workflows/workflow-streams) | Resumable observation contract. |
| Billing API | Cloud billing. [Temporal Cloud](https://docs.temporal.io/cloud) | Out of scope. |
| Temporal Proxy | Configured endpoint and independent codec credentials. [Proxy documentation](https://docs.temporal.io/production-deployment/temporal-proxy) | Node connection and codec boundaries, scoped endpoint tests. |
| Azure Cloud availability, GCP Marketplace, Paygo Developer support | Managed regions and commercial plans. [Temporal Cloud](https://docs.temporal.io/cloud) | Out of scope. |
| Self-hosted to Cloud migration tools | Separate administration and migration tooling. [Temporal Cloud](https://docs.temporal.io/cloud) | Out of scope. |
| Nexus | OSS OperatorService endpoints and cross-namespace attached operations. Standalone operations have a separate preview gate. [Pinned service inventory](api-coverage.json) | The fixture verifies endpoint policy and version conflicts, cross-namespace links, synchronous and asynchronous completion, retries and terminal failures, offline timeouts, and cancellation ordering. Preview also checks standalone start, result, count, listing, cancellation deduplication, termination, and deletion. |

The shared contracts from the strategy are covered by operation metadata and normalized errors, exact references, history reduction and diagnostic evidence, registered messages, reset preparation, and encoded export. The integration fixtures exercise these APIs without a product UI.
