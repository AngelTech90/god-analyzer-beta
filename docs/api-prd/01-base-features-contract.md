# 01 — Base Features Contract

> Purpose: pin down the exact public surface of the three frozen base components so the rest of the PRD can build against them without guessing. Every entry below names the file, the export, the input shape, the output shape, and the failure modes the adapter layer must handle.

---

## 1. Binance P2P Scanner

### 1.1 URL surface (`src/config/urls.js`)

```text
BINANCE_P2P_BASE = "https://p2p.binance.com"
C2C_BASE         = "https://c2c.binance.com"

normalBuyUrl(method)    -> {BINANCE_P2P_BASE}/trade/{method}/USDT?fiat=VES
normalSellUrl(method)   -> {BINANCE_P2P_BASE}/trade/sell/USDT?fiat=VES&payment={method}
blockBuyUrl(method)     -> {BINANCE_P2P_BASE}/blockTrade/buy?fiat=VES&payment={method}&asset=USDT
blockSellUrl(method)    -> {BINANCE_P2P_BASE}/blockTrade/sell?fiat=VES&payment={method}&asset=USDT
advertiserUrl(advertiserNo) -> {C2C_BASE}/en/advertiserDetail?advertiserNo={advertiserNo}
```

Methods used by the existing orchestrators (treat this list as authoritative until the API PRD produces a registry that supersedes it):

```
NORMAL:  Banesco, Mercantil, Provincial, Bancamiga, BNCBancoNacional, BancoDeVenezuela
BLOCK:   Banesco, BancoDeVenezuela
SIDES:   BUY, SELL
```

### 1.2 Browser launcher (`src/skills/browser.js`)

Two public methods. Both return `{ browser, page }`.

- `BrowserSkill.launch()` — connects over CDP to `http://127.0.0.1:9222` with a 30s timeout. Sets a request route that aborts `image` and `media` requests. This is the **light** scanner mode used by `FastScanAgent`.
- `BrowserSkill.launchHeadless(proxyUrl?)` — launches a fresh headless Chromium with `--no-sandbox`, random UA from a 12-entry pool, random viewport from a 5-entry pool, anti-fingerprint init script, and the same image/media abort route. When `proxyUrl` is provided, it is passed as `proxy.server` (SOCKS5). This is the **heavy** scanner mode used by `ScanAgent` and `GodModeOrchestrator.phase1HeavyScan`.
- `BrowserSkill.close(browser, page?)` — closes the page then the browser connection. Never kills the user Chrome process.

Failure modes the adapter must handle:

- `connectOverCDP` timeout → throw → adapter must log and skip cycle.
- `launch` headless failure (Cloudflare ban, missing chromium binary) → throw → adapter must back off and rotate proxy per the anti-ban rule in `godMode.js` (3 consecutive failures → rotate).

### 1.3 Navigate (`src/skills/navigate.js`)

```
NavigateSkill.goto(page, url) -> { success: bool, reason?: string, pageHandle: page }
```

- `page.goto(url, { waitUntil: 'domcontentloaded', timeout: 30000 })`.
- Waits for `tbody tr` to be `attached` with a 15s timeout (does not throw on miss; logs a warn and continues).
- Adds a human-like delay of 1500–3000 ms.
- Returns `{ success: false, reason: 'timeout' | error.message }` only when `page.goto` itself fails.

The adapter must surface this as an event, not as a thrown error.

### 1.4 Filter (`src/skills/filter.js`)

```
FilterSkill.setAmount(page, vesAmount) -> { success: bool, reason?: string }
```

- Selector: `#C2Csearchamount_searchbox_amount`.
- Retry loop: 3 attempts with 800 ms wait between.
- Triggers search via `#C2Csearchamount_btn_search` or `Enter`.
- Verifies table re-render by counting `tbody tr` before and after.

The adapter does not call this directly except in `blockTrade.js`-style flows where the filter is meaningful. Default-view scans must not use it (per the comment in `scanAgent.js`: "Merchant filter FROZEN — pages are scraped in default view").

### 1.5 Pagination (`src/skills/paginate.js`)

```
PaginateSkill.scrapeAll(page, { maxPages=5, side='BUY' }) -> {
  ads: Ad[],
  pages_scraped: number,
  total_pages: number,
  page_metrics: Array<{ page_number, avg_liquidity, top_3_ads }>,
  reason?: string
}
```

Behavior:

- If `maxPages < 100` it overrides internally to 999 (treat as "all pages").
- Drops `pay_time_mins === 45` ads on `SELL` side.
- Per-page metrics: average liquidity, top-3 by liquidity.
- Loops until the Next button is missing or disabled.

