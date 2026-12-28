# 04 — SQLite Restructuring (Event-Sourced Schema + Point-in-Time Snapshots)

> Purpose: extend the existing SQLite schema to support the event-driven spine and the **point-in-time snapshot query** the user requested ("access market data from day X even though we now have N more days"). The base tables stay; everything new is additive.

---

## 1. Hard constraints

- Existing tables are **byte-identical** in column order, column types, and constraints.
- Existing `StorageSkill` methods keep their signatures and behavior.
- `cleanupOldData(daysToKeep=7)` keeps its 7-day horizon.
- All new tables live next to the existing ones in the same file. No new file paths.
- All new migrations are **forward-only**. No `DROP COLUMN`, no `RENAME TABLE`. If something goes wrong, ship a fix-forward migration, never roll back.

---

## 2. New tables

### 2.1 `event_log`

The durable bus log. One row per envelope. Append-only.

```sql
CREATE TABLE IF NOT EXISTS event_log (
  event_id          TEXT PRIMARY KEY,            -- ULID
  channel           TEXT NOT NULL,
  seq               INTEGER NOT NULL,            -- per-emitter monotonic
  emitter           TEXT NOT NULL,
  emitted_at        TEXT NOT NULL,               -- ISO with millisecond precision
  payload_json      TEXT NOT NULL,               -- JSON.stringify(envelope.payload)
  correlation_id    TEXT,                        -- nullable
  idempotency_key   TEXT,                        -- nullable
  prev_event_id     TEXT,                        -- nullable, ordered chains
  payload_hash      TEXT NOT NULL                -- sha256(payload_json) for idempotency
);
CREATE INDEX IF NOT EXISTS idx_event_log_emitted_at ON event_log(emitted_at);
CREATE INDEX IF NOT EXISTS idx_event_log_channel_emitted_at ON event_log(channel, emitted_at);
CREATE INDEX IF NOT EXISTS idx_event_log_emitter_seq ON event_log(emitter, seq);
CREATE INDEX IF NOT EXISTS idx_event_log_correlation ON event_log(correlation_id) WHERE correlation_id IS NOT NULL;
```

Notes:

- The PRIMARY KEY on `event_id` makes the append idempotent at the storage layer: if `bus.publish` retries due to a transient error, the same `event_id` upserts without duplicating.
- `payload_hash` is computed once at insert and stored, so the idempotency check does not require re-hashing.
- `prev_event_id` enables ordered-chain reconstruction (see `03` §5).
- Indexes are added but **never** dropped. If we ever need to drop an index, the rule is the same: ship a new index, never remove the old one (SQLite reuses, ignores the duplicate).

### 2.2 `projection_snapshots`

A periodic snapshot of the projection state to bound replay time. Point-in-time queries use the latest snapshot at-or-before the requested time, then replay only the events after it.

```sql
CREATE TABLE IF NOT EXISTS projection_snapshots (
  id                  INTEGER PRIMARY KEY AUTOINCREMENT,
  projection_name     TEXT NOT NULL,             -- e.g. 'spreads.standard'
  taken_at            TEXT NOT NULL,             -- ISO; the wall-clock at snapshot time
  last_event_seq      INTEGER NOT NULL,          -- last seq included in this snapshot
  last_event_id       TEXT NOT NULL,             -- last event_id included
  state_json          TEXT NOT NULL,             -- JSON.stringify(projection state)
  state_hash          TEXT NOT NULL              -- sha256(state_json) for tamper detection
);
CREATE INDEX IF NOT EXISTS idx_proj_snap_name_time ON projection_snapshots(projection_name, taken_at);
```

The projection-snapshot mechanism is opt-in per projection: only projections that need fast point-in-time queries write to it. Pure consumers (e.g., `volume/page-liquidity`) may skip it entirely.

### 2.3 `module_cursor`

Per-module progress tracking. Replaces the in-memory "last seen seq" that would otherwise be lost on restart.

```sql
CREATE TABLE IF NOT EXISTS module_cursor (
  module_name       TEXT PRIMARY KEY,
  last_seq          INTEGER NOT NULL DEFAULT 0,
  last_event_id     TEXT,
  updated_at        TEXT NOT NULL
);
```

