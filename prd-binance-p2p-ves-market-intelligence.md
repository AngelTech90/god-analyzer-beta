# PRD: Binance P2P VES Market Intelligence System
**Version:** 1.0.0  
**Status:** Draft  
**Target Runtime:** Node.js 20+ / Puppeteer  
**Storage:** SQLite (better-sqlite3)  
**Orchestration:** Multi-agent hierarchical system  

---

## 1. Introduction / Overview

This system is an autonomous, continuous market intelligence bot for the Binance P2P VES/USDT marketplace. It operates as a headless browser automation pipeline using Puppeteer, organized in a hierarchical multi-agent architecture with a Main Orchestrator, Sub-Orchestrators, Agents, and reusable Skills.

The system solves a real business problem: a market participant operating in Venezuela needs real-time, structured, continuous data about P2P prices, liquidity depth, merchant availability, and market direction (buy vs sell pressure) to make informed trading decisions — without access to a public Binance API that exposes this data.

The system:
- Scrapes live P2P ads across all target payment methods (Banesco, Mercantil, Provincial, Bancamiga, All Payments)
- Separates Normal Trades from Block Trades
- Separates Verified Merchants from Non-Verified
- Filters by configurable VES capital ranges (tables)
- Calculates liquidity on both BUY and SELL sides
- Infers market direction (price rising vs falling) from liquidity imbalance
- Calculates profit opportunities based on user capital and target margin
- Stores all snapshots in SQLite for time-series analysis
- Exposes processed data to a downstream decision agent

---

## 2. Goals

- Continuously extract real P2P market data from Binance's web UI using Puppeteer
- Cover all 4 target Venezuelan bank payment methods + all-payments
- Cover both Normal P2P and Block Trade markets
- Separate Verified Merchant ads from Non-Verified ads in each scan
- Inject VES amount filters into Binance UI programmatically (not via URL)
- Paginate through all available ads per configuration
- Sum total USDT liquidity per side (BUY = Offer, SELL = Demand)
- Infer market price trend from liquidity imbalance
- Calculate user profit opportunity based on capital, margin target, and price spread
- Round capital filters to nearest clean number (multiples of 50k)
- Save all raw and processed data to SQLite per snapshot
- Keep the scraper modular so each payment method, trade type, and merchant filter is an independent configurable scan job
- Run as a persistent 24/7 process with PM2

---

## 3. System Architecture

```
┌─────────────────────────────────────────────────────────────────────────┐
│                        MAIN ORCHESTRATOR                                │
│  - Reads config (payment methods, capital, profit target)               │
│  - Schedules scan cycles                                                │
│  - Dispatches jobs to Sub-Orchestrators                                 │
│  - Aggregates results                                                   │
│  - Writes master snapshot to SQLite                                     │
│  - Exposes data to Decision Agent                                       │
└────────────┬───────────────────────┬────────────────────────────────────┘
             │                       │
    ┌────────▼────────┐    ┌─────────▼───────────┐
    │  SUB-ORCH:      │    │  SUB-ORCH:           │
    │  Normal P2P     │    │  Block Trade         │
    │  Scanner        │    │  Scanner             │
    └────┬────────────┘    └──────┬───────────────┘
         │                        │
    ┌────▼──────────────┐   ┌─────▼──────────────┐
    │  AGENT POOL       │   │  AGENT POOL         │
    │  per payment      │   │  per payment        │
    │  method           │   │  method             │
    │                   │   │                     │
    │  ├─ BUY Agent     │   │  ├─ BUY Agent       │
    │  │   ├─ Verified  │   │  │   ├─ Verified    │
    │  │   └─ Normal    │   │  │   └─ Normal      │
    │  └─ SELL Agent    │   │  └─ SELL Agent      │
    │      ├─ Verified  │   │      ├─ Verified    │
    │      └─ Normal    │   │      └─ Normal      │
    └───────────────────┘   └─────────────────────┘
              │
    ┌─────────▼──────────┐
    │     SKILLS LAYER   │
    │                    │
    │  ├─ BrowserSkill   │
    │  ├─ NavigateSkill  │
    │  ├─ FilterSkill    │
    │  ├─ MerchantFilter │
    │  ├─ ScrapeSkill    │
    │  ├─ PaginateSkill  │
    │  ├─ ParseSkill     │
    │  ├─ LiquiditySkill │
    │  ├─ ProfitSkill    │
    │  └─ StorageSkill   │
    └────────────────────┘
```

---

## 4. Scan Matrix

Each cell in this matrix is one independent scan job:

