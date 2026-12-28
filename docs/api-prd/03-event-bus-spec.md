# 03 — Event Bus Specification

> Purpose: define the typed event vocabulary, the channel catalog, the envelope, ordering rules, and the durability guarantees. Modules in `src/api/layers/` can be implemented correctly only against this contract.

---

## 1. Envelope

Every event flowing through the bus carries this exact envelope. The envelope is what `bus.publish` returns and what subscribers receive as the second argument.

```ts
type Envelope = {
  eventId: string;          // ULID, monotonic, process-unique
  channel: string;          // one of the static channels in §2
  seq: number;              // per-emitter monotonic sequence, starting at 1
  emitter: string;          // module id from its manifest
  emittedAt: string;        // ISO-8601 with millisecond precision
  payload: unknown;         // channel-specific shape, see §3
  idempotencyKey?: string;  // optional, set by publisher for 'event-id+payload-hash' modules
  correlationId?: string;   // optional, links derived events to their source
  prevEventId?: string;     // optional, for ordered chains (see §5)
};
```

Implementation notes:

- `eventId` uses ULID for lexicographic sortability.
- `seq` is allocated per `emitter`; emitters are 1:1 with `module.manifest.name`.
- `emittedAt` is set by the bus at publish time, not by the publisher. This is non-negotiable — it is the bus clock.
- `payload` is JSON-serializable. No Buffers, no functions, no class instances.

---

## 2. Channel catalog (frozen)

The set of channels the system recognizes. New channels require a manifest update + `channels.js` addition. Renames are forbidden — they break replay.

### 2.1 Scanner-emitted (source channels)

| Channel | Emitter | Trigger | Payload type |
| --- | --- | --- | --- |
| `scan.heavy.started` | scanner-adapter | ScanAgent.execute called | `{ scanId, config }` |
| `scan.heavy.completed` | scanner-adapter | ScanAgent.execute returns | `{ scanId, config, snapshotId, ads, liquidity, pageMetrics }` |
| `scan.heavy.failed` | scanner-adapter | ScanAgent.execute throws after retries | `{ scanId, config, error, attempts }` |
| `scan.hft.tick` | scanner-adapter | FastScanAgent 5s loop completes | `{ side, paymentMethod, previousAds, currentAds, velocity }` |
| `scan.hft.started` | scanner-adapter | FastScanAgent.runContinuousLoop enters | `{ config }` |
| `scan.hft.stopped` | scanner-adapter | loop exits | `{ config, reason }` |
| `scan.navigate.failed` | scanner-adapter | NavigateSkill.goto returns success=false | `{ url, reason }` |
| `scan.extract.failed` | scanner-adapter | ScrapeSkill.extractPage returns success=false | `{ url, reason, rowCount }` |
| `scan.ban.detected` | scanner-adapter | 3 consecutive failures in HFT mode | `{ groupKey, attempts }` |

### 2.2 Proxy-emitted

| Channel | Emitter | Trigger | Payload type |
| --- | --- | --- | --- |
| `proxy.rotated` | proxy-adapter | `ProxySkill.getNextProxy()` index advances | `{ fromIndex, toIndex, url, reason }` |
| `proxy.exhausted` | proxy-adapter | rotation completes all 13 IPs without recovery | `{ cycle }` |

### 2.3 Derived (signal channels)

| Channel | Emitter | Trigger | Payload type |
| --- | --- | --- | --- |
| `signal.spread.standard` | spreads/standard-spread | profitable maker-maker gap detected | `{ scanId, paymentMethod, sellPrice, buyPrice, profitPct, profitUsdt }` |
| `signal.spread.direct` | spreads/direct-sell-gap | profitable direct taker-sell + maker-buy found | `{ scanId, paymentMethod, bidPrice, buyBackPrice, profitPct }` |
| `signal.spread.taker-maker` | spreads/taker-maker | Banesco-only block-cross opportunity | `{ scanId, blockBidPrice, normalBuyPrice, profitPct }` |
| `signal.velocity.detected` | volume/velocity-aggregator | drained/added threshold crossed | `{ side, paymentMethod, drained, added, top5 }` |
| `signal.merchant.target` | merchant-targeting/historical-profile | a merchant hits a targeting rule | `{ merchantName, advertiserNo, rule, score }` |

### 2.4 Bridge (outbound) channels

