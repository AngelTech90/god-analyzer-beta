# 02 — Layered Architecture (Modular Monolith + Event Spine)

> Purpose: lay out the new directory tree, the dependency direction, and the rule that keeps the base system untouched. Everything below is **additive** — it lives under `src/api/`.

---

## 1. Topology

One Node.js process. One SQLite file. Multiple layers, one event bus. No microservices.

```
┌─────────────────────────────────────────────────────────────────────────┐
│  src/api/                                                               │
│                                                                         │
│   ┌──────────────┐    ┌──────────────┐    ┌───────────────────────────┐  │
│   │ ingress/     │    │ adapters/    │    │ bus/                      │  │
│   │ (HTTP + WS)  │    │ (wraps base) │    │  - event-bus.js           │  │
│   └─────┬────────┘    └──────┬───────┘    │  - channels.js            │  │
│         │                    │            │  - event-log.js (SQLite)  │  │
│         │                    ▼            └──────────┬────────────────┘  │
│         │              ┌────────────────┐           │                   │
│         │              │ scanner-adapter│ ──emits──▶│                   │
│         │              │ proxy-adapter  │           │                   │
│         │              │ whatsapp-      │ ◀─consumes┤                   │
│         │              │   adapter      │           │                   │
│         │              └────────────────┘           │                   │
│         │                                          ▼                   │
│         │            ┌───────────────────────────────────────────────┐  │
│         ├─queries────▶│  layers/                                      │ │
│         │            │   spreads/      (consume → emit)              │ │
│         │            │   volume/       (consume → emit)              │ │
│         │            │   merchant-     (consume → emit)              │ │
│         │            │     targeting/                                 │ │
│         │            │   whatsapp-     (consume only; bridges out)   │ │
│         │            │     bridge/                                   │ │
│         │            └───────────────────────────────────────────────┘  │
│         │                          │                                   │
│         │                          ▼                                   │
│         │            ┌───────────────────────────────────────────────┐  │
│         └─response───▶│  projections/   (event-log → SQL views)      │ │
│                      └───────────────────────────────────────────────┘  │
│                                                                         │
│   src/skills/  ← FROZEN, only referenced through adapters/              │
│   src/agents/  ← FROZEN, only referenced through adapters/              │
│   src/orchestrators/  ← FROZEN, may be invoked from src/api/boot.js    │
│                       only for the legacy cycle; new cycles run inside │
│                       adapters/.                                        │
└─────────────────────────────────────────────────────────────────────────┘
```

---

## 2. Directory layout

```
src/api/
├── boot.js                        # process entrypoint for the API process
├── config.js                      # adapter layer on top of config/settings.json
├── manifest.js                    # declares every module the API process boots
│
├── ingress/
│   ├── http-server.js             # express or plain http; REST endpoints
│   ├── ws-server.js               # WebSocket fanout for live events
│   ├── auth.js                    # bearer-token check against config.api_token
│   └── rate-limit.js              # simple token-bucket per route
│
├── bus/
│   ├── event-bus.js               # in-process bus; subscribe/unsubscribe/publish
│   ├── channels.js                # the static channel catalog (frozen names)
│   ├── event-log.js               # durable append to SQLite event_log table
│   ├── sequence.js                # monotonic seq allocator per emitter
│   └── replay.js                  # rebuild projection from event_log
│
├── adapters/
│   ├── scanner-adapter.js         # wraps ScanAgent + FastScanAgent
│   ├── proxy-adapter.js           # wraps ProxySkill, owns rotation state
│   ├── whatsapp-adapter.js        # wraps WhatsappSkill, owns reconnect logic
│   ├── storage-adapter.js         # wraps StorageSkill, adds event_log writes
│   └── config-adapter.js          # reads settings.json, exposes typed config
│
├── layers/
│   ├── spreads/
│   │   ├── module.manifest.js
│   │   ├── standard-spread.js
│   │   ├── direct-sell-gap.js
│   │   └── taker-maker.js
│   ├── volume/
│   │   ├── module.manifest.js
│   │   ├── page-liquidity.js
│   │   └── velocity-aggregator.js
│   ├── merchant-targeting/
│   │   ├── module.manifest.js
│   │   ├── dust-rule.js
│   │   └── historical-profile.js
│   └── whatsapp-bridge/
│       ├── module.manifest.js
│       ├── chat-registry.js
│       ├── formatter.js
│       └── dispatcher.js
│
├── projections/
│   ├── spreads-current.js         # SELECT ... FROM projection_spreads ...
│   ├── volume-history.js
│   ├── merchant-roster.js
│   ├── snapshot-asof.js           # THE point-in-time reconstruction
│   └── report-builder.js          # builds Excel/CSV report from snapshots
│
└── shared/
    ├── ids.js                     # ulid/uuid generation
    ├── time.js                    # ISO timestamps, monotonic helpers
    └── errors.js                  # typed errors thrown by adapters/modules
```