| Payment Method | Trade Type   | Side | Merchant Filter | URL Pattern                                              |
|----------------|--------------|------|-----------------|----------------------------------------------------------|
| Banesco        | Normal P2P   | BUY  | Normal + Verified | `/en/trade/Banesco/USDT?fiat=VES`                      |
| Banesco        | Normal P2P   | SELL | Normal + Verified | `/trade/sell/USDT?fiat=VES&payment=Banesco`            |
| Banesco        | Block Trade  | BUY  | N/A             | `/blockTrade/buy?fiat=VES&payment=Banesco&asset=USDT`   |
| Banesco        | Block Trade  | SELL | N/A             | `/blockTrade/sell?fiat=VES&payment=Banesco&asset=USDT`  |
| Mercantil      | Normal P2P   | BUY  | Normal + Verified | `/en/trade/Mercantil/USDT?fiat=VES`                    |
| Mercantil      | Normal P2P   | SELL | Normal + Verified | `/trade/sell/USDT?fiat=VES&payment=Mercantil`          |
| Mercantil      | Block Trade  | BUY  | N/A             | `/blockTrade/buy?fiat=VES&payment=Mercantil&asset=USDT` |
| Mercantil      | Block Trade  | SELL | N/A             | `/blockTrade/sell?fiat=VES&payment=Mercantil&asset=USDT`|
| Provincial     | Normal P2P   | BUY  | Normal + Verified | `/en/trade/Provincial/USDT?fiat=VES`                   |
| Provincial     | Normal P2P   | SELL | Normal + Verified | `/trade/sell/USDT?fiat=VES&payment=Provincial`         |
| Provincial     | Block Trade  | BUY  | N/A             | `/blockTrade/buy?fiat=VES&payment=Provincial&asset=USDT`|
| Provincial     | Block Trade  | SELL | N/A             | `/blockTrade/sell?fiat=VES&payment=Provincial&asset=USDT`|
| Bancamiga      | Normal P2P   | BUY  | Normal + Verified | `/en/trade/Bancamiga/USDT?fiat=VES`                    |
| Bancamiga      | Normal P2P   | SELL | Normal + Verified | `/trade/sell/USDT?fiat=VES&payment=Bancamiga`          |
| Bancamiga      | Block Trade  | BUY  | N/A             | `/blockTrade/buy?fiat=VES&payment=Bancamiga&asset=USDT` |
| Bancamiga      | Block Trade  | SELL | N/A             | `/blockTrade/sell?fiat=VES&payment=Bancamiga&asset=USDT`|
| All Payments   | Normal P2P   | BUY  | Normal + Verified | `/en/trade/all-payments/USDT?fiat=VES`                 |
| All Payments   | Normal P2P   | SELL | Normal + Verified | `/trade/sell/USDT?fiat=VES&payment=all-payments`       |
| All Payments   | Block Trade  | BUY  | N/A             | `/blockTrade/buy?fiat=VES&payment=all-payments&asset=USDT`|
| All Payments   | Block Trade  | SELL | N/A             | `/blockTrade/sell?fiat=VES&payment=all-payments&asset=USDT`|

> Block Trade pages do NOT have merchant filter (Verified/Non-Verified toggle). Only Normal P2P does.

---

## 5. User Stories

### US-001: Main Orchestrator boots and reads config
**Description:** As the system, I need to read a config file at startup so all agents know their targets, capital, and timing.

**Acceptance Criteria:**
- [ ] Config file at `config/settings.json` is parsed on startup
- [ ] Config includes: `capital_ves`, `profit_target_pct`, `scan_interval_seconds`, `payment_methods[]`, `max_pages`, `concurrency`
- [ ] If config is missing or malformed, process exits with clear error message
- [ ] Config is validated against a schema before use
- [ ] Loaded config is logged at startup in human-readable format

---

### US-002: Browser pool initializes with anti-detection
**Description:** As the BrowserSkill, I need to launch Puppeteer instances that look like real browsers so Binance does not block scraping.

**Acceptance Criteria:**
- [ ] Each browser instance uses a real Chrome user-agent string
- [ ] `navigator.webdriver` is set to `undefined` via `page.evaluateOnNewDocument`
- [ ] Images, fonts, and stylesheets are blocked via request interception to reduce load time and RAM
- [ ] Browser launched with `--no-sandbox`, `--disable-dev-shm-usage` flags
- [ ] Each browser instance is restarted every 10 cycles to prevent memory leaks
- [ ] Browser launch errors are caught and retried up to 3 times before failing

---