### 1.6 Scrape (`src/skills/scrape.js`)

```
ScrapeSkill.extractPage(page) -> { ads: Ad[], success: bool, reason?: string }
```

The `Ad` schema returned is the **frozen contract** the rest of the system depends on:

```js
{
  merchant_name: string|null,
  orders: number,
  completion_pct: number,
  price_ves: number,
  available_usdt: number,
  min_limit_ves: number,
  max_limit_ves: number,
  payment_methods: string[],
  requires_verification: boolean,
  is_online: boolean,
  pay_time_mins: number,   // default 15 if regex misses
  advertiser_no: string|null,
  merchant_type: 'Plata' | 'Oro' | 'Bloque'
}
```

Failure modes:

- `success: false, reason: 'no_ads'` → table empty.
- `success: false, reason: 'parse_failed_or_empty'` → DOM changed, no recognizable rows.
- Throws → navigation lost mid-extract; adapter must mark the page dead and skip.

### 1.7 Velocity (`src/skills/velocity.js`)

```
VelocitySkill.calculateDelta(oldAds, newAds) -> {
  usdt_drained: number,
  usdt_added: number,
  ads_dropped: number,
  ads_added: number,
  top5_outflow: Array<{ name, amount }>,
  top5_inflow:  Array<{ name, amount }>,
  details: Array<{ merchant, event, usdt? | usdt_lost? | usdt_added? }>
}
```

Pure function. Safe to call from anywhere. Adapter calls it inside an event handler for `scan.page1.extracted`.

### 1.8 Liquidity (`src/skills/liquidity.js`)

```
LiquiditySkill.compute(ads) -> { total_usdt, ad_count, avg_price, min_price, max_price, valid }
LiquiditySkill.direction(buyMetrics, sellMetrics) -> { direction: 'BULLISH'|'BEARISH'|'NEUTRAL', offer_usdt, demand_usdt, imbalance_pct }
```

Pure. Adapter may call directly.

### 1.9 Fees & Profit (`src/skills/fee.js`, `src/skills/profit.js`, `src/skills/conversion.js`)

All pure. Returned shapes:

```js
FeeSkill.standardProfit(buyPrice, sellPrice, usdtCapital) ->
  { buy_price, sell_price, net_profit_usdt, net_profit_pct }

FeeSkill.volatileProfit(buyPrice, sellPrice, usdtCapital) ->
  { buy_price, sell_price, net_profit_usdt, net_profit_pct }

FeeSkill.getReferenceAd(ads, usdtCapital) -> ad|null   // dust rule, returns positionally

ConversionSkill.convertUsdtToVes(usdt, price) -> number
ConversionSkill.snapToGrid50k(ves)              -> number
ConversionSkill.calculateStandardLimit(snappedVes, price, splitFactor=20) -> number
ConversionSkill.calculateVolatileLimit(snappedVes, price)                  -> number
ConversionSkill.normalizeUsdtLimit(rawUsdt)    -> number

ProfitSkill.roundCapital(raw) -> { raw_capital, rounded_capital, grid_step }
ProfitSkill.sellFilterAmount(rounded, splitFactor=15) -> { sell_filter_amount, split_factor }
ProfitSkill.compute({ buyAds, sellAds, roundedCapital, targetPct }) ->
  { buy_price, sell_price, spread_ves, profit_ves, profit_pct, capital_used, is_opportunity }
```

The adapter exposes them as modules under `src/api/layers/spreads/` and `src/api/layers/fee-math/` (see `05-modules-spec.md`).

### 1.10 Logger (`src/skills/logger.js`)

```
LoggerSkill.info / warn / error / signal (message)
```

Three daily-rotated files: `app-*.log` (info+), `error-*.log` (error), `signals-*.log` (warn-level "SIGNAL" entries via `LoggerSkill.signal()`). Console transport is warn-level only.

The adapter reuses this logger; it does not create a parallel one.

---

## 2. Proxy Rotation Layer

### 2.1 Surface (`src/skills/proxy.js`)

