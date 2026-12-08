# Run the Temporal benchmark fixtures

The [workload matrix](../benchmark-workload-matrix.md) specifies the rates, duration, deadlines, and result checks. Run with the repository-pinned Node and pnpm. The default candidate starts an isolated Temporal 1.32.2 server on loopback, with a fresh SQLite database and namespace per trial.

```sh
pnpm benchmark --smoke --workload short-workflow --output /tmp/temporal-smoke.json
pnpm benchmark --workload activity-heavy --workload worker-failure --output /tmp/temporal-benchmark.json
```

With no workload arguments, the command selects all ten. Each workload runs a smoke trial, then three measured repetitions after a passing smoke trial. Smoke reduces the offer count for steady and burst runs and keeps the real fault schedule for timer, fairness, and Worker recovery. A failed trial exits nonzero and retains its samples and cleanup results. Output paths must be new. Without an output path the fixture sends its JSON report to stdout.

Worker processes run on the generator host with one poller per task type. Workflow caching is disabled because the pinned SDK requires multiple Workflow pollers when caching is enabled. The report records the software versions, bundle and lockfile hashes, seed, placement, observed queue backlog, generator resources, and latencies from the scheduled offers. The per-trial results include failures and deadline misses. Worker slots and synthetic artifact settings are held fixed across candidates.

## Compare a candidate endpoint

Use a dedicated Temporal test cluster with permissions to create and delete generated namespaces. Keep the deployment and artifact store isolated from customer data. Configure the candidate to support the matrix's features and document its flag, resource, persistence, and placement settings in a JSON file.

```json
{
  "name": "postgresql-candidate",
  "address": "temporal.example.test:7233",
  "tls": true,
  "metadata": {
    "persistence": "PostgreSQL 17, separate History and Visibility databases",
    "placement": "generator and Temporal frontend in the same region",
    "cpuLimit": "4 vCPU",
    "memoryLimit": "8 GiB",
    "dynamicFlags": ["matching.enableFairness=true"]
  }
}
```

```sh
pnpm benchmark --candidate-config /path/to/candidate.json --workload short-workflow --output /tmp/candidate-results.json
```

Use `BENCHMARK_API_KEY` for the SDK clients when required. The STDIO MCP workload also supports a protected `BENCHMARK_MCP_TOKEN_FILE` containing the corresponding bearer token. Connection material stays outside the report. For an external candidate, cleanup requests deletion of the isolated namespace and verifies that its original name is no longer reachable. Temporal can continue reclaiming its storage asynchronously.

Run the same seed, workload, and repetitions against each candidate. Compare the reports with the recorded resource and lifecycle evidence from the candidate. Generator observations are reported independently of billing data.