### US-003: NavigateSkill loads target URL and waits for table
**Description:** As the NavigateSkill, I need to open a P2P URL and confirm the ad table is loaded before signaling ready.

**Acceptance Criteria:**
- [ ] URL is opened with `page.goto(url, { waitUntil: 'networkidle2' })`
- [ ] Agent waits for `tbody tr` selector to appear with timeout of 25 seconds
- [ ] If timeout occurs, skill returns `{ success: false, reason: 'timeout' }`
- [ ] On success, skill returns `{ success: true, pageHandle }`
- [ ] Random delay between 1.5s and 3s is added after navigation before any interaction

---

### US-004: FilterSkill injects VES capital amount into UI input
**Description:** As the FilterSkill, I need to type the calculated VES amount into the transaction amount input field so Binance filters ads by range.

**Acceptance Criteria:**
- [ ] Selector target: `#C2Csearchamount_searchbox_amount`
- [ ] Input is cleared before typing using triple-click + `page.keyboard.press('Backspace')`
- [ ] Amount is typed using `page.type()` with delay of 50ms per character (human-like)
- [ ] After typing, skill waits 2 seconds for table to re-render
- [ ] Skill verifies table re-rendered by checking `tbody tr` count changed or remained stable after the wait
- [ ] If input field is not found within 10 seconds, skill logs warning and continues without amount filter

---

### US-005: MerchantFilterSkill toggles Verified Merchant filter in UI
**Description:** As the MerchantFilterSkill, I need to open the More Filters drawer and toggle the Verified Merchant switch when required by the scan job.

**Acceptance Criteria:**
- [ ] Skill clicks the filter button: `button[aria-label="more filter"]`
- [ ] Skill waits for drawer to appear: `div.headline3` containing text "More Filters"
- [ ] Skill locates the switch adjacent to text "Verified Merchant Ads only"
- [ ] Switch selector: `div[role="switch"][aria-label="switch"]` within the verified merchant row
- [ ] If `aria-checked="false"` and scan requires verified: skill clicks switch
- [ ] If `aria-checked="true"` and scan requires non-verified: skill clicks switch
- [ ] If state already matches requirement: skill does NOT click (idempotent)
- [ ] After toggling, skill clicks "Apply" button: `button.bn-button__primary` containing text "Apply"
- [ ] Skill waits 2 seconds for table to re-render after Apply
- [ ] Skill returns current verified state as boolean

---

### US-006: ScrapeSkill extracts all ad rows from current page
**Description:** As the ScrapeSkill, I need to read every visible ad row from the table and return structured data.

**Acceptance Criteria:**
- [ ] Targets rows: `tbody tr` (each `tr` = one ad)
- [ ] Per row extracts:
  - `merchant_name`: text from `a.merchantName-nickname`
  - `orders`: number from `span.body3` containing "orders" — strip non-numeric
  - `completion_pct`: number from `span.body3` containing "completion" — strip `%`
  - `price_ves`: number from `div.headline5.text-primaryText` — strip commas
  - `available_usdt`: number from first `div.body3` in col 3 — strip " USDT"
  - `min_limit_ves`: number from VES range — left of ` - `
  - `max_limit_ves`: number from VES range — right of ` - `
  - `payment_methods`: array from `div.PaymentMethodItem__text` — all visible
  - `requires_verification`: boolean — true if `span` contains "Requires Verification"
  - `is_online`: boolean — green dot present `div.bg-success`
- [ ] Rows with no `merchant_name` or no `price_ves` are skipped silently
- [ ] Returns array of ad objects
- [ ] Minimum 1 ad required; if 0 ads found returns `{ success: false, reason: 'no_ads' }`

---

### US-007: PaginateSkill navigates through all pages of ads
**Description:** As the PaginateSkill, I need to detect total pages, iterate through each, and call ScrapeSkill on each page.

**Acceptance Criteria:**
- [ ] Total page count read from last `a.bn-pagination-item` before the `div.bn-pagination-next`
- [ ] If only 1 page, returns immediately after scraping page 1
- [ ] For each subsequent page:
  - Clicks `a.bn-pagination-item` matching the target page number
  - Waits for `tbody tr` to re-render (1.5s minimum)
  - Calls ScrapeSkill
  - Appends results to accumulated array
- [ ] Respects `MAX_PAGES` config limit — stops early if configured
- [ ] Random delay 1–2s between page clicks
- [ ] If pagination element not found, assumes single page and scrapes once
- [ ] Returns `{ ads: [], pages_scraped: N, total_pages: N }`

---

