# 2. Logs are read from stdout; the OTLP log push can be switched off

Status: accepted (2026-12-04; platform decisions OB-7 and I-23).

## Context

In the cluster a node collector reads the containers' stdout and stderr. The service also pushed every record over OTLP, so each line would be stored twice. Some output was not JSON: an uncaught error was one JSON line without its stack, Node's process warnings were plain text on stderr, and a fatal heap error is printed by the runtime as several lines.

## Decision

- `OTEL_LOGS_EXPORTER=none` stops the OTLP push of the logs. Traces, metrics and profiles are not affected; unset (or `otlp`) pushes as before. Any other value is named in the `telemetry` field of the `starting` line and the logs are pushed. The SDK is given an empty list of log processors (an omitted option makes it build its own OTLP exporter) and the pino instrumentation stops sending.
- An `Error` given to the logger, an uncaught exception and an unhandled rejection give a `stack` field: the stack trace as one string (at most 8000 characters) inside the same JSON object. Node's process warnings are JSON lines with severity `warning`.

## Consequences

- What the Node runtime itself writes on a fatal heap error (`<--- Last few GCs --->`, `FATAL ERROR: ... heap out of memory`, stderr, exit 139) is still plain text; the collector has to join it. A kernel OOM kill leaves no line.
- With the push off, the logs can only be read through the container runtime (`docker logs`, `kubectl logs`) or the node collector.