| Channel | Emitter | Trigger | Payload type |
| --- | --- | --- | --- |
| `whatsapp.message.queued` | whatsapp-adapter | `WhatsappSkill.enqueueMessage` called | `{ chatName, messageId, length, queueDepth }` |
| `whatsapp.message.delivered` | whatsapp-adapter | `WhatsappSkill.sendMessage` returns true | `{ chatName, messageId, deliveredAt }` |
| `whatsapp.message.failed` | whatsapp-adapter | `sendMessage` returns false or throws | `{ chatName, messageId, reason }` |
| `whatsapp.queue.overflow` | whatsapp-adapter | queue length exceeded 50 | `{ dropped: number }` |
| `whatsapp.bridge.unavailable` | whatsapp-adapter | `connect()` failed 3 times | `{ severity: 'critical', lastError }` |

### 2.5 Command channels (ingress → adapters)

| Channel | Emitter | Trigger | Payload type |
| --- | --- | --- | --- |
| `command.scan.start` | ingress/http | POST `/api/scans` | `{ paymentMethod, side, tradeType, maxPages? }` |
| `command.scan.hft.start` | ingress/http | POST `/api/scans/hft` | `{ paymentMethod, side }` |
| `command.scan.hft.stop` | ingress/http | POST `/api/scans/hft/:id/stop` | `{ hftId }` |
| `command.whatsapp.connect` | ingress/http | POST `/api/whatsapp/connect` | `{}` |
| `command.config.reload` | ingress/http | POST `/api/config/reload` | `{}` |

Commands are the only events the ingress layer publishes. Everything else ingress emits is a "command" — modules never directly call adapters.

---

## 3. Payload schemas

### 3.1 `scan.heavy.completed`

```ts
{
  scanId: string,         // ULID
  config: {
    paymentMethod: string,
    side: 'BUY' | 'SELL',
    tradeType: 'NORMAL' | 'BLOCK',
    merchantFilter: string,
    vesAmount: number | null,
    maxPages: number,
    proxyUrl: string | null
  },
  snapshotId: number | null,
  ads: Ad[],         // Ad shape from 01 §1.6
  liquidity: { total_usdt, ad_count, avg_price, min_price, max_price, valid },
  pageMetrics: Array<{ page_number, avg_liquidity, top_3_ads }>,
  scrapedAt: string  // ISO
}
```

### 3.2 `scan.hft.tick`

```ts
{
  hftId: string,
  side: 'BUY' | 'SELL',
  paymentMethod: string,
  previousAds: Ad[],      // empty array on first tick
  currentAds: Ad[],
  velocity: {
    usdt_drained, usdt_added, ads_dropped, ads_added,
    top5_outflow, top5_inflow, details
  },
  scrapedAt: string
}
```

### 3.3 `signal.*`

All signals share a base shape:

```ts
{
  signalId: string,       // ULID
  sourceScanId: string,   // links back to the scan.heavy.completed or scan.hft.tick that produced it
  detectedAt: string,
  severity: 'info' | 'warn' | 'critical',
  expiresAt: string | null,  // signals have TTL; layers drop signals older than this
  ...channel-specific fields
}
```

`expiresAt` is set to `detectedAt + 60_000` for HFT signals and `detectedAt + 5 * 60_000` for heavy-scan signals. Subscribers ignore events past their `expiresAt`.

### 3.4 `command.scan.start`

```ts
{
  paymentMethod: 'Banesco' | 'Mercantil' | 'Provincial' | 'Bancamiga' | 'BNCBancoNacional' | 'BancoDeVenezuela',
  side: 'BUY' | 'SELL',
  tradeType: 'NORMAL' | 'BLOCK',
  maxPages?: number  // default 999
}
```

---

## 4. Subscriptions

A subscriber is registered with `bus.subscribe(channel, handler, opts)` where:

```ts
opts: {
  idempotency?: 'event-id' | 'event-id+payload-hash',
  backpressure?: 'drop-oldest' | 'block' | 'reject'
}
```

Behavior:

- `event-id` — handler is invoked at most once per `eventId`. The bus tracks seen IDs in an LRU map (capacity 50_000).
- `event-id+payload-hash` — handler is invoked at most once per `(eventId, sha256(payload))`. Catches replays where the same envelope was published twice with different `seq`.
- `drop-oldest` (default for HFT) — handler queue caps at 1000; oldest dropped on overflow.
- `block` (default for ingress) — `bus.publish` awaits the handler when subscriber queue is full.
- `reject` — `bus.publish` returns `{ accepted: false }` without invoking the handler when subscriber queue is full.

---

## 5. Ordering and causality