### US-008: LiquiditySkill sums total USDT available per side
**Description:** As the LiquiditySkill, I need to compute total USDT liquidity from all scraped ads to measure market depth.

**Acceptance Criteria:**
- [ ] Accepts array of ad objects from ScrapeSkill
- [ ] Sums `available_usdt` across all ads
- [ ] BUY page liquidity = **Offer** (sellers offering USDT)
- [ ] SELL page liquidity = **Demand** (buyers wanting USDT)
- [ ] Returns `{ total_usdt: N, ad_count: N, avg_price: N, min_price: N, max_price: N }`
- [ ] If ads array is empty, returns zeros with `{ valid: false }`

---

### US-009: Market Direction inference from liquidity imbalance
**Description:** As the LiquiditySkill, I need to compare BUY liquidity vs SELL liquidity to infer whether price is trending up or down.

**Acceptance Criteria:**
- [ ] Direction logic:
  - `offer_usdt > demand_usdt` → surplus supply → price pressure DOWN → signal `BEARISH`
  - `demand_usdt > offer_usdt` → surplus demand → price pressure UP → signal `BULLISH`
  - Within 10% difference → `NEUTRAL`
- [ ] Returns `{ direction: 'BULLISH' | 'BEARISH' | 'NEUTRAL', offer_usdt, demand_usdt, imbalance_pct }`
- [ ] `imbalance_pct` = `Math.abs(offer - demand) / Math.max(offer, demand) * 100`
- [ ] Direction is computed per payment method and for all-payments aggregate
- [ ] Logged with timestamp for time-series tracking

---

### US-010: Capital rounding for table segmentation
**Description:** As the ProfitSkill, I need to round user capital to the nearest clean VES amount so it matches realistic trade sizes.

**Acceptance Criteria:**
- [ ] Rounding grid: multiples of 50,000 VES (50k, 100k, 150k, 200k, 250k, etc.)
- [ ] Always round DOWN to nearest multiple (conservative)
- [ ] Example: 264,000 VES → 250,000 VES
- [ ] Example: 99,000 VES → 50,000 VES
- [ ] Minimum rounded capital is 50,000 VES
- [ ] Rounded capital is used as the amount typed into the UI filter
- [ ] Returns `{ raw_capital: N, rounded_capital: N, grid_step: 50000 }`

---

### US-011: Selling range filter calculation
**Description:** As the ProfitSkill, I need to calculate what VES amount to type in the SELL filter based on capital split strategy.

**Acceptance Criteria:**
- [ ] SELL filter amount = `rounded_capital / SPLIT_FACTOR`
- [ ] `SPLIT_FACTOR` is configurable — default options: 15 or 25
- [ ] Result is rounded down to nearest number ending in 3+ zeros
  - Example: `250000 / 15 = 16666` → rounds to `16000`
  - Example: `250000 / 25 = 10000` → stays `10000`
- [ ] Minimum filter amount: 5,000 VES
- [ ] Returns `{ sell_filter_amount: N, split_factor: N }`

---

### US-012: Profit opportunity calculation
**Description:** As the ProfitSkill, I need to calculate expected profit given user capital, buy price, sell price, and target margin.

**Acceptance Criteria:**
- [ ] Formula:
  - `usdt_received = rounded_capital / buy_price` (buying USDT with VES)
  - `ves_recovered = usdt_received * sell_price` (selling USDT back for VES)
  - `gross_profit_ves = ves_recovered - rounded_capital`
  - `profit_pct = (gross_profit_ves / rounded_capital) * 100`
- [ ] Uses best available BUY price (lowest on BUY page = cheapest for buyer)
- [ ] Uses best available SELL price (highest on SELL page = most lucrative for seller)
- [ ] Returns `{ buy_price, sell_price, spread_ves, profit_ves, profit_pct, capital_used }`
- [ ] If profit_pct >= `profit_target_pct` from config → flags as `OPPORTUNITY: true`
- [ ] Logs opportunity alerts with timestamp

---

### US-013: StorageSkill writes snapshot to SQLite
**Description:** As the StorageSkill, I need to persist each scan snapshot to SQLite so data is queryable over time.

**Acceptance Criteria:**
- [ ] Database file: `data/p2p_market.db`
- [ ] Tables created on first run if not exists:

