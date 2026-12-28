# 06 — Orchestrator / API Surface & Migration Plan

> Purpose: define the HTTP + WebSocket surface, the auth model, the deployment story, the legacy-mode coexistence rules, and the final 0-modification checklist that the implementation must pass before shipping.

---

## 1. Process model

```
┌─────────────────────────────────────────────────────────────────────┐
│  LEGACY PROCESS (unchanged)                                         │
│  src/index.js → MainOrchestrator → godMode / normalP2P / blockTrade │
│  Runs today. Continues to run. Same process, same PM2 setup.       │
│  Reads/writes base SQLite tables directly. Does not touch event_log.│
└─────────────────────────────────────────────────────────────────────┘
                          △
                          │  (optional co-existence, see §3)
                          │
┌─────────────────────────────────────────────────────────────────────┐
│  API PROCESS (new)                                                  │
│  src/api/boot.js                                                    │
│  Boots adapters, bus, layers, projections, ingress.                 │
│  Same SQLite file (additive tables only).                           │
│  Same Chrome process via CDP (does NOT start its own).              │
│  Exposes REST + WS on config.apiPort (default 3000).                │
└─────────────────────────────────────────────────────────────────────┘
```

Both processes may run simultaneously against the same SQLite file. The base schema is WAL; readers do not block writers and vice versa. New tables are only written by the API process.

The PRD's preferred default: **run the API process alone for v1**, keep the legacy orchestrator as the failover runner. The legacy orchestrator is not stopped; it remains the "production" path until the API process is validated. Section 4 details the rollout.

---

## 2. HTTP surface

All routes return JSON. All routes (except `/healthz`) require a bearer token in `Authorization: Bearer <apiToken>`. The token is generated at boot if `config/apiToken` is unset and logged once (operator must capture it).

### 2.1 `GET /healthz`

Public. Returns:

```json
{ "status": "ok", "uptimeSec": 1234, "busDepth": 0, "modules": 7, "db": "ok" }
```

Used by the operator's monitoring. No PII, no token.

### 2.2 `POST /api/scans`

Trigger a heavy scan.

Request:

```json
{
  "paymentMethod": "Banesco",
  "side": "BUY",
  "tradeType": "NORMAL",
  "maxPages": 999
}
```

Response `202 Accepted`:

```json
{ "scanId": "01HXY...ULID", "queuedAt": "2026-09-03T10:00:00.000Z" }
```

The HTTP handler publishes `command.scan.start` on the bus. The scanner-adapter picks it up and emits `scan.heavy.started` then `scan.heavy.completed`. The caller subscribes to those via WebSocket (next section) to track completion.

### 2.3 `POST /api/scans/hft`

Start an HFT loop for one `(paymentMethod, side)` pair.

Request:

```json
{ "paymentMethod": "Banesco", "side": "BUY" }
```

Response `202`:

```json
{ "hftId": "01HXY...ULID" }
```

### 2.4 `POST /api/scans/hft/:hftId/stop`

Stop the loop. Idempotent.

### 2.5 `POST /api/whatsapp/connect`

Triggers `WhatsappSkill.connect()` with retry. Returns `200` when the bridge is up, `503` if it failed.

### 2.6 `GET /api/signals/recent`

Returns the most recent signals (joined across the three projection tables).

Query params:

- `from` (ISO, default `now - 1h`)
- `to` (ISO, default `now`)
- `paymentMethod` (optional)
- `type` (`standard` | `direct` | `taker-maker` | `velocity` | `merchant`, default all)
- `limit` (default 200, max 5000)

This is the entry point for the user's "show me signals from today" use case.

### 2.7 `GET /api/snapshots/asof?ts=<ISO>&paymentMethod=<name>&side=<BUY|SELL>`

**The point-in-time query.** Returns the reconstructed `snapshots` + `ads` view as it was at `ts`.

Response:

```json
{
  "asOf": "2026-08-30T14:00:00.000Z",
  "queries": [
    { "snapshotId": 1234, "snapshotTs": "...", "paymentMethod": "Banesco",
      "side": "BUY", "tradeType": "NORMAL", "ads": [ /* Ad[] */ ],
      "liquidity": { "total_usdt": 1234.56, "...": "..." } }
  ],
  "source": "sqlite-direct"  // or 'replay' if from event_log
}
```

Backed by `StorageSkill.querySnapshotAsOf` (see `04` §4).

### 2.8 `GET /api/reports/spreads?from=<ISO>&to=<ISO>&paymentMethod=<name>`

