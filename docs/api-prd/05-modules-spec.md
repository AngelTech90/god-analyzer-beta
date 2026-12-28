# 05 — Modules Spec

> Purpose: define every module under `src/api/layers/`. Each section names the module, its inputs, outputs, side-effects, idempotency, and the base skills it composes. Modules never `require()` base skills directly — they read what adapters emit.

---

## 1. `layers/spreads/`

### 1.1 `module.manifest.js`

```js
module.exports = {
  name: 'spreads',
  modules: [
      { name: 'spreads.standard', impl: './standard-spread.js', version: '1.0.0',
        inputs: ['scan.heavy.completed'], outputs: ['signal.spread.standard'],
        sideEffects: ['storage:insert_profit_signal', 'projection:projection_spreads'],
        idempotency: 'event-id', backpressure: 'drop-oldest', restartPolicy: 'rehydrate' },
      { name: 'spreads.direct', impl: './direct-sell-gap.js', version: '1.0.0',
        inputs: ['scan.heavy.completed'], outputs: ['signal.spread.direct'],
        sideEffects: ['storage:insert_profit_signal', 'projection:projection_spreads'],
        idempotency: 'event-id', backpressure: 'drop-oldest', restartPolicy: 'rehydrate' },
      { name: 'spreads.taker-maker', impl: './taker-maker.js', version: '1.0.0',
        inputs: ['scan.heavy.completed', 'scan.hft.tick'], outputs: ['signal.spread.taker-maker'],
        sideEffects: ['storage:insert_profit_signal', 'projection:projection_spreads'],
        idempotency: 'event-id+payload-hash', backpressure: 'drop-oldest', restartPolicy: 'rehydrate' }
    ]
};
```

### 1.2 `standard-spread.js`

Mirrors `StrategyOrchestrator.evaluateStandardCycle` in `src/orchestrators/strategy.js` lines 31–61.

- Inputs: `scan.heavy.completed` events where `config.tradeType === 'NORMAL'`.
- Composes: `ProfitSkill.roundCapital`, `ConversionSkill.convertUsdtToVes`, `ConversionSkill.snapToGrid50k`, `ConversionSkill.calculateStandardLimit`, `FeeSkill.standardProfit`. **All pure, exposed via `bus` as the `skill-registry` module**, never imported directly from `src/skills/`.
- Outputs: `signal.spread.standard` with `profitPct >= config.minProfitPct` (default 0.25).
- Side-effects: writes one row to `profit_signals` (via `StorageSkill.insertProfitSignal` through the storage adapter) and one row to `projection_spreads` with `spread_type = 'standard'`.
- Threshold source: `config.capitalUsdt` (mapped from `capital_usdt`), `config.splitFactor`, `config.minProfitPct`.

Implementation outline:

```js
async function handleScan(payload, envelope, { bus, storage, log, config }) {
  const { ads, snapshotId } = payload;
  if (!ads || ads.length === 0) return;

  const buyAds = ads.filter(a => /* BUY page = we buy USDT */);
  const sellAds = ads.filter(a => /* SELL page = we sell USDT */);

  const { rounded_capital } = roundCapital(config.capitalUsdt * 43);
  const buyPrice = Math.min(...buyAds.map(a => a.price_ves).filter(p => p > 0));
  const sellAdsSorted = [...sellAds].sort((a, b) => b.price_ves - a.price_ves);
  const referenceAd = getReferenceAd(sellAdsSorted, config.capitalUsdt);
  const sellPrice = referenceAd ? referenceAd.price_ves : 0;

  if (buyPrice > 0 && sellPrice > 0) {
    const profit = standardProfit(buyPrice, sellPrice, config.capitalUsdt);
    if (profit.net_profit_pct >= config.minProfitPct) {
      const signalId = ids.ulid();
      await storage.insertProfitSignal({
        snapshot_ts: envelope.emittedAt,
        payment_method: payload.config.paymentMethod,
        capital_ves: rounded_capital,
        buy_price: profit.buy_price,
        sell_price: profit.sell_price,
        spread_ves: profit.sell_price - profit.buy_price,
        profit_ves: profit.net_profit_usdt * profit.buy_price,
        profit_pct: profit.net_profit_pct,
        is_opportunity: 1
      });
      await storage.insertProjectionSpread({
        signal_id: signalId,
        source_scan_id: payload.scanId,
        detected_at: envelope.emittedAt,
        payment_method: payload.config.paymentMethod,
        side: payload.config.side,
        spread_type: 'standard',
        sell_price: profit.sell_price,
        buy_price: profit.buy_price,
        profit_pct: profit.net_profit_pct,
        profit_usdt: profit.net_profit_usdt,
        expires_at: time.plus(envelope.emittedAt, 5 * 60_000),
        payload_json: JSON.stringify({ /* full breakdown */ })
      });
      await bus.publish('signal.spread.standard', {
        signalId,
        sourceScanId: payload.scanId,
        detectedAt: envelope.emittedAt,
        severity: 'info',
        expiresAt: time.plus(envelope.emittedAt, 5 * 60_000),
        paymentMethod: payload.config.paymentMethod,
        sellPrice: profit.sell_price,
        buyPrice: profit.buy_price,
        profitPct: profit.net_profit_pct,
        profitUsdt: profit.net_profit_usdt
      });
    }
  }
}
```