Outside `src/api/`, the only files allowed to change are:

- `package.json` — add dependencies (`ulid`, `express`, `ws`, etc.).
- `config/settings.json` — additive keys (`api_port`, `api_token`, `event_log_enabled`).
- `src/skills/storage.js` — additive only, see `04`.

Everything else is frozen.

---

## 3. Layer rules

### 3.1 Dependency direction

Adapters → Bus → Layers → Projections → Ingress

- **Adapters** consume base skills and emit events. Adapters do not call layers directly.
- **Layers** consume events and emit events. Layers never call adapters, never call ingress, never call projections directly. They can read the event log via `event-log.js` for replay (during boot) but never write it.
- **Projections** are pure: read from `event_log` + base `snapshots`/`ads` tables + return result objects. No subscriptions, no side-effects.
- **Ingress** is the only layer that talks to the outside world (HTTP/WS). It calls projections for queries and may publish commands onto the bus (which adapters consume).

The dependency arrow never points "back" toward base skills except through adapters.

### 3.2 Module contract

Every module under `src/api/layers/*/` exports a `module.manifest.js` with this exact shape:

```js
module.exports = {
  name: 'spreads.standard',          // unique dotted id
  version: '1.0.0',
  inputs: ['scan.buy.normal.banesco.extracted'],   // channels it subscribes to
  outputs: ['signal.spread.standard'],            // channels it publishes to
  sideEffects: ['storage:insert_profit_signal'],   // or [] for pure modules
  idempotency: 'event-id',      // 'event-id' | 'event-id+payload-hash' | 'none'
  backpressure: 'drop-oldest',  // 'drop-oldest' | 'block' | 'reject'
  restartPolicy: 'rehydrate',   // what happens on process restart
  // Reference to the implementation file (relative to this manifest)
  impl: './standard-spread.js'
};
```

`boot.js` reads all manifests, validates uniqueness, builds the bus, then loads each `impl` and calls a single `module.init({ bus, log })` exported from `impl`.

### 3.3 What a module receives

```js
// signature every impl.exports.init must follow
async function init({ bus, log, config }) {
  // bus: EventBus instance
  // log: LoggerSkill (the existing one)
  // config: typed config from config-adapter.js
}
```

The module subscribes in `init` and unsubscribes on `process.on('SIGINT')` via a teardown handle returned from `init`. Failure to return a teardown handle is a load error.

### 3.4 What a module publishes

A module publishes through `bus.publish(channel, payload, { idempotencyKey })`. The bus stamps it with `eventId`, `seq`, `emittedAt` and routes to subscribers. See `03-event-bus-spec.md`.

### 3.5 What a module may persist

Only through `storage-adapter.js`. The adapter exposes additive methods like `insertProfitSignal`, `insertEventLogEntry`. Direct `better-sqlite3` access from a module is a violation.

---

## 4. Adapters in detail

### 4.1 `scanner-adapter.js`

- Owns the lifecycle of `ScanAgent` and `FastScanAgent` instances.
- One `FastScanAgent` per `(payment_method, side)` in HFT mode (mirroring `godMode.hftSequence`).
- One `ScanAgent` per `(payment_method, side, trade_type)` in heavy mode (mirroring `godMode.targets`).
- Reuses `BrowserSkill`, `NavigateSkill`, `FilterSkill`, `PaginateSkill`, `ScrapeSkill`, `VelocitySkill`, `LiquiditySkill` without modification.
- Emits events to:
    - `scan.heavy.completed` — once per ScanAgent completion. Payload includes `snapshotId`, `ads`, `liquidity`, `config`.
    - `scan.hft.tick` — every page-1 extract from FastScanAgent. Payload includes `previousAds`, `currentAds`, `velocity`, `config`.
    - `scan.navigate.failed`, `scan.extract.failed` — failure events with `reason`.
- Subscribes to:
    - `command.scan.start` — begin a heavy scan with the given `(payment_method, side, trade_type)` triple.
    - `command.scan.hft.start` — begin a continuous HFT loop with the given config.
    - `command.scan.hft.stop` — graceful stop of an HFT loop.

### 4.2 `proxy-adapter.js`

- Wraps `ProxySkill`; the only module that calls `ProxySkill.getNextProxy()`.
- Tracks per-session proxy assignment: which `(scannerId, cycleId)` got which proxy URL.
- Emits `proxy.rotated` events with `{ fromIndex, toIndex, url, reason }` whenever the index advances.
- The scanner-adapter consults the proxy-adapter to obtain a proxy URL before constructing each `BrowserSkill.launchHeadless(proxyUrl)` call.
- The 3-failure anti-ban rule from `godMode.js` is enforced here: the scanner-adapter emits `scan.ban.detected` after 3 consecutive failures, and the proxy-adapter responds by advancing the rotation.

### 4.3 `whatsapp-adapter.js`