Every module that subscribes to the bus writes its cursor after handling each batch (typically every 100 events or every 10 seconds, whichever comes first). On boot, the module reads its cursor and calls `bus.replay({ sinceSeq: cursor.lastSeq })` before subscribing live.

### 2.4 `projection_spreads`

Optional precomputed table for the spreads layer. Populated by `spreads/*` modules. Skipping it costs nothing; populating it makes `GET /api/reports/spreads?from=...&to=...` fast.

```sql
CREATE TABLE IF NOT EXISTS projection_spreads (
  id                  INTEGER PRIMARY KEY AUTOINCREMENT,
  signal_id           TEXT NOT NULL,
  source_scan_id      TEXT NOT NULL,
  detected_at        TEXT NOT NULL,
  payment_method     TEXT NOT NULL,
  side               TEXT NOT NULL,
  spread_type        TEXT NOT NULL,              -- 'standard' | 'direct' | 'taker-maker'
  sell_price         REAL,
  buy_price          REAL,
  profit_pct         REAL,
  profit_usdt        REAL,
  expires_at         TEXT,
  payload_json       TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_proj_spreads_method_time ON projection_spreads(payment_method, detected_at);
CREATE INDEX IF NOT EXISTS idx_proj_spreads_time ON projection_spreads(detected_at);
```

### 2.5 `projection_volume`

Mirrors `projection_spreads` for the volume layer. Same shape discipline, different fields.

```sql
CREATE TABLE IF NOT EXISTS projection_volume (
  id                  INTEGER PRIMARY KEY AUTOINCREMENT,
  signal_id           TEXT NOT NULL,
  source_scan_id      TEXT NOT NULL,
  detected_at        TEXT NOT NULL,
  payment_method     TEXT NOT NULL,
  side               TEXT NOT NULL,
  drained_usdt       REAL,
  added_usdt         REAL,
  ads_dropped        INTEGER,
  ads_added          INTEGER,
  top5_outflow_json  TEXT,
  top5_inflow_json   TEXT,
  expires_at         TEXT,
  payload_json       TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_proj_volume_method_time ON projection_volume(payment_method, detected_at);
CREATE INDEX IF NOT EXISTS idx_proj_volume_time ON projection_volume(detected_at);
```

### 2.6 `projection_merchant_profiles`

Per-merchant rolling statistics, populated by `merchant-targeting/*`.

```sql
CREATE TABLE IF NOT EXISTS projection_merchant_profiles (
  advertiser_no      TEXT PRIMARY KEY,
  merchant_name      TEXT NOT NULL,
  first_seen_at      TEXT NOT NULL,
  last_seen_at       TEXT NOT NULL,
  total_appearances  INTEGER NOT NULL DEFAULT 0,
  total_orders       INTEGER,
  avg_completion_pct REAL,
  avg_price_ves      REAL,
  avg_available_usdt REAL,
  price_volatility   REAL,                       -- stddev of price_ves over window
  recent_payment_methods_json TEXT,
  updated_at         TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_merchant_name ON projection_merchant_profiles(merchant_name);
CREATE INDEX IF NOT EXISTS idx_merchant_last_seen ON projection_merchant_profiles(last_seen_at);
```

---

## 3. Migration plan

The base system already creates `snapshots`, `ads`, `page_metrics`, `liquidity`, `profit_signals`, `strategy_signals`, `velocity_metrics` via `StorageSkill.init`. The new tables are added to that same `db.exec(...)` block in `src/skills/storage.js`. **This is the only allowed edit to `storage.js`.**

Add to the existing `CREATE TABLE IF NOT EXISTS` block (the new statements come last; existing ones are not touched):

