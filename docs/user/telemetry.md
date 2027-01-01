# Product usage data and diagnostics

PseudoCode sends no product usage events, relay traces, or crash reports to PseudoCode, T3, or any
third party, on any surface: desktop, web, the `t3` CLI, and the iOS and Android apps. It does not
read other tools' sign-in files to identify you, and it creates no device or install id for
analytics. The server and desktop app also refuse connections to T3 Code's analytics and tracing
hosts, so no settings or environment variables are needed. Diagnostics leave your machine only
when you point them at a receiver yourself, as below.

## Agent activity for mobile notifications

When **Publish agent activity** is enabled on a host, it sends project and thread titles, model
names, activity status, and environment and thread identifiers to the Cloud Connect relay for
[mobile notifications and live activities](./remote-access.md#mobile-notifications). This is separate from
product usage data.

## Export diagnostics to your own OpenTelemetry receiver

This sends traces, metrics, and logs to a receiver that you run.

Open **Settings → Maintenance → Diagnostics** (per environment), enter OTLP HTTP endpoints (for example `http://localhost:4318/v1/traces`), save, and restart the server. Use **Test** to check the connection.

`T3CODE_OTLP_*_URL` and the standard `OTEL_EXPORTER_OTLP_*` variables override saved settings. For auth and protobuf, use `T3CODE_OTLP_HEADERS` / `T3CODE_OTLP_PROTOCOL=http/protobuf` or the standard `OTEL_EXPORTER_OTLP_*` equivalents.

Saved endpoints are sent without headers. For a receiver that needs auth headers, set its endpoint with `T3CODE_OTLP_*_URL` plus `T3CODE_OTLP_HEADERS`, or with `OTEL_EXPORTER_OTLP_ENDPOINT` / `OTEL_EXPORTER_OTLP_<SIGNAL>_ENDPOINT` plus the matching `OTEL_EXPORTER_OTLP_[<SIGNAL>_]HEADERS`.

PseudoCode removes these variables from its own environment once it has read them, so agents, terminals and scripts it starts do not inherit them. To have an agent send its own telemetry, add the `OTEL_*` variables to that provider's **Environment variables** in **Settings → Providers**. Cursor does not pass provider variables to its shell commands.