**Table: `snapshots`**
```sql
CREATE TABLE snapshots (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  snapshot_ts TEXT NOT NULL,
  payment_method TEXT NOT NULL,
  trade_type TEXT NOT NULL,   -- 'NORMAL' | 'BLOCK'
  side TEXT NOT NULL,          -- 'BUY' | 'SELL'
  merchant_filter TEXT NOT NULL, -- 'ALL' | 'VERIFIED' | 'UNVERIFIED'
  ves_filter_amount REAL,
  total_ads INTEGER,
  total_usdt REAL,
  avg_price REAL,
  min_price REAL,
  max_price REAL,
  pages_scraped INTEGER
);
```

**Table: `ads`**
```sql
CREATE TABLE ads (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  snapshot_id INTEGER REFERENCES snapshots(id),
  merchant_name TEXT,
  orders INTEGER,
  completion_pct REAL,
  price_ves REAL,
  available_usdt REAL,
  min_limit_ves REAL,
  max_limit_ves REAL,
  payment_methods TEXT,  -- JSON array serialized
  requires_verification INTEGER,  -- 0 | 1
  is_online INTEGER
);
```

**Table: `liquidity`**
```sql
CREATE TABLE liquidity (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  snapshot_ts TEXT NOT NULL,
  payment_method TEXT NOT NULL,
  trade_type TEXT NOT NULL,
  offer_usdt REAL,     -- BUY page total
  demand_usdt REAL,    -- SELL page total
  direction TEXT,      -- BULLISH | BEARISH | NEUTRAL
  imbalance_pct REAL
);
```

**Table: `profit_signals`**
```sql
CREATE TABLE profit_signals (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  snapshot_ts TEXT NOT NULL,
  payment_method TEXT NOT NULL,
  capital_ves REAL,
  buy_price REAL,
  sell_price REAL,
  spread_ves REAL,
  profit_ves REAL,
  profit_pct REAL,
  is_opportunity INTEGER  -- 0 | 1
);
```

- [ ] All inserts use prepared statements
- [ ] StorageSkill uses `better-sqlite3` (synchronous, no async issues)
- [ ] On write error, logs error and continues (non-blocking)

---

### US-014: Normal P2P Sub-Orchestrator coordinates agent pool
**Description:** As the Normal P2P Sub-Orchestrator, I need to spawn and coordinate scan agents for each payment method concurrently.

**Acceptance Criteria:**
- [ ] Spawns one agent per `(payment_method, side, merchant_filter)` combination
- [ ] Concurrency limited by `config.concurrency` (default 4)
- [ ] Uses `p-limit` or equivalent for concurrency control
- [ ] Each agent receives: `{ url, payment_method, side, merchant_filter, ves_filter, max_pages }`
- [ ] Collects all agent results after all complete
- [ ] Passes results to StorageSkill and LiquiditySkill
- [ ] Logs total time for sub-orchestration cycle

---

### US-015: Block Trade Sub-Orchestrator coordinates block scan agents
**Description:** As the Block Trade Sub-Orchestrator, I need to scan block trade pages which have a simpler structure (no merchant filter, no amount filter UI).

**Acceptance Criteria:**
- [ ] Block trade pages have no verified merchant toggle — skip MerchantFilterSkill
- [ ] Block trade pages have no amount input filter — skip FilterSkill
- [ ] Still uses ScrapeSkill, PaginateSkill, LiquiditySkill, StorageSkill
- [ ] Agent pool same structure as Normal P2P but simpler flow
- [ ] Block trade liquidity stored separately in `liquidity` table with `trade_type = 'BLOCK'`
- [ ] Block trades give context on large-volume market participants — logged as supplementary signal

---

### US-016: Main Orchestrator runs scan cycles on schedule
**Description:** As the Main Orchestrator, I need to run all sub-orchestrators on a repeating schedule and manage the overall lifecycle.

**Acceptance Criteria:**
- [ ] Cycle interval read from `config.scan_interval_seconds` (default 60)
- [ ] On each cycle:
  1. Dispatch Normal P2P Sub-Orchestrator
  2. Dispatch Block Trade Sub-Orchestrator
  3. Aggregate liquidity results
  4. Compute market direction per payment method
  5. Compute profit signals
  6. Write all to SQLite
  7. Log cycle summary
- [ ] Cycle uses `setInterval` — next cycle waits for previous to fully complete (no overlap)
- [ ] If a cycle exceeds `scan_interval_seconds`, logs warning but does not crash
- [ ] On SIGTERM/SIGINT, closes all browsers gracefully before exit

---

### US-017: Cycle summary log output
**Description:** As the system, I need to print a human-readable summary after each scan cycle so the operator can monitor it in real time.

