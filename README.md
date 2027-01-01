# Pulse (`pulse-rain`)

A multi-tenant uptime monitor, alerting engine, and public status page platform built with **[Rain 0.0.9](https://github.com/abradburne/rain)** and **Blood 0.0.28** (`crypto.awslc` + `tls.awslc`).

## Features

- **Concurrent HTTP/HTTPS & TCP probing**: Probes up to 16 endpoints concurrently on Blood's HTTP reactor (`http.Client.execute_all`) with AWS-LC TLS 1.3 (`tls.awslc`), configurable status/keyword assertions, timeouts, and SSRF protection.
- **Heartbeat & incident state machine**: Retry thresholds (`up` → `degraded` → `down`), automatic incident creation and recovery, scheduled maintenance window suppression, and 24-hour uptime/latency sparkbars.
- **HMAC-SHA-256 signed webhooks & notifiers**: Generic webhooks (`X-Pulse-Signature: sha256=...` via `crypto.awslc`), Slack, and Discord delivery with per-delivery status/error tracking.
- **Public status pages & cross-origin JSON API**:
  - Unauthenticated HTML status pages at `/status/{slug}` (via top-level `x-rain-pages` and `path_param`) with HTML escaping and private-board isolation.
  - Cross-origin public JSON endpoints at `/api/public/status/{slug}` and `/api/public/status?slug=...` (`"x-rain-auth": "public"`, `"x-rain-cors": true`, `Access-Control-Allow-Origin: *`), audited by `rain audit`.
- **Live dashboard & multi-tenant isolation**: Real-time `/live/me` WebSocket updates, session + CSRF protection, strict per-owner access checks, and `rain dev --with-workers` (`rain.binaries` with `"dev": true`).
- **Verified end-to-end**: 75/75 `rain test` checks and 72/72 `rain audit` checks passing under `rain verify`.

## Local Development

```bash
rain migrate
rain verify --fix --detail
rain dev --with-workers
```

## Production Build

```bash
rain build
# Produces ./rain-app (web server) and ./pulse-worker (probe & webhook worker)
```

See [WEAK_POINTS.md](WEAK_POINTS.md) for the framework stress-test log that shaped Rain `v0.0.9`.