### 1.3 `direct-sell-gap.js`

Mirrors `StrategyOrchestrator.evaluateDirectSellGap` in `strategy.js` lines 63–99.

- Inputs: `scan.heavy.completed`.
- Output: `signal.spread.direct` for `profitPct >= 0.30`.
- Composes: `FeeSkill.volatileProfit`, `ConversionSkill.calculateStandardLimit`.

### 1.4 `taker-maker.js`

Mirrors the Banesco-only "Taker-Maker" branch in `godMode.js` lines 411–438.

- Inputs: `scan.heavy.completed` (normal Banesco) and `scan.hft.tick` (block Banesco, for the cached `BLOCK_Banesco_SELL` snapshot).
- Output: `signal.spread.taker-maker`.
- State: keeps a 60-second cache of the most recent BLOCK Banesco sell ads to avoid running the block scan on every normal scan completion.
- Composes: `FeeSkill.volatileProfit`, `FeeSkill.getReferenceAd`.

---

## 2. `layers/volume/`

### 2.1 `module.manifest.js`

```js
module.exports = {
  name: 'volume',
  modules: [
      { name: 'volume.page-liquidity', impl: './page-liquidity.js', version: '1.0.0',
        inputs: ['scan.heavy.completed'], outputs: [],
        sideEffects: ['projection:projection_volume'],
        idempotency: 'event-id', backpressure: 'drop-oldest', restartPolicy: 'rehydrate' },
      { name: 'volume.velocity-aggregator', impl: './velocity-aggregator.js', version: '1.0.0',
        inputs: ['scan.hft.tick'], outputs: ['signal.velocity.detected'],
        sideEffects: ['storage:insert_velocity_metrics', 'projection:projection_volume'],
        idempotency: 'event-id', backpressure: 'drop-oldest', restartPolicy: 'rehydrate' }
    ]
};
```

### 2.2 `page-liquidity.js`

Per-page average liquidity and top-3 by liquidity. Purely a projection writer. Mirrors `PaginateSkill.scrapeAll` lines 35–55 in spirit, but operates on the post-scrape payload from the bus instead of calling the paginator directly.

- Inputs: `scan.heavy.completed`. Reads `payload.pageMetrics` directly.
- Side-effects: appends one row per page to `projection_volume` with `spread_type = 'page-liquidity'` (or a separate column if the schema is extended; PRD defaults to `spread_type` carrying `null` for non-spread volume rows and a separate `volume_type` column is **not** added in v1 to keep the migration additive).
- Outputs: none. Reads from `projection_volume` directly via storage adapter.

### 2.3 `velocity-aggregator.js`

Mirrors the velocity logic from `FastScanAgent` lines 47–71 and `godMode.js` lines 269–298.

- Inputs: `scan.hft.tick`.
- State: rolling window of the last N ticks per `(paymentMethod, side)` (default N=12, ~60 seconds).
- Outputs: `signal.velocity.detected` when `usdt_drained >= config.velocityDrainThreshold` (default 500 USDT) OR when `usdt_added >= config.velocityAddThreshold` (default 500 USDT).
- Side-effects: writes `velocity_metrics` (via `StorageSkill.insertVelocityMetrics`) and `projection_volume` with `volume_type = 'velocity'` (encoded as `spread_type = 'velocity'` in v1; rename deferred).

