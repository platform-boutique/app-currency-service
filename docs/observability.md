# Observability

| Signal | Implementation | Destination |
|---|---|---|
| **Traces** | OpenTelemetry `NodeSDK` + `GrpcInstrumentation`, OTLP/gRPC exporter (`BatchSpanProcessor`); only when telemetry is on | Alloy `:4317` → Tempo |
| **Metrics** | Hand-rolled RPC instruments (`GrpcInstrumentation` emits traces only) + Node runtime gauges, `PeriodicExportingMetricReader` over OTLP/gRPC every 15 s (replaces the Prometheus exporter) | Alloy → Mimir |
| **Logs** | `pino` JSON to stdout (always) in the shared shape (`timestamp`, `severity`, `message`, `service`, `version`, `trace_id`, `span_id`, `error`; the ids come from the active span via a pino `mixin`) **and** `@opentelemetry/instrumentation-pino` forwarding records over OTLP/gRPC (only when telemetry is on and `OTEL_LOGS_EXPORTER` is not `none`; its own log correlation is off, so no duplicate fields). An `Error` also gives a `stack` string in the same object | stdout → Alloy → Loki; OTLP → Alloy → Loki |
| **Profiles** | `@pyroscope/nodejs`, only with `PYROSCOPE_ADDR`; tags `service_name`, `version`, `environment` | Alloy `:4040` → Pyroscope |

Metric names: `rpc_server_duration_seconds_{bucket,count,sum}` (buckets 1 ms … 10 s; the unit `s` yields the `_seconds` suffix), `rpc_server_requests_total`, `rpc_server_active_requests` (labels `rpc_system`, `rpc_service`, `rpc_method`, `rpc_grpc_status_code`), plus `nodejs_*` runtime gauges (heap, RSS, CPU, event-loop lag, active handles) and `build_info{service,version,commit}` (always 1; version and commit come from `SERVICE_VERSION` / `SERVICE_COMMIT`, `dev` / `unknown` when unset). The event-loop lag is sampled with Node's `monitorEventLoopDelay` histogram — the earlier self-rescheduling `setTimeout(0)` probe kept an idle pod at ~25 % CPU, which would have kept an HPA scaling out.

Every series carries `job="currency-service"` (from `service.name`) and `instance=<pod name>` (`service.instance.id`), which is what the Grafana dashboards select on. Logs land in Loki with `service_name="currency-service"` and trace/span ids, so a log line links to its trace.

**What the code cannot make JSON.** Everything the application writes is one JSON object per line on stdout, also uncaught errors (with `stack`) and Node process warnings. The Node runtime's own output on a fatal heap error is not under the code's control: `<--- Last few GCs --->`, a few lines of GC statistics, `FATAL ERROR: Reached heap limit Allocation failed - JavaScript heap out of memory` and a native stack, about 12 lines on stderr, exit code 139. The node collector has to join them (start pattern `^<--- Last few GCs`). A kernel OOM kill (SIGKILL, exit 137) leaves no line at all: alert on the Kubernetes restart count or the `OOMKilled` reason.

Metrics are pushed over OTLP (RED series above); this service has no Prometheus `/metrics` endpoint and none is planned (OBS-20 allows OTLP push for non-Go services). `service.version` comes from `SERVICE_VERSION` (default `dev`) and is logged once, with the commit, in the `starting` line.