```js
ProxySkill.getNextProxy()  -> null | `socks5://127.0.0.1:{port}`
ProxySkill.getCurrentProxy() -> null | `socks5://127.0.0.1:{port}`
```

Cycle of 13 IPs: position -1 is direct connection (no proxy), positions 0–11 map to ports `1080..1091`. After position 11 the next call returns null and the counter resets to -1.

Config toggle: `config/settings.json` key `"proxy_enabled": false` disables rotation; `getNextProxy()` always returns null. Loaded once at module require time, not at runtime.

### 2.2 Contract for the adapter

The adapter must:

- Call `ProxySkill.getNextProxy()` exactly **once per browser session** at session creation.
- Apply the returned URL to `BrowserSkill.launchHeadless(proxyUrl)`.
- On 3 consecutive extract failures (`NavigateSkill.goto` failure or `ScrapeSkill.extractPage` returning `success: false`), rotate the proxy and rebuild the browser. This mirrors the anti-ban loop in `godMode.js` lines 442–454.
- On graceful shutdown, never close the user Chrome process — `BrowserSkill.close` only closes the CDP connection.

### 2.3 What the adapter must NOT do

- Do not invent its own port list. The 13-IP cycle is the contract.
- Do not enable/disable rotation at runtime. The settings.json flag is module-load-only.
- Do not run two browsers with the same proxy in the same process simultaneously.

---

## 3. WhatsApp CDP Bridge

### 3.1 Surface (`src/skills/whatsapp.js`)

```js
WhatsappSkill.connect() -> Promise<bool>
WhatsappSkill.switchChat(chatName) -> Promise<bool>
WhatsappSkill.sendMessage(message, chatName=null) -> Promise<bool>
WhatsappSkill.enqueueMessage(message, chatName=null) -> void  // sync; queues internally
WhatsappSkill.disconnect() -> Promise<void>
```

State on the module:

- `browser` — Playwright `Browser` connected via `chromium.connectOverCDP('http://127.0.0.1:9222')`.
- `waPage` — the resolved `web.whatsapp.com` page.
- `messageQueue` — bounded FIFO of `{ message, chatName }`, max length 50 (oldest dropped when full).
- `isProcessingQueue` — recursive processing flag, processes one item every 1500 ms.

### 3.2 `connect()`

- Connects over CDP at port 9222.
- Finds the WhatsApp tab by URL (`web.whatsapp.com` substring), falls back to page title substring.
- Calls `DOMCleanerSkill.cleanWhatsAppDOM(page)` on success.
- 3 retries with 3s sleep between.

### 3.3 `switchChat(chatName)`

Critical quirks the adapter must respect (these caused bugs in production):

1. The DOM is **hidden** by `DOMCleanerSkill.cleanWhatsAppDOM` after `connect()`. `switchChat` calls `restoreWhatsAppDOM` first, then `cleanWhatsAppDOM` after switching.
2. Selector for search input: `input[type="text"][data-tab="3"]`.
3. The bot MUST wait 1000ms after click and MUST verify `#main` is present. Without the `#main` check, sends silently go nowhere.
4. Exact-match selector first (`span[title="..."]`), prefix-match fallback (`span[title^="..."]`).
5. Quote characters in `chatName` abort the operation (no safe selector).

### 3.4 `sendMessage(message, chatName?)`

- Restores DOM (hidden input case).
- Waits for `footer div[contenteditable="true"]` visible, 15s timeout.
- `fill(message)` then `keyboard.press('Enter')`.
- Re-cleans DOM.
- Re-queues on failure by throwing to the queue processor.

### 3.5 Chat name registry

The current mapping lives hard-coded in `godMode.js`:

```js
{
  'NORMAL_BDV':         'Actividad BDV',
  'NORMAL_Banesco':     'Operativa P2P Banesco 👑',
  'NORMAL_Mercantil':   'Operativa P2P Mercantil 🟠',
  'NORMAL_Provincial':  'Operativa P2P Provincial 🔵',
  'NORMAL_Bancamiga':   'Operativa P2P Bancamiga 🟢',
  'NORMAL_BNC':         'Operativa BNC 🔴',
  'BLOCK_Banesco':      'Actividad bloques Banesco 🟨💎',
  'BLOCK_BDV':      'Actividad bloques BDV 🟨💎'
}
```