**Acceptance Criteria:**
- [ ] Output includes:
  ```
  ═══════════════════════════════════════════
  CYCLE #42 — 2025-03-24 22:53:01
  ═══════════════════════════════════════════
  PAYMENT    SIDE   ADS   USDT       AVG PRICE
  Banesco    BUY    18    45,320     662.30
  Banesco    SELL   22    88,100     663.10
  Mercantil  BUY    12    22,400     662.40
  ...
  
  LIQUIDITY DIRECTION:
  Banesco  → BULLISH  (Demand 88k > Offer 45k, +48.3%)
  
  PROFIT SIGNAL (capital: 250,000 VES):
  Buy @ 662.30 | Sell @ 663.10 | Spread: 0.80
  Profit: 301.91 VES (0.12%) ← BELOW TARGET (0.5%)
  
  Cycle time: 47s | Next in: 13s
  ═══════════════════════════════════════════
  ```
- [ ] Log is written to both stdout and `logs/cycle.log`
- [ ] Log file rotates daily (max 7 days retained)

---

## 6. Functional Requirements

- **FR-1:** System reads config from `config/settings.json` on startup and validates it
- **FR-2:** BrowserSkill launches Puppeteer with anti-detection headers and request blocking
- **FR-3:** NavigateSkill loads each target URL and waits for `tbody tr` before proceeding
- **FR-4:** FilterSkill types calculated VES amount into `#C2Csearchamount_searchbox_amount`
- **FR-5:** MerchantFilterSkill opens More Filters drawer via `button[aria-label="more filter"]`
- **FR-6:** MerchantFilterSkill reads `aria-checked` state of Verified Merchant switch and toggles only if needed
- **FR-7:** MerchantFilterSkill clicks Apply button after toggling and waits for table re-render
- **FR-8:** ScrapeSkill extracts 10 fields per ad row from `tbody tr` elements
- **FR-9:** PaginateSkill reads total page count and iterates through each page up to `MAX_PAGES`
- **FR-10:** LiquiditySkill sums `available_usdt` from all ads and returns depth metrics
- **FR-11:** Market direction computed as BULLISH/BEARISH/NEUTRAL from BUY vs SELL USDT totals
- **FR-12:** Capital rounded DOWN to nearest 50k multiple before use
- **FR-13:** Sell filter amount = `rounded_capital / SPLIT_FACTOR`, rounded to 3+ zero boundary
- **FR-14:** Profit = `(best_sell_price - best_buy_price) / best_buy_price * 100`
- **FR-15:** Profit opportunity flagged when `profit_pct >= config.profit_target_pct`
- **FR-16:** All scan data written to SQLite tables: snapshots, ads, liquidity, profit_signals
- **FR-17:** Normal P2P Sub-Orchestrator runs BUY+SELL × Verified+Unverified × 5 payment methods concurrently
- **FR-18:** Block Trade Sub-Orchestrator runs BUY+SELL × 5 payment methods concurrently (no merchant filter)
- **FR-19:** Main Orchestrator repeats full cycle on configurable interval
- **FR-20:** All browsers closed gracefully on process exit

---

## 7. Non-Goals (Out of Scope)

- No actual trade execution — this is a read-only market intelligence system
- No login to Binance — all data is public
- No proxy rotation in v1 — single IP assumed
- No web dashboard or UI — data is in SQLite only in v1
- No alerts via Telegram/SMS in v1 — log output only
- No ML-based price prediction
- No multi-asset support (BTC, ETH) in v1 — USDT/VES only
- No support for fiat currencies other than VES in v1
- No screenshot capture (pure DOM extraction)

---

## 8. Agent Definitions

### Agent 1: `MainOrchestrator`
**File:** `src/orchestrators/main.js`  
**Responsibilities:**
- Loads and validates config
- Initializes SQLite via StorageSkill
- On each cycle: dispatches NormalP2POrchestrator and BlockTradeOrchestrator
- Aggregates liquidity results
- Calls LiquiditySkill for direction signal
- Calls ProfitSkill for opportunity signal
- Writes profit_signals to DB
- Logs cycle summary
- Manages cycle timing

---

### Agent 2: `NormalP2POrchestrator`
**File:** `src/orchestrators/normalP2P.js`  
**Responsibilities:**
- Receives job config from MainOrchestrator
- Generates job list: `5 payment methods × 2 sides × 2 merchant filters = 20 jobs`
- Limits concurrency via p-limit
- For each job: creates a `ScanAgent` instance and runs it
- Collects results and returns to MainOrchestrator

---