---

## 3. `layers/merchant-targeting/`

### 3.1 `module.manifest.js`

```js
module.exports = {
  name: 'merchant-targeting',
  modules: [
      { name: 'merchant-targeting.dust-rule', impl: './dust-rule.js', version: '1.0.0',
        inputs: ['scan.heavy.completed'], outputs: ['signal.merchant.target'],
        sideEffects: [],
        idempotency: 'event-id', backpressure: 'drop-oldest', restartPolicy: 'rehydrate' },
      { name: 'merchant-targeting.historical-profile', impl: './historical-profile.js', version: '1.0.0',
        inputs: ['scan.heavy.completed'], outputs: ['signal.merchant.target'],
        sideEffects: ['projection:projection_merchant_profiles'],
        idempotency: 'event-id+payload-hash', backpressure: 'drop-oldest',
        restartPolicy: 'rehydrate' }
    ]
};
```

### 3.2 `dust-rule.js`

Mirrors `FeeSkill.getReferenceAd` but emits a signal when a position-1 ad fails the dust threshold.

- Inputs: `scan.heavy.completed`.
- Logic: for each page's top-3 ads, check `available_usdt < 0.25 * config.capitalUsdt`. If 3 of the first 3 are dust, the merchant in position 4 is the reference — emit a `signal.merchant.target` with `rule: 'dust-rule-skip'`.
- Outputs: `signal.merchant.target` with `rule: 'dust-rule-skip'` per affected page.

### 3.3 `historical-profile.js`

Long-running profile builder. Each `scan.heavy.completed` event updates the merchant profile table.

- Inputs: `scan.heavy.completed`.
- Logic: per `advertiser_no` in the ads array, recompute `total_appearances`, `avg_completion_pct`, `avg_price_ves`, `avg_available_usdt`, `price_volatility` (sample stddev over the last N=200 observations), `recent_payment_methods`.
- Outputs: `signal.merchant.target` when a profile crosses a threshold (configurable: `minOrders`, `minCompletionPct`, `minAppearances`).
- Side-effects: upsert into `projection_merchant_profiles`.

Replay behavior: on boot, replay all `scan.heavy.completed` events with `seq > cursor.lastSeq` to rebuild the profiles. This is bounded — over 7 days at 100 events/day that's ~700 events per profile module startup. Acceptable.

---

## 4. `layers/whatsapp-bridge/`

This is the only layer that talks to the outside world. It is a **sink** layer — it consumes signals and produces bridge events; it does not publish to the network directly.

### 4.1 `module.manifest.js`

```js
module.exports = {
  name: 'whatsapp-bridge',
  modules: [
      { name: 'whatsapp-bridge.dispatcher', impl: './dispatcher.js', version: '1.0.0',
        inputs: ['signal.velocity.detected', 'signal.spread.standard', 'signal.spread.direct', 'signal.spread.taker-maker'],
        outputs: ['whatsapp.message.queued'],
        sideEffects: [],
        idempotency: 'event-id+payload-hash', backpressure: 'drop-oldest',
        restartPolicy: 'skip' },
      { name: 'whatsapp-bridge.chat-registry', impl: './chat-registry.js', version: '1.0.0',
        inputs: [], outputs: [],
        sideEffects: [],
        idempotency: 'n/a', backpressure: 'n/a',
        restartPolicy: 'none' }
    ]
};
```

`restartPolicy: 'skip'` for the dispatcher means: on boot, do not replay old signals. Live signals from this point forward only. Replaying a 5-minute-old `signal.spread.standard` to WhatsApp would spam the chat.

### 4.2 `chat-registry.js`

```js
module.exports = {
  'NORMAL_BDV':         'Actividad BDV',
  'NORMAL_Banesco':     'Operativa P2P Banesco 👑',
  'NORMAL_Mercantil':   'Operativa P2P Mercantil 🟠',
  'NORMAL_Provincial':  'Operativa P2P Provincial 🔵',
  'NORMAL_Bancamiga':   'Operativa P2P Bancamiga 🟢',
  'NORMAL_BNC':         'Operativa BNC 🔴',
  'BLOCK_Banesco':      'Actividad bloques Banesco 🟨💎',
  'BLOCK_BDV':          'Actividad bloques BDV 🟨💎'
};
```