```js
// New tables — additive, do not modify existing CREATE statements above
db.exec(`
  CREATE TABLE IF NOT EXISTS event_log (
    event_id          TEXT PRIMARY KEY,
    channel           TEXT NOT NULL,
    seq               INTEGER NOT NULL,
    emitter           TEXT NOT NULL,
    emitted_at        TEXT NOT NULL,
    payload_json      TEXT NOT NULL,
    correlation_id    TEXT,
    idempotency_key   TEXT,
    prev_event_id     TEXT,
    payload_hash      TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_event_log_emitted_at ON event_log(emitted_at);
  CREATE INDEX IF NOT EXISTS idx_event_log_channel_emitted_at ON event_log(channel, emitted_at);
  CREATE INDEX IF NOT EXISTS idx_event_log_emitter_seq ON event_log(emitter, seq);
  CREATE INDEX IF NOT EXISTS idx_event_log_correlation ON event_log(correlation_id) WHERE correlation_id IS NOT NULL;

  CREATE TABLE IF NOT EXISTS projection_snapshots (
    id                  INTEGER PRIMARY KEY AUTOINCREMENT,
    projection_name     TEXT NOT NULL,
    taken_at            TEXT NOT NULL,
    last_event_seq      INTEGER NOT NULL,
    last_event_id       TEXT NOT NULL,
    state_json          TEXT NOT NULL,
    state_hash          TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_proj_snap_name_time ON projection_snapshots(projection_name, taken_at);

  CREATE TABLE IF NOT EXISTS module_cursor (
    module_name       TEXT PRIMARY KEY,
    last_seq          INTEGER NOT NULL DEFAULT 0,
    last_event_id     TEXT,
    updated_at        TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS projection_spreads (
    id                  INTEGER PRIMARY KEY AUTOINCREMENT,
    signal_id           TEXT NOT NULL,
    source_scan_id      TEXT NOT NULL,
    detected_at        TEXT NOT NULL,
    payment_method     TEXT NOT NULL,
    side               TEXT NOT NULL,
    spread_type        TEXT NOT NULL,
    sell_price         REAL,
    buy_price          REAL,
    profit_pct         REAL,
    profit_usdt        REAL,
    expires_at         TEXT,
    payload_json       TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_proj_spreads_method_time ON projection_spreads(payment_method, detected_at);
  CREATE INDEX IF NOT EXISTS idx_proj_spreads_time ON projection_spreads(detected_at);

  CREATE TABLE IF NOT EXISTS projection_volume (
    id                  INTEGER PRIMARY KEY AUTOINCREMENT,
    signal_id           TEXT NOT NULL,
    source_scan_id      TEXT NOT NULL,
    detected_at        TEXT NOT NULL,
    payment_method     TEXT NOT NULL,
    side               TEXT NOT NULL,
    drained_usdt       REAL,
    added_usdt         REAL,
    ads_dropped        INTEGER,
    ads_added          INTEGER,
    top5_outflow_json  TEXT,
    top5_inflow_json   TEXT,
    expires_at         TEXT,
    payload_json       TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_proj_volume_method_time ON projection_volume(payment_method, detected_at);
  CREATE INDEX IF NOT EXISTS idx_proj_volume_time ON projection_volume(detected_at);

  CREATE TABLE IF NOT EXISTS projection_merchant_profiles (
    advertiser_no      TEXT PRIMARY KEY,
    merchant_name      TEXT NOT NULL,
    first_seen_at      TEXT NOT NULL,
    last_seen_at       TEXT NOT NULL,
    total_appearances  INTEGER NOT NULL DEFAULT 0,
    total_orders       INTEGER,
    avg_completion_pct REAL,
    avg_price_ves      REAL,
    avg_available_usdt REAL,
    price_volatility   REAL,
    recent_payment_methods_json TEXT,
    updated_at         TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_merchant_name ON projection_merchant_profiles(merchant_name);
  CREATE INDEX IF NOT EXISTS idx_merchant_last_seen ON projection_merchant_profiles(last_seen_at);
`);
```

The change set: **one edit to one file, additive only**. No existing column changes. No existing index changes. Roll-forward compatible.

---

## 4. Point-in-time query API

This is the user's headline requirement: "access market data from day X even though we now have N more days."

### 4.1 The query: `StorageSkill.querySnapshotAsOf({ ts, paymentMethod?, side?, tradeType? })`

Returns the reconstructed state of the `snapshots` + `ads` + derived metrics as they were at `ts`.

```js
querySnapshotAsOf: ({ ts, paymentMethod, side, tradeType }) => {
  // ts: ISO timestamp, e.g. "2026-08-30T14:00:00.000Z"
  // Returns: Array<{ snapshotId, snapshotTs, paymentMethod, side, tradeType, ads: Ad[], liquidity, pageMetrics }>
}
```

### 4.2 Algorithm

The naive algorithm:

1. `SELECT * FROM snapshots WHERE snapshot_ts <= ts ORDER BY snapshot_ts DESC`
2. Filter by `paymentMethod`, `side`, `tradeType` if provided.
3. For each candidate `snapshot_id`, fetch the corresponding `ads` and `page_metrics`.

This works **as-is** because every `snapshots` row already carries `snapshot_ts`. The point-in-time query is just a bounded-range SELECT. The PRD needs no schema change for it.

### 4.3 What's actually hard: derived state

For derived state (the value a spreads module computed at time `ts`), the algorithm is:

1. Find the latest `projection_snapshots` row where `projection_name = X` and `taken_at <= ts`.
2. Load its `state_json` (the projection's state at that snapshot).
3. Replay every event with `emitted_at <= ts` and `seq > snapshot.last_event_seq` through the same handler logic.
4. Return the resulting object.

This is exactly the replay flow from `03` §7. The `projection_snapshots` table is the perf optimization that keeps the replay window small.

### 4.4 The convenience endpoint

Behind a thin storage-adapter method:

```js
StorageSkill.queryDerivedSnapshotAsOf({
  projection: 'spreads.standard',  // projection name
  ts: '2026-08-30T14:00:00.000Z',
  filters: { paymentMethod: 'Banesco', side: 'SELL' }
})
```

Returns the projection state plus the metadata:

```ts
{
  state: object,
  asOf: string,
  source: { snapshotId?: number, replayedEvents: number, cursorAt: string }
}
```

If no projection_snapshot exists before `ts`, the function returns `{ state: <empty-default>, source: { replayedEvents: <count-from-zero> } }`. If the projection does not snapshot at all (pure consumers), this method throws `NotSnapshotted` and the caller falls back to live `event_log` replay.

---

## 5. Storage adapter surface

These are the additive methods added to `StorageSkill` so the rest of the system has a single seam. They are added to the same module that already exists at `src/skills/storage.js`. Existing methods are untouched.

```js
// Event log
StorageSkill.insertEventLogEntry({ eventId, channel, seq, emitter, emittedAt, payloadJson, correlationId?, idempotencyKey?, prevEventId?, payloadHash }) -> void
StorageSkill.queryEvents({ sinceSeq?, channel?, emitter?, fromTs?, toTs?, limit? }) -> Array<EventRow>
StorageSkill.queryLastSeenSeq(emitter) -> number   // max(seq) for that emitter, 0 if none

// Module cursors
StorageSkill.getCursor(moduleName) -> { moduleName, lastSeq, lastEventId, updatedAt } | null
StorageSkill.setCursor(moduleName, { lastSeq, lastEventId }) -> void

// Projection writes
StorageSkill.insertProjectionSpread({ signalId, sourceScanId, detectedAt, paymentMethod, side, spreadType, sellPrice?, buyPrice?, profitPct?, profitUsdt?, expiresAt?, payloadJson }) -> void
StorageSkill.insertProjectionVolume({ signalId, sourceScanId, detectedAt, paymentMethod, side, drainedUsdt?, addedUsdt?, adsDropped?, adsAdded?, top5OutflowJson?, top5InflowJson?, expiresAt?, payloadJson }) -> void
StorageSkill.upsertProjectionMerchantProfile({ advertiserNo, merchantName, firstSeenAt, lastSeenAt, totalAppearances, totalOrders?, avgCompletionPct?, avgPriceVes?, avgAvailableUsdt?, priceVolatility?, recentPaymentMethodsJson? }) -> void
StorageSkill.takeProjectionSnapshot({ projectionName, takenAt, lastEventSeq, lastEventId, stateJson, stateHash }) -> snapshotId

// Point-in-time queries
StorageSkill.querySnapshotAsOf({ ts, paymentMethod?, side?, tradeType? }) -> Array<{ snapshotId, snapshotTs, paymentMethod, side, tradeType, ads, liquidity, pageMetrics }>
StorageSkill.queryDerivedSnapshotAsOf({ projection, ts, filters? }) -> { state, asOf, source: { snapshotId?, replayedEvents, cursorAt } }

// Cleanup helpers (see §6 below)
StorageSkill.cleanupEventLog(daysToKeep)
StorageSkill.cleanupProjectionSnapshots(daysToKeep)
StorageSkill.cleanupProjectionSpreads(daysToKeep)
StorageSkill.cleanupProjectionVolume(daysToKeep)
StorageSkill.cleanupProjectionMerchantProfiles(daysToKeep)
```

This surface is what `src/api/adapters/storage-adapter.js` exposes to modules. Modules call these via the storage adapter; they never touch the database driver directly.

---

## 6. Retention and cleanup

The existing `cleanupOldData(daysToKeep=7)` deletes rows from the frozen tables but does **not** touch any of the new tables. The PRD authorizes an additive helper:

```js
StorageSkill.cleanupEventLog(daysToKeep = 7)
StorageSkill.cleanupProjectionSnapshots(daysToKeep = 7)
StorageSkill.cleanupProjectionSpreads(daysToKeep = 7)
StorageSkill.cleanupProjectionVolume(daysToKeep = 7)
StorageSkill.cleanupProjectionMerchantProfiles(daysToKeep = 30)  // longer; merchant profiles are slow-changing
```

These are additive on `StorageSkill`. Existing `cleanupOldData` is not modified.

The orchestrator (`src/api/boot.js`) calls the new cleanup helpers inside the same daily cadence (the existing code's "new day → cleanup" hook in `main.js` is not edited; instead the API process schedules its own daily timer at startup).

---

## 7. Write-path concerns

- `event_log` is hot. Sustained throughput is the HFT loop: ~12 channels × ~10 events per cycle × 1 cycle per 7s ≈ 17 events/sec. Far below the 200/sec target. Inserts remain inside a transaction.
- `projection_*` tables are cooler (only written when a signal fires). Single-row inserts, indexed for read.
- During `isLocked` (the existing `VACUUM` lock), `event_log` writes still happen — the lock only affects writes to the frozen tables per existing code. New tables are not affected by `isLocked`. The PRD does not need to touch the lock logic.

---

## 8. Boot-time rehydrate

`StorageAdapter.init()` runs this sequence:

1. Open the DB (already done by `StorageSkill.init`).
2. Verify each new table exists (throw with a clear message if not, prompting the user to re-run `StorageSkill.init`).
3. Initialize `module_cursor` rows for every module in `manifest.js` if missing.
4. Emit a `system.boot.rehydrate` event on the bus with the current cursor snapshot.

Every module that boots then subscribes with `bus.replay({ sinceSeq: cursor.lastSeq })` before going live. This is what makes the system survive process restarts without losing state.

---

## 9. Migration risk and rollback

Risk profile:

- The migration is purely additive — no data is rewritten.
- Failure mode: if `db.exec` fails halfway through, the new tables are partially created. `IF NOT EXISTS` makes the next run idempotent. A failed `db.exec` is logged, the API process exits, and the legacy orchestrator keeps running because it does not depend on the new tables.

Rollback: there is no rollback because there is nothing destructive to roll back. To "go back to before the migration" the operator simply stops the API process. The base system is unaffected.

Forward recovery: ship a `v2` migration as another `CREATE TABLE IF NOT EXISTS` block (or a new one called from `StorageSkill.init` based on a version marker in `module_cursor`).

---

## 10. Why not event sourcing everything?

The frozen tables are already the base projection. They hold the rows the base code already writes. Forcing everything through the event log would mean either:

- Duplicating `snapshots` writes through the bus (worse: two sources of truth).
- Removing the base writes (forbidden by the 0-modification rule).

The pragmatic model:

```
   ┌──────────────────────────────────┐
   │  base skills (frozen)            │
   │  write directly to snapshots,    │
   │  ads, page_metrics, etc.         │
   └──────────────────────────────────┘
                  │
                  │  StorageAdapter mirrors the same writes
                  │  into event_log via bus.publish
                  ▼
   ┌──────────────────────────────────┐
   │  event_log (durable bus log)     │
   └──────────────────────────────────┘
                  │
                  ▼
   ┌──────────────────────────────────┐
   │  projection_*  (derived state)   │
   └──────────────────────────────────┘
                  │
                  ▼
   ┌──────────────────────────────────┐
   │  queries (point-in-time)         │
   └──────────────────────────────────┘
```

Snapshots and event_log are co-populated by the same adapter calls. The base writes keep working even if the bus is down (fail-soft: the adapter logs and queues). The bus is an enhancement, not a replacement.