The adapter extracts this registry into `src/api/layers/whatsapp-bridge/chat-registry.js`. The hard-coded object in `godMode.js` stays as-is (the bridge module reads from the new file but the orchestrator's callsite is not part of the API surface — see `06-orchestrator-api-surface.md` §3 for the isolation rule).

### 3.6 Failure modes the adapter must handle

- Chrome not running on 9222 → `connect()` returns false after 3 retries → adapter must emit a `whatsapp.bridge.unavailable` event with `severity: 'critical'`.
- Queue overflow (length > 50) → adapter must log and emit a `whatsapp.queue.overflow` event with the dropped count.
- DOM re-cleaned while `switchChat` is mid-flight → `switchChat` already handles this with the final `cleanWhatsAppDOM` call.

### 3.7 What the adapter must NOT do

- Do not start a second Chromium to talk to WhatsApp. CDP only.
- Do not bypass the queue. Even "send immediately" goes through `enqueueMessage`.
- Do not send media, files, or images in v1. Text only. (Future work, gated.)

---

## 4. Storage (`src/skills/storage.js`)

The PRD treats storage as **partially frozen**. The function signatures used today are:

```js
StorageSkill.init(dbPath)
StorageSkill.insertSnapshot({ snapshot_ts, payment_method, trade_type, side, merchant_filter, ves_filter_amount, total_ads, total_usdt, avg_price, min_price, max_price, pages_scraped, global_avg_liquidity_per_page }) -> snapshotId
StorageSkill.insertAds(snapshotId, ads)
StorageSkill.insertPageMetrics(snapshotId, metricsArray)
StorageSkill.insertLiquidity({ snapshot_ts, payment_method, trade_type, offer_usdt, demand_usdt, direction, imbalance_pct })
StorageSkill.insertProfitSignal({ snapshot_ts, payment_method, capital_ves, buy_price, sell_price, spread_ves, profit_ves, profit_pct, is_opportunity })
StorageSkill.insertVelocityMetrics({ timestamp, payment_method, trade_type, side, usdt_drained, ads_dropped, ads_added })
StorageSkill.insertStrategySignal({ timestamp, strategy_type, action, target_price, calculated_limit_ves, expected_profit_pct })
StorageSkill.cleanupOldData(daysToKeep=7)
StorageSkill.query(sql, params) -> rows | run-info
StorageSkill.close()
```

Frozen tables (schema and column order must not change):

```
snapshots, ads, page_metrics, liquidity, profit_signals, strategy_signals, velocity_metrics
```

`cleanupOldData` deletes child rows then parent rows, then `VACUUM`. The 7-day window is the existing rule.

`isLocked` flag blocks all writes during `VACUUM`. The adapter must respect this — when `isLocked === true`, writes must queue or skip with a warn. **Never** write while locked.

Schema changes (additive only) are detailed in `04-sqlite-restructuring.md`. The PRD authorizes:

- Adding new tables (`event_log`, `projection_snapshots`, etc.).
- Adding new indexes.
- Adding new `insert*` methods on `StorageSkill`.
- Never modifying column types, never renaming, never deleting.

---

## 5. Anti-Ban & Lifecycle Rules

These rules live in `godMode.js` and `fastScanAgent.js` and must be inherited by every adapter:

1. **Proxy rotation cadence** — every cycle in HFT mode (`godMode.phase2SequentialHFT`) rotates proxy at the top of the loop. `phase1HeavyScan` calls `getNextProxy()` once per scan job.
2. **Anti-ban trigger** — 3 consecutive failures in `phase2` triggers a forced proxy rotation and a `break` from the current cycle.
3. **90-minute restart** — `godMode.js` has a `MAX_RUNTIME_MS = 60 * 1000` (note: existing code is 60s, the 90-minute rule from `CLAUDE.md` is enforced at the PM2/process level, not in code; PRD keeps the existing in-code restart at the same cadence and adds a top-level watch in `06`).
4. **Queue memory cap** — 50 messages, drop oldest on overflow. The bridge layer never grows this beyond 50 in v1.
5. **Logger console suppression** — console transport is `warn`-level. Routine `info` chatter must not flood the operator terminal.
6. **Read-only by default** — the bridge never writes to WhatsApp state (no read-receipts toggling, no "typing…" indicators, no message deletions).
7. **Image/media abort in browser routes** — both `launch` and `launchHeadless` abort image and media requests to save RAM. The adapter must not relax this.
8. **CDP only for the bridge** — the WhatsApp bridge uses `chromium.connectOverCDP` exclusively. No second browser.

---

## 6. What the PRD inherits from base features

The new system inherits these guarantees for free because they are baked into the base code and we are not allowed to change them:

- DOM scrape correctness against the live Binance P2P page (validated on `payment_methods`, `merchant_type`, `pay_time_mins`, `advertiser_no`).
- Proxy pool sizing and cycle shape.
- WhatsApp message delivery via the user's existing Chrome profile (no extra credentials, no WhatsApp Business API).
- SQLite WAL mode + 30s busy timeout (no reader/writer blocking).
- Daily log rotation with 14/30/30-day horizons per transport.

These are not aspirational; they are observed behavior in production at the time of writing. The PRD builds on them.