Mirrors the hard-coded object in `godMode.js` lines 25–34. The legacy file is not edited.

### 4.3 `formatter.js`

Pure module that takes a typed signal and returns a WhatsApp message string. Mirrors the message templates in `godMode.js`:

- `signal.velocity.detected` → ACTIVIDAD template (lines 292–298).
- `signal.spread.standard` → MAKER-MAKER template (lines 396–407).
- `signal.spread.taker-maker` → VENTA DIRECTA template (lines 426–434).

The format strings stay identical so the WhatsApp chat experience is unchanged.

### 4.4 `dispatcher.js`

Subscribes to the four signal channels. For each event:

1. Look up the chat name via `chat-registry.js` based on `payload.paymentMethod` and `payload.tradeType`.
2. Call `formatter.format(channel, payload)` to produce text.
3. Call `whatsapp-adapter.enqueue(text, chatName)`. The adapter translates this into the actual `WhatsappSkill.enqueueMessage` call.
4. Emit `whatsapp.message.queued` with `{ chatName, messageId: signalId, length, queueDepth }`.

The dispatcher does NOT call `WhatsappSkill` directly. It goes through the whatsapp-adapter. The adapter is the only thing that knows the bridge is connected, what its queue depth is, and whether it should reconnect.

---

## 5. Skill registry module

A new shared module `src/api/shared/skill-registry.js` re-exports the pure base skills so adapters and modules can compose them without importing from `src/skills/`:

```js
module.exports = {
  liquidity: require('../../skills/liquidity'),
  fee: require('../../skills/fee'),
  profit: require('../../skills/profit'),
  conversion: require('../../skills/conversion'),
  velocity: require('../../skills/velocity')
};
```

This is the **one** place under `src/api/` that `require()`s a base skill. The rule from `02` §8 (`layers` must not `require` base skills) is satisfied because `shared/` is not a layer.

The PRD's strict reading: **layers may import from `shared/skill-registry.js` but not from `src/skills/`**. Linters or a `dependency-cruiser` config can enforce this.

---

## 6. Inter-layer dependencies

Layers must not depend on each other. The dependency arrow is from layers to shared:

```
spreads/    ─▶ shared/skill-registry
volume/     ─▶ shared/skill-registry
merchant-/  ─▶ shared/skill-registry
whatsapp-/  ─▶ (none, format-only)
```

Cross-layer communication happens **only** through the bus. A spreads signal that needs to be archived is published to `signal.spread.standard` and consumed by:

- `whatsapp-bridge/dispatcher` (for chat output).
- The storage adapter (for `projection_spreads`).
- The HTTP ingress (for live WebSocket fanout).

---

## 7. Module lifecycle hooks

Every `impl.js` exports:

```js
exports.init = async ({ bus, log, config, storage }) => {
  // optional replay
  const cursor = await storage.getCursor(exports.manifest.name);
  for await (const envelope of bus.replay({ sinceSeq: cursor?.lastSeq ?? 0, channel: ... })) {
    await exports.handle(envelope.payload, envelope, { bus, log, config, storage });
  }
  // live subscription
  const teardown = bus.subscribe(exports.manifest.inputs[0], async (payload, envelope) => {
    await exports.handle(payload, envelope, { bus, log, config, storage });
  }, { idempotency: exports.manifest.idempotency, backpressure: exports.manifest.backpressure });
  return teardown;
};

exports.handle = async (payload, envelope, ctx) => {
  // module-specific logic
};

exports.manifest = require('./module.manifest.js').modules.find(m => m.impl.endsWith(exports.handle.name + '.js'));
```

`boot.js` orchestrates: `for each module: await module.init(ctx); await ctx.storage.setCursor(module.name, lastSeq)`.

---

## 8. Tests

The PRD does not change `package.json` test script. New tests live under `tests/api/` and follow the existing convention (single-file smoke tests using Node's built-in `assert` and `better-sqlite3` in `:memory:` mode).

- `tests/api/event-bus.test.js` — publish/subscribe, ordering, idempotency.
- `tests/api/storage-adapter.test.js` — schema migrations, point-in-time query, replay.
- `tests/api/spreads.test.js` — known input → expected signal payload.
- `tests/api/whatsapp-bridge.test.js` — formatter output golden test.

Tests must not import from `src/skills/` (they exercise modules through adapters and shared).