Excel or JSON. Default `Accept: application/json`. If `Accept: application/vnd.openxmlformats-officedocument.spreadsheetml.sheet` returns a streamed `.xlsx` built by `src/api/projections/report-builder.js`. Backed by `projection_spreads`.

### 2.9 `GET /api/merchants/:advertiserNo`

Returns the merchant profile from `projection_merchant_profiles` plus the latest N ads from `ads` joined to `snapshots`.

### 2.10 `POST /api/config/reload`

Triggers a hot reload of `config/settings.json`. Returns `{ reloaded: true, keys: [...] }`.

### 2.11 `GET /api/events/replay?sinceSeq=<n>&channel=<name>&limit=<n>`

Streams `event_log` rows since `sinceSeq`. Useful for client-side state rebuild. **Returns rows that may include payloads from all modules**, so this endpoint requires admin scope.

The auth middleware reads a second header `X-Admin-Token` which must match `config.adminToken`. If `adminToken` is unset, this endpoint returns `403` and is considered disabled.

### 2.12 Error shape

All errors return:

```json
{
  "error": {
    "code": "INVALID_PAYMENT_METHOD",
    "message": "Payment method 'BanescoX' is not in the registry.",
    "details": { "validMethods": ["Banesco", "Mercantil", "..."] }
  }
}
```

Error codes are stable strings (the `INVALID_*`, `NOT_FOUND`, `BRIDGE_UNAVAILABLE`, etc.). Clients should branch on `code`, never on `message`.

---

## 3. WebSocket surface

`ws://host:port/ws/events`. One connection per client.

### 3.1 Subscribe

```json
{ "op": "subscribe", "channels": ["scan.heavy.completed", "signal.spread.standard"] }
```

The server replies:

```json
{ "op": "subscribed", "channels": ["scan.heavy.completed", "signal.spread.standard"], "subId": "..." }
```

### 3.2 Streamed events

For every published event on a subscribed channel, the server pushes:

```json
{ "op": "event", "subId": "...", "envelope": { /* Envelope shape from 03 §1 */ } }
```

### 3.3 Backpressure

If the client's TCP send buffer stalls for >5s, the server drops the oldest unsent envelopes for that client and emits `{ "op": "dropped", "count": N }`. Clients must reconcile via `GET /api/events/replay` when they see a dropped notice.

---

## 4. Migration / rollout

The 0-modification guarantee means the base system runs untouched throughout. Rollout is:

### Phase 0 — preparation

1. Operator runs the new API process once with `eventLogEnabled: false`. This boots the bus in dry-run mode (publishes are logged but not written to `event_log`) and validates that the new tables can be created.
2. Operator inspects `data/p2p_market.db` with `sqlite3 .schema event_log` to confirm the additive tables are there. The legacy tables are byte-identical.

### Phase 1 — observation

1. Operator starts the API process with `eventLogEnabled: true`, `scannerDefaultEnabled: false`, `whatsappEnabled: false`.
2. The API process sits idle. Legacy orchestrator still does all scanning and all WhatsApp delivery.
3. Operator confirms no errors in logs.

### Phase 2 — scanner parallel run

1. Operator sets `scannerDefaultEnabled: true` on the API process and restarts.
2. The API process runs **read-only** scan. It writes to `event_log` but the legacy orchestrator's `snapshots`/`ads`/`liquidity` writes are still the source of truth.
3. Operator queries `GET /api/snapshots/asof` and confirms the same numbers the legacy orchestrator logs.
4. If they match within 1% for 24 hours, proceed.

### Phase 3 — bridge switch

1. Operator sets `whatsappEnabled: true` on the API process.
2. The dispatcher starts emitting messages to WhatsApp for any `signal.*` produced by the API process.
3. Operator manually verifies a few messages land in the expected chats.
4. If they do, the legacy orchestrator's bridge layer becomes redundant. The PRD's design keeps it running for rollback but no new code depends on it.

### Phase 4 — full cutover (future, not v1)

At this point the legacy orchestrator can be retired. v1 ships through phase 3 only.

---

## 5. Auth model

- `apiToken` — required for all `/api/*` routes.
- `adminToken` — required for `/api/events/replay` and `/api/config/reload`.
- Tokens compared with `crypto.timingSafeEqual`.
- Tokens stored in `config/settings.json` keys `api_token`, `admin_token`. If absent, the API process generates random 32-byte hex tokens and logs them once. The operator must persist them in `settings.json` and restart.
- WebSocket auth: client passes `?token=<apiToken>` query param on connect. The server validates before accepting subscriptions. No subscriptions until auth succeeds.
- Localhost bypass: optional, gated by `config.allowLocalhostBypass === true`. When true, requests from `127.0.0.1` or `::1` skip the bearer check. Off by default.

