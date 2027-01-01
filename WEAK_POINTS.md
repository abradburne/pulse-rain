# Pulse (`pulse-rain`) — Rain & Blood Weak-Points Log

Built on **Rain 0.0.8 + Blood 0.0.28 (`crypto.awslc` + `tls.awslc`)** as a deliberate stress test of Rain's untested surfaces: outbound HTTPS probing, concurrent batch workers, public unauthenticated status pages, live WebSocket dashboards, HMAC-signed webhook delivery, and multi-tenant ownership.

---

> **Status**: All 10 items below were addressed in **Rain v0.0.9** and adopted in this repository.


## High-Priority Framework Gaps Found

### 1. External workers (`perform_external_job`) lack `http.Client`, `tls.Tls`, `crypto.Crypto`, `std.sys.Dns`, and `std.sys.Random`
- **Where**: `jobs.blood` / `gen/rain_jobs.blood`
- **What happened**: The generated comment above `perform_external_job` explicitly says *"file conversion, outbound HTTP, webhooks"*, and `--tls` already provides `http.Client.Live`, `tls.awslc.Live`, and `crypto.awslc.Live` in `main.blood`. However, `jobs_command` never threads those services into `perform_external_job`.
- **Workaround used**: Built a separate `pulse-worker` binary via `rain.binaries` (`pulse_worker.blood`) that opens SQLite and provides `http.DnsLookup` + `http.ClientFetch(policy)` + `crypto.awslc` + `tls.awslc` directly.
- **Recommended Rain fix**: Thread `crypto.Crypto`, `tls.Tls`, `std.sys.Dns`, `std.sys.Random`, and `http.Client` into `perform_external_job` (or provide a configurable `ClientFetch` policy for outbound worker queues) so webhooks and HTTP probes don't require a second binary.

### 2. No string path parameters (only `{id}` positive integers)
- **Where**: `client.blood` (`web.json` route compiler)
- **What happened**: Adding `GET /status/{slug}` to `web.json` failed with an opaque `Invalid web.json` error because Rain only allows `{id}` (positive `i64`) path parameters.
- **Workaround used**: Used query parameter `/status?slug=prod` and `/api/public/status?slug=prod` instead of clean vanity URLs `/status/prod`.
- **Recommended Rain fix**: Support validated string path params (e.g., `{slug}` with ASCII `[a-z0-9-]` pattern) on both `x-rain-pages` and `x-rain-route` paths.

### 3. `x-rain-auth: "custom"` rejects any request with an `Origin` header
- **Where**: `gen/rain_web.blood` (`web_reply`, `route >= 3000000 && route < 4000000`)
- **What happened**: Custom-auth routes unconditionally reject any request containing an `Origin` header (`403 OriginDenied`). That works for non-browser device APIs (like Subsonic), but blocks public read-only JSON APIs (`/api/public/status`) from being fetched by third-party status badges/widgets or cross-origin browsers.
- **Recommended Rain fix**: Support `"x-rain-auth": "public"` (or `"x-rain-cors": true`) for read-only public GET endpoints without breaking CSRF protection on authenticated routes.

### 4. `rain dev` does not run external worker queues or `rain.binaries` workers
- **Where**: `web.blood` (`dev_jobs`)
- **What happened**: In `rain dev`, Rain's web loop ticks in-transaction `rain_jobs` schedules, but never runs `external_queues()` or companion worker binaries (`pulse-worker`), so developers must manually launch a second terminal to see probes fire.
- **Recommended Rain fix**: Optional `rain dev --with-workers` (or spawning configured external queue workers as managed child processes during `rain dev`).

### 5. Sequential job execution in `jobs worker`
- **Where**: `gen/rain_jobs.blood`
- **What happened**: `jobs worker` claims and runs one job at a time sequentially; a single 10s slow HTTP probe would stall all other probes.
- **Workaround used**: Used Blood 0.0.28's `http.Client.execute_all(reqs, 16)` in `pulse_probe.blood` to probe 16 endpoints concurrently on Blood's HTTP reactor in a single tick.
- **Recommended Rain fix**: Support `jobs worker QUEUE --concurrency N` or batch-claim hooks for I/O-bound queues.

---

## Medium / DX Friction Found

### 6. Opaque `Invalid web.json` error without path or reason
- **Where**: `client.blood` (`rain views` / `rain client`)
- **What happened**: When `/status/{slug}` was rejected, Rain printed only `Invalid web.json. Check paths, methods and unique operationIds` without naming the offending path or rule.
- **Recommended Rain fix**: Return the specific path, method, and validation reason in the error JSON.

### 7. Undocumented `"x-rain-pages"` top-level array vs per-operation `"x-rain-page"`
- **Where**: `client.blood`, `templates.blood` (`HELP_TEXT`, `SKILL_TEXT`), `rain web` output
- **What happened**: Putting `"x-rain-page": true` on an operation in `web.json` was silently ignored (producing 404 or 401); public HTML pages actually require the top-level `"x-rain-pages": ["/status"]` array, which is not surfaced in `rain web` discovery JSON.
- **Recommended Rain fix**: Document `x-rain-pages` in `rain web` output and `SKILL_TEXT`, and warn/reject unknown `x-rain-*` keys in `web.json`.

### 8. `rain verify --detail` hides `blood check` errors on stock Blood 0.0.28
- **Where**: `verify.blood`
- **What happened**: When `blood check` failed, `rain verify --detail` printed only `Blood type checking failed. Run blood check for details.` instead of surfacing the bounded compiler stderr inline.
- **Recommended Rain fix**: When `check_faults` JSON capability isn't present, capture and include bounded `blood check` stderr under `detail` when `--detail` is passed.

### 9. Schema generator limitations (`ON DELETE RESTRICT`, no nullable columns, naive pluralization)
- **Where**: `schema.blood` / `generate.blood`
- **What happened**:
  - `Delivery` pluralized to `deliverys` instead of `deliveries`.
  - All foreign keys default to `ON DELETE RESTRICT` (no `--cascade` option), requiring manual multi-table cascade deletes in `pulse_domain.blood`.
  - All columns are `NOT NULL` (no nullable `resolved_at:integer?`), requiring sentinel `0` values.
  - `StatusPage` hit `reserved_model_name` (helpful error, though surprising).

### 10. Test helpers only provide `test_get` and `test_post_json`
- **Where**: `gen/rain_web.blood`
- **What happened**: Testing `PUT` and `DELETE` authenticated endpoints required writing a custom `pulse_write` CSRF+cookie helper in `tests/pulse_tests.blood`.
- **Recommended Rain fix**: Add `test_put_json` and `test_delete` alongside `test_get` and `test_post_json`.