- Wraps `WhatsappSkill`; the only module that calls into the bridge.
- Maintains a typed `chat-registry` (re-exported from `src/api/layers/whatsapp-bridge/chat-registry.js`).
- On `connect()` failure emits `whatsapp.bridge.unavailable` with `severity: 'critical'`.
- On every successful queue write emits `whatsapp.message.queued`.
- On every successful delivery emits `whatsapp.message.delivered`.
- Subscribes to:
    - `signal.velocity.detected` — to format ACTIVIDAD messages (mirrors `godMode.phase2`).
    - `signal.spread.standard`, `signal.spread.direct`, `signal.spread.taker-maker` — to format maker/taker opportunities.
- **Does not** subscribe to scan events directly. The dispatcher module inside `layers/whatsapp-bridge/` does, then publishes the formatted output back through the bus for the adapter to actually send. This separation is the seam.

### 4.4 `storage-adapter.js`

- Wraps `StorageSkill`.
- Re-exports the existing methods (so legacy code can still use them) and adds:
    - `insertEventLogEntry({ eventId, channel, seq, emittedAt, emitter, payloadJson })`
    - `queryEvents({ sinceSeq?, channel?, emitter?, fromTs?, toTs?, limit? })`
    - `querySnapshotAsOf({ ts, paymentMethod?, side?, tradeType? })` — see `04-sqlite-restructuring.md` §4.
- Honors `StorageSkill.isLocked` indirectly: when locked, the adapter queues writes into an in-memory ring (capacity 5000) and flushes when `isLocked` flips false.

### 4.5 `config-adapter.js`

- Reads `config/settings.json` once at boot.
- Validates the shape (throws on missing required keys).
- Adds derived keys:
    - `eventLogEnabled` (default `true`).
    - `apiPort` (default `3000`).
    - `apiToken` (random 32-byte hex if absent in settings.json; logged once at boot).
- Exposes `config.on('reload', fn)` for hot-reload of `settings.json` (SIGHUP).

---

## 5. Event spine

The spine is `src/api/bus/event-bus.js`. It is in-process only — there is no Redis/Kafka/NATS. The PRD commits to in-process because:

- The base system already runs in one Node process.
- The throughput ceiling (one HFT cycle every 7 seconds, ~12 channels, ~50 events per cycle) fits comfortably in memory.
- Adding a network bus would change the failure modes of every base skill and the PRD forbids that.

The bus supports:

- `bus.subscribe(channel, handler, { idempotency })` — `handler(payload, envelope)` is async; errors are caught and logged.
- `bus.publish(channel, payload, { idempotencyKey })` — returns the envelope.
- `bus.replay({ sinceSeq, channel? })` — rebuild state by replaying `event_log`.

Channels, envelopes, and ordering guarantees are specified in `03-event-bus-spec.md`.

---

## 6. Process boot order (deterministic)

`src/api/boot.js`:

1. `process.on('uncaughtException')` and `unhandledRejection` log via `LoggerSkill`.
2. `ConfigAdapter.init()`.
3. `StorageSkill.init(config.dbPath)`.
4. `StorageAdapter.init()` — verifies `event_log` table exists, runs additive migrations from `04`.
5. `EventBus.init({ storage: StorageAdapter })` — load channel catalog.
6. For every manifest in `manifest.js`: validate, then call `init({ bus, log, config })`.
7. `Ingress.init({ bus })` — start HTTP + WS servers.
8. `ScannerAdapter.startDefaultLoops({ bus })` — only if `config.scanner_default_enabled === true`. Default off, to keep the API process light until a command arrives.
9. `WhatsappAdapter.connect()` — only if `config.whatsapp_enabled === true`. Default off in the API process; the legacy orchestrator path remains the bridge-runner.

Each step's failure aborts boot with a typed error from `shared/errors.js`.

---

## 7. Why modular monolith, not microservices

- One process keeps the base skills' lifecycle assumptions intact (single Chrome instance, single SQLite file, single WhatsApp CDP connection).
- The PRD's 0-modification rule is much easier to enforce on one process.
- Deployments stay one artifact.
- Layer boundaries are enforced by directory layout, not by network calls. The cost of a mistake (a layer calling another layer's private module) is a code-review fail, not a distributed-system outage.
- If a future need demands splitting (e.g., a separate process for the WhatsApp bridge to free the scanner from queue contention), the seam is already in the bus: replace the in-process bus with an IPC bus behind the same `bus.publish`/`bus.subscribe` API. No rewrite of modules.

---

## 8. Isolation rule

The PRD's hard rule:

> A module under `src/api/layers/<name>/` must NOT `require()` anything under `src/skills/`, `src/agents/`, or `src/orchestrators/`.

Anything in a layer that needs a base skill goes through the appropriate adapter. This is what makes the base system swappable in the future without touching the modules. It is the single most important architectural constraint.