---

## 6. Rate limits

Per-route token bucket:

| Route | Bucket |
| --- | --- |
| `POST /api/scans` | 10/min |
| `POST /api/scans/hft` | 30/min |
| `POST /api/scans/hft/:id/stop` | 60/min |
| `GET /api/signals/recent` | 600/min |
| `GET /api/snapshots/asof` | 600/min |
| `GET /api/merchants/:id` | 600/min |
| WebSocket subscribe | 100 channels/connection |

Buckets are in-memory; on restart they reset. Operators who want persistent limits run a reverse proxy.

---

## 7. Observability

- All HTTP requests logged with method, path, status, duration_ms, request_id, client_ip.
- All WebSocket subscriptions logged with channels + client_ip.
- Every bus publish logged at debug level with `eventId`. At info level, only `signal.*` and `command.*` channels are summarized (one line).
- The existing `LoggerSkill` is the only logger. No new transports.
- New metric counters exposed at `GET /api/metrics` (JSON, plain text in v1, Prometheus format in v2):

```
api_http_requests_total{route, status}
api_ws_subscriptions_active
api_bus_events_published_total{channel}
api_bus_subscribers_total{channel}
api_event_log_rows
api_projection_spreads_rows
api_projection_volume_rows
api_projection_merchant_profiles_rows
```

---

## 8. Process supervision

- The API process is supervised by PM2 the same way `ecosystem.config.js` supervises the legacy orchestrator today.
- 90-minute process restart applies (the PRD inherits the existing project rule).
- On crash, PM2 restarts the API process. `boot.js` re-reads `config/settings.json`, calls `StorageSkill.init`, runs the additive migrations, reads cursors, and replays.

---

## 9. Failure modes

| Scenario | Behavior |
| --- | --- |
| API process crashes mid-cycle | PM2 restart → rehydrate from cursors. Bus replays since last good cursor. Modules that need ordering (e.g., `volume/velocity-aggregator`) re-emit one reconstructed `signal.velocity.detected` per missed tick if their rolling window dictates. |
| Legacy orchestrator writes to base tables while API process runs | Allowed. Both processes share WAL-mode SQLite. New tables are written only by the API process. |
| SQLite `isLocked` during API write | Adapter ring-buffers up to 5000 writes, flushes when lock clears. Logs `storage.lock.deferred` events. |
| WhatsApp Chrome not running | `whatsapp.bridge.unavailable` published with severity `critical`. Dispatcher holds messages in queue (does not drop). When Chrome is back, manual `POST /api/whatsapp/connect` flushes the queue. |
| Bus subscriber throws | Logged with `eventId`. Module responsible. No retry from the bus. |
| Subscriber queue overflows | Oldest dropped per `drop-oldest` policy. Subscriber logs the drop with count. |
| Operator runs two API processes against the same DB | Both write to `event_log`. `seq` allocator uses `(emitter, seq)` primary key — collisions possible if two processes claim the same `emitter` id. The PRD forbids this: only one API process per DB. PM2 must be configured to allow exactly one. |

---

## 10. The 0-modification checklist

The implementation is shipable only if **every** item below is true at the time of merge.

### 10.1 File-level

- [ ] `src/skills/scrape.js` — diff is empty.
- [ ] `src/skills/proxy.js` — diff is empty.
- [ ] `src/skills/whatsapp.js` — diff is empty.
- [ ] `src/skills/browser.js` — diff is empty.
- [ ] `src/skills/navigate.js` — diff is empty.
- [ ] `src/skills/filter.js` — diff is empty.
- [ ] `src/skills/paginate.js` — diff is empty.
- [ ] `src/skills/velocity.js` — diff is empty.
- [ ] `src/skills/liquidity.js` — diff is empty.
- [ ] `src/skills/fee.js` — diff is empty.
- [ ] `src/skills/profit.js` — diff is empty.
- [ ] `src/skills/conversion.js` — diff is empty.
- [ ] `src/skills/domCleaner.js` — diff is empty.
- [ ] `src/skills/logger.js` — diff is empty.
- [ ] `src/agents/scanAgent.js` — diff is empty.
- [ ] `src/agents/fastScanAgent.js` — diff is empty.
- [ ] `src/orchestrators/main.js` — diff is empty.
- [ ] `src/orchestrators/godMode.js` — diff is empty.
- [ ] `src/orchestrators/normalP2P.js` — diff is empty.
- [ ] `src/orchestrators/blockTrade.js` — diff is empty.
- [ ] `src/orchestrators/strategy.js` — diff is empty.
- [ ] `src/config/urls.js` — diff is empty.
- [ ] `index.js` — diff is empty.