### Agent 3: `BlockTradeOrchestrator`
**File:** `src/orchestrators/blockTrade.js`  
**Responsibilities:**
- Same as NormalP2POrchestrator but simpler job list: `5 × 2 = 10 jobs`
- No MerchantFilterSkill, no FilterSkill
- Returns block trade liquidity data to MainOrchestrator

---

### Agent 4: `ScanAgent`
**File:** `src/agents/scanAgent.js`  
**Responsibilities:**
- Receives: `{ url, payment_method, side, trade_type, merchant_filter, ves_amount, max_pages }`
- Calls: BrowserSkill → NavigateSkill → FilterSkill (if normal) → MerchantFilterSkill (if normal) → PaginateSkill → LiquiditySkill → StorageSkill
- Returns: `{ ads[], snapshot_id, liquidity }`
- Handles its own retry on failure (up to 2 retries)
- Always closes its browser page after completion

---

## 9. Skill Definitions

### Skill 1: `BrowserSkill`
**File:** `src/skills/browser.js`  
**Interface:**
```js
const { browser, page } = await BrowserSkill.launch({ headless: true })
await BrowserSkill.recycle(browser) // close and reopen
await BrowserSkill.close(browser)
```
**Key behaviors:** Anti-detection, request blocking (images/fonts/css), user-agent spoofing

---

### Skill 2: `NavigateSkill`
**File:** `src/skills/navigate.js`  
**Interface:**
```js
const result = await NavigateSkill.goto(page, url)
// returns { success, reason? }
```

---

### Skill 3: `FilterSkill`
**File:** `src/skills/filter.js`  
**Interface:**
```js
const result = await FilterSkill.setAmount(page, vesAmount)
// types vesAmount into UI filter input
// returns { success, reason? }
```

---

### Skill 4: `MerchantFilterSkill`
**File:** `src/skills/merchantFilter.js`  
**Interface:**
```js
const result = await MerchantFilterSkill.setVerified(page, wantVerified)
// opens drawer, toggles if needed, applies
// returns { success, currentState: 'VERIFIED' | 'ALL' }
```

---

### Skill 5: `ScrapeSkill`
**File:** `src/skills/scrape.js`  
**Interface:**
```js
const { ads, success } = await ScrapeSkill.extractPage(page)
// returns array of ad objects from current page
```

---

### Skill 6: `PaginateSkill`
**File:** `src/skills/paginate.js`  
**Interface:**
```js
const { ads, pages_scraped, total_pages } = await PaginateSkill.scrapeAll(page, { maxPages })
// iterates all pages calling ScrapeSkill per page
```

---

### Skill 7: `LiquiditySkill`
**File:** `src/skills/liquidity.js`  
**Interface:**
```js
const metrics = LiquiditySkill.compute(ads)
// returns { total_usdt, ad_count, avg_price, min_price, max_price, valid }

const direction = LiquiditySkill.direction(buyMetrics, sellMetrics)
// returns { direction, offer_usdt, demand_usdt, imbalance_pct }
```

---

### Skill 8: `ProfitSkill`
**File:** `src/skills/profit.js`  
**Interface:**
```js
const rounded = ProfitSkill.roundCapital(rawCapital)
// returns { raw_capital, rounded_capital, grid_step }

const sellFilter = ProfitSkill.sellFilterAmount(roundedCapital, splitFactor)
// returns { sell_filter_amount, split_factor }

const signal = ProfitSkill.compute({ buyAds, sellAds, roundedCapital, targetPct })
// returns { buy_price, sell_price, spread_ves, profit_ves, profit_pct, is_opportunity }
```

---

### Skill 9: `StorageSkill`
**File:** `src/skills/storage.js`  
**Interface:**
```js
StorageSkill.init(dbPath)                  // creates tables if not exist
StorageSkill.insertSnapshot(data)          // returns snapshot_id
StorageSkill.insertAds(snapshotId, ads)    // bulk insert
StorageSkill.insertLiquidity(data)
StorageSkill.insertProfitSignal(data)
StorageSkill.query(sql, params)            // generic read
```

---

## 10. Directory Structure