- The bus is **per-emitter FIFO**. Two events from the same `emitter` reach subscribers in publish order.
- Across emitters, ordering is **not guaranteed**. Modules that need cross-emitter ordering must use `correlationId` to stitch their own view.
- For the HFT loop specifically, the scanner-adapter publishes `scan.hft.tick` in a fixed sequence per `(paymentMethod, side)`. Subscribers that need to chain ticks (e.g., velocity-aggregator building a rolling window) consume from one logical stream and ignore interleaved events from other streams by filtering on `envelope.emitter` and the embedded `hftId`.

---

## 6. Durability rules

- Every event is appended to the `event_log` table (see `04`) **before** delivery to subscribers. This means a process crash between publish and subscriber invocation is observable on next boot via the replay API.
- The append is synchronous (`better-sqlite3` prepared statement in a transaction). Throughput target: 200 events/sec sustained, 1000 events/sec burst. Above this the publisher gets backpressure on the SQLite writer.
- Subscribers run **after** the append. If a subscriber throws, the error is logged with the envelope's `eventId` but the event remains durable. No retry from the bus; modules must implement their own retry (and use idempotency keys to make it safe).

---

## 7. Replay

`bus.replay({ sinceSeq, channel?, untilTs? })` returns an async iterator over envelopes from `event_log` matching the filter. Modules use it during boot to rebuild state. Example flow:

```
1. volume/velocity-aggregator boots
2. bus.replay({ channel: 'scan.hft.tick', sinceSeq: lastSeenSeq })
3. For each envelope, call the same handler logic that live events would
4. Resume live subscriptions
```

Replay is **read-only** with respect to module state — modules that emit during replay must set `idempotencyKey` so they do not double-emit.

---

## 8. Failure modes and recovery

| Failure | Bus behavior | Module responsibility |
| --- | --- | --- |
| Subscriber throws | Logged with `eventId`, envelope stays durable | Implement retry or DLQ in module |
| Publisher throws before append | Nothing published, no envelope created | Wrap publish in try/catch |
| Process crash mid-publish | `event_log` row absent, no subscriber saw it | Subscriber stays consistent; bus replays from last good `seq` |
| Storage locked (VACUUM) | `bus.publish` blocks for up to 30s | Storage adapter ring-buffers writes; the bus uses a separate worker |
| Subscriber queue overflow (drop-oldest) | Oldest envelope dropped silently | Subscriber detects gap in `seq` and triggers a partial replay |

---

## 9. Examples

### 9.1 Publisher (inside `scanner-adapter.js`)

```js
const envelope = await bus.publish('scan.heavy.completed', {
  scanId,
  config: this.config,
  snapshotId,
  ads,
  liquidity,
  pageMetrics,
  scrapedAt: new Date().toISOString()
}, { idempotencyKey: `${scanId}:heavy:completed` });
```

### 9.2 Subscriber (inside `spreads/standard-spread.js`)

```js
async function init({ bus, log, config }) {
  const teardown = bus.subscribe('scan.heavy.completed', async (payload, envelope) => {
    const { ads, config: scanConfig } = payload;
    const sellAds = ads.filter(a => /* ... */);
    const buyAds = ads.filter(a => /* ... */);
    const profit = FeeSkill.standardProfit(/* ... */);
    if (profit.net_profit_pct >= config.minProfitPct) {
      await bus.publish('signal.spread.standard', {
        signalId: ids.ulid(),
        sourceScanId: envelope.scanId ?? payload.scanId,
        detectedAt: envelope.emittedAt,
        severity: 'info',
        expiresAt: time.plus(envelope.emittedAt, 5 * 60_000),
        paymentMethod: scanConfig.paymentMethod,
        sellPrice: profit.sell_price,
        buyPrice: profit.buy_price,
        profitPct: profit.net_profit_pct,
        profitUsdt: profit.net_profit_usdt
      });
    }
  }, { idempotency: 'event-id', backpressure: 'drop-oldest' });

  return teardown;
}
```

### 9.3 Replay (inside `merchant-targeting/historical-profile.js`)

```js
async function init({ bus, log, config }) {
  const lastSeenSeq = await storage.queryLastSeenSeq('merchant-targeting.historical-profile');
  for await (const envelope of bus.replay({ sinceSeq: lastSeenSeq, channel: 'scan.heavy.completed' })) {
    await applyToProfile(envelope.payload, envelope);
  }
  return bus.subscribe('scan.heavy.completed', applyToProfile, { idempotency: 'event-id+payload-hash' });
}
```

---

## 10. Versioning

The bus is at v1 of its contract. Any future version requires:

- New envelope fields marked optional.
- New channels added without removing old ones.
- Subscribers continue to ignore unknown channels.

Backwards-incompatible changes (renaming a channel, changing a payload field's meaning, removing a field) require a major version bump and a migration script in `04-sqlite-restructuring.md`.