### 10.2 Storage additive check

- [ ] `src/skills/storage.js` — only **additive** changes: new `CREATE TABLE IF NOT EXISTS` statements appended to the existing `db.exec` block. No column type changes, no `RENAME`, no `DROP`, no behavior changes to existing methods.

### 10.3 Configuration

- [ ] `config/settings.json` — only additive keys: `api_port`, `api_token`, `admin_token`, `event_log_enabled`, `scanner_default_enabled`, `whatsapp_enabled`, `allow_localhost_bypass`. Existing keys (`capital_ves`, `capital_usdt`, `payment_methods`, `proxy_enabled`, etc.) untouched.

### 10.4 Dependency

- [ ] `package.json` — additive dependencies only. The existing dependency list is unchanged in version. New entries allowed (`ulid`, `express`, `ws`, etc.).

### 10.5 Module isolation

- [ ] No file under `src/api/layers/<name>/` contains `require('../../skills/...')` or `require('../../../skills/...')` (lint enforced).
- [ ] Every module has a `module.manifest.js` declared in `src/api/manifest.js`.
- [ ] Every module's `init` returns a teardown handle.

### 10.6 Schema check

- [ ] Running `sqlite3 data/p2p_market.db ".schema"` shows the new tables (`event_log`, `projection_snapshots`, `module_cursor`, `projection_spreads`, `projection_volume`, `projection_merchant_profiles`) and the existing tables unchanged.
- [ ] Running `pragma integrity_check` on the DB returns `ok`.

### 10.7 Smoke test

- [ ] `GET /healthz` returns 200 within 5 seconds of boot.
- [ ] `POST /api/scans` with a valid payload returns 202 and the corresponding `scan.heavy.completed` shows up in the WebSocket stream within 60 seconds.
- [ ] `GET /api/snapshots/asof?ts=<recent>` returns at least one row from the legacy orchestrator's most recent cycle.
- [ ] `POST /api/whatsapp/connect` returns 200 (when Chrome is up) and `whatsapp.bridge.unavailable` does not appear in logs.

---

## 11. Operational notes for Opus 5

- The PRD's goal is **zero risk** to the running system. Every new file under `src/api/` is opt-in. The legacy orchestrator continues to be the production-grade path until the API process is validated.
- When implementing modules, **mirror the existing pure functions** (`FeeSkill.standardProfit`, `VelocitySkill.calculateDelta`, etc.) rather than rewriting them. Compose them through `shared/skill-registry.js`.
- When in doubt, prefer additive changes. If you find yourself wanting to edit a base file, **stop** and write an adapter instead. The seam is the entire point of the architecture.
- The `event_log` is the contract. Treat its schema as immutable once shipped; new event types come from new channels.
- Treat the `module.manifest.js` declarations as load-bearing. `boot.js` will refuse to start if a manifest is invalid.
- The point-in-time snapshot query is the headline feature the user asked for. Implement and test it carefully; the rest of the system depends on it being correct.

---

## 12. Open questions for the operator

The PRD assumes these answers; if any differ, the affected file is noted:

1. **Should the WhatsApp bridge handle media (images, files) in v1?** PRD says no. If yes, add a new `whatsapp.media.send` command and a corresponding module.
2. **Should the API process manage the Chrome CDP lifecycle or always rely on the operator's manually-started Chrome?** PRD assumes the operator runs Chrome on port 9222 and the API process connects via CDP (mirrors the existing `whatsapp.js` behavior).
3. **Should the legacy orchestrator be retired in v1?** PRD keeps it running. Retirement is phase 4.
4. **Token storage: plaintext in `settings.json` or env vars?** PRD says `settings.json` for parity with existing keys. If the operator wants env vars, add a tiny shim in `config-adapter.js` and document it; no other file changes.
5. **Multi-tenant scoping?** PRD is single-tenant. If multi-tenant, add `tenant_id` columns to new tables and a tenant header to ingress. Existing tables stay as-is (legacy orchestrator is single-tenant).