```
project/
├── config/
│   └── settings.json           ← User config (capital, targets, interval)
├── data/
│   └── p2p_market.db           ← SQLite database
├── logs/
│   └── cycle.log               ← Daily rotating log
├── src/
│   ├── orchestrators/
│   │   ├── main.js             ← MainOrchestrator
│   │   ├── normalP2P.js        ← NormalP2POrchestrator
│   │   └── blockTrade.js       ← BlockTradeOrchestrator
│   ├── agents/
│   │   └── scanAgent.js        ← ScanAgent
│   └── skills/
│       ├── browser.js          ← BrowserSkill
│       ├── navigate.js         ← NavigateSkill
│       ├── filter.js           ← FilterSkill
│       ├── merchantFilter.js   ← MerchantFilterSkill
│       ├── scrape.js           ← ScrapeSkill
│       ├── paginate.js         ← PaginateSkill
│       ├── liquidity.js        ← LiquiditySkill
│       ├── profit.js           ← ProfitSkill
│       └── storage.js          ← StorageSkill
├── skills/                     ← Inherited playwright skill dir (from agent)
│   └── playwright-browser/
│       └── SKILL.md
├── index.js                    ← Entry point — starts MainOrchestrator
├── package.json
└── ecosystem.config.js         ← PM2 config for 24/7 deployment
```

---

## 11. Config File Schema

```json
{
  "capital_ves": 250000,
  "profit_target_pct": 0.5,
  "split_factor": 15,
  "scan_interval_seconds": 60,
  "max_pages": 5,
  "concurrency": 4,
  "headless": true,
  "payment_methods": ["Banesco", "Mercantil", "Provincial", "Bancamiga", "all-payments"],
  "include_block_trades": true,
  "include_verified_scan": true,
  "include_unverified_scan": true,
  "db_path": "data/p2p_market.db",
  "log_path": "logs/cycle.log"
}
```

---

## 12. PM2 Deployment Config

```js
// ecosystem.config.js
module.exports = {
  apps: [{
    name: 'p2p-intelligence',
    script: 'index.js',
    restart_delay: 5000,
    max_restarts: 10,
    log_file: 'logs/pm2.log',
    time: true
  }]
}
```
Start with: `pm2 start ecosystem.config.js`

---

## 13. Technical Considerations

- **Puppeteer version:** Use `puppeteer` (bundled Chromium) not `puppeteer-core` — removes Chrome version management burden
- **SQLite:** Use `better-sqlite3` — synchronous API avoids async complexity in skill layer
- **Concurrency:** Use `p-limit` npm package for limiting concurrent browser instances
- **Memory:** Each Chromium = ~250MB RAM. With concurrency 4 = ~1GB peak. Recommend 4–8GB server.
- **Selector fragility:** Binance uses dynamic class names. All selectors must use stable attributes: `aria-label`, `role`, `id`, `data-testid` where available, falling back to structural XPath only as last resort
- **Playwright vs Puppeteer:** Agent will inherit the `playwright-browser` skill from `/mnt/skills/user/playwright-browser/SKILL.md`. The implementation MAY use Playwright instead of Puppeteer — APIs are 95% compatible. Selector and interaction logic is identical.
- **Log rotation:** Use `winston` with `winston-daily-rotate-file` transport
- **Error isolation:** Each ScanAgent is isolated — one agent crashing does not stop the cycle

---

## 14. Success Metrics

- Full scan cycle (all 30 jobs) completes in under 90 seconds with concurrency 4
- SQLite database grows at a predictable rate (~50MB/day maximum)
- System runs 24/7 without manual restart for minimum 7 days
- Zero false-positive profit signals (signals only when spread >= target)
- Market direction signal matches visual inspection of page when tested manually
- Browser instances never exceed configured concurrency limit

---

## 15. Open Questions

- Should the system support multiple capital tiers simultaneously (e.g., scan for 100k AND 250k in same cycle)?
- Should profit signals be pushed to an external endpoint (webhook, Telegram) in v2?
- Should block trade liquidity be weighted differently than normal P2P in direction calculation?
- What is the acceptable staleness of data? (Currently: data is live per cycle interval)
- Should the system support authentication in a future version to access order history or profile data?
- Should `SPLIT_FACTOR` be dynamically adjusted based on observed average ad size on sell page?

---

## 16. Playwright Skill Integration Note

The implementing agent has access to `skills/playwright-browser/SKILL.md`.

All browser automation code MUST:
- Write Playwright scripts to `/tmp/` before executing
- Execute via `node $SKILL_DIR/run.js /tmp/script.js`
- Use `chromium` from injected Playwright globals
- Use `CI_ARGS` (`['--no-sandbox', '--disable-setuid-sandbox']`) for browser launch
- Default to headless unless debugging
- Store screenshots to `/tmp/` if needed

The BrowserSkill, NavigateSkill, FilterSkill, MerchantFilterSkill, ScrapeSkill, and PaginateSkill implementations are all wrappers around Playwright page interactions and must follow the conventions in `SKILL.md`.

---

*End of PRD — Version 1.0.0*
