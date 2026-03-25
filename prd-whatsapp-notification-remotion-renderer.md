# PRD: P2P Market Intelligence — WhatsApp Notification Layer + Remotion Chart Renderer
**Version:** 1.0.0  
**Status:** Draft  
**Parent PRD:** `prd-binance-p2p-ves-market-intelligence.md`  
**Runtime:** Node.js 20+ / Playwright CDP / Remotion / WhatsApp Web  
**Depends On:** Market Intelligence System (MainOrchestrator, SQLite DB, profit_signals table)

---

## 1. Introduction / Overview

This PRD defines the **notification and visualization layer** that sits on top of the existing P2P Market Intelligence System defined in the parent PRD. It has two primary responsibilities:

**1. WhatsApp Delivery Agent**  
Uses a persistent Chrome profile connected via Chrome DevTools Protocol (CDP) to control WhatsApp Web through Playwright. When the MainOrchestrator produces profit signals, liquidity alerts, or market direction changes, this agent delivers formatted messages and rendered chart images to a configured WhatsApp contact or group — without any WhatsApp API account or third-party service.

**2. Remotion Chart Renderer**  
A Remotion-based rendering pipeline that generates high-quality static images (PNG stills) and short animated videos (MP4) of market data — price history over time, liquidity depth comparisons, spread trends, and market direction signals. These are rendered on-demand from SQLite data and sent via WhatsApp as media attachments.

The combination gives the operator a real-time market intelligence feed delivered directly to WhatsApp, with professional-quality charts that visualize the data collected by the scraper layer.

---

## 2. Goals

- Launch and maintain a persistent Chrome profile dedicated to WhatsApp Web via CDP
- Control WhatsApp Web UI through Playwright to send messages and media programmatically
- Use Browser MCP as fallback for WhatsApp interactions Playwright cannot handle reliably
- Render market charts as PNG stills using Remotion `Still` compositions
- Render short animated summaries as MP4 using Remotion `Composition`
- Feed rendered images/videos directly into WhatsApp messages
- Support 6 chart types: Price Line, Liquidity Bar, Spread History, Direction Signal, Opportunity Alert, Cycle Summary
- All chart compositions are parametrized via Zod schemas and fed from SQLite snapshots
- Rendering is triggered by MainOrchestrator events: new cycle, opportunity detected, direction change
- System runs 24/7 as a persistent PM2 process alongside the scraper layer

---

## 3. System Architecture

```
┌────────────────────────────────────────────────────────────┐
│              MAIN ORCHESTRATOR (parent PRD)                │
│  Emits events: CYCLE_COMPLETE, OPPORTUNITY, DIR_CHANGE     │
└──────────────────┬─────────────────────────────────────────┘
                   │  events via EventEmitter
        ┌──────────▼──────────────────────────┐
        │     NOTIFICATION ORCHESTRATOR        │
        │  - Listens to MainOrchestrator events│
        │  - Decides what to render + send     │
        │  - Coordinates Render Agent +        │
        │    WhatsApp Agent                    │
        └────────┬───────────────┬─────────────┘
                 │               │
    ┌────────────▼──┐    ┌───────▼──────────────┐
    │  RENDER AGENT │    │  WHATSAPP AGENT       │
    │               │    │                       │
    │  Reads SQLite │    │  Controls Chrome via  │
    │  Builds props │    │  CDP + Playwright      │
    │  Calls Remotion│   │  Falls back to        │
    │  render CLI   │    │  Browser MCP          │
    │  Returns PNG  │    │  Sends msg + media    │
    │  or MP4 path  │    │                       │
    └────────┬──────┘    └───────────────────────┘
             │
    ┌────────▼──────────────────────────────────┐
    │         REMOTION RENDERING LAYER          │
    │                                           │
    │  src/remotion/                            │
    │  ├─ Root.tsx                              │
    │  ├─ compositions/                         │
    │  │   ├─ PriceLineChart.tsx (Still)        │
    │  │   ├─ LiquidityBarChart.tsx (Still)     │
    │  │   ├─ SpreadHistoryChart.tsx (Still)    │
    │  │   ├─ DirectionSignal.tsx (Still)       │
    │  │   ├─ OpportunityAlert.tsx (Still)      │
    │  │   └─ CycleSummary.tsx (Composition)    │
    │  └─ shared/                               │
    │      ├─ theme.ts                          │
    │      ├─ AnimatedLine.tsx                  │
    │      ├─ AnimatedBar.tsx                   │
    │      └─ DataLabel.tsx                     │
    └───────────────────────────────────────────┘
```

---

## 4. Chrome Profile Setup

### 4.1 — Create the dedicated Chrome profile

The operator runs this command once to create a persistent Chrome profile:

```bash
google-chrome \
  --remote-debugging-port=9222 \
  --user-data-dir=/home/angelmolina/.config/chrome-p2p-whatsapp-bot \
  https://web.whatsapp.com
```

The operator then:
1. Scans the WhatsApp QR code manually in the opened browser
2. Waits for WhatsApp Web to fully load and show chats
3. Closes the browser

This profile now has a persistent WhatsApp Web session. Future runs reuse the session without re-scanning the QR code.

### 4.2 — Playwright CDP connection

After the profile is set up, the system connects to the running Chrome instance via CDP:

```js
const { chromium } = require('playwright')

const browser = await chromium.connectOverCDP('http://localhost:9222')
const context = browser.contexts()[0]
const page = context.pages().find(p => p.url().includes('web.whatsapp.com'))
    || await context.newPage()

await page.goto('https://web.whatsapp.com')
await page.waitForSelector('#app', { timeout: 30000 })
```

### 4.3 — Startup sequence

On system start:
1. Check if Chrome is already running on port 9222 (`curl http://localhost:9222/json/version`)
2. If not running: launch Chrome with profile via `child_process.spawn`
3. Wait up to 15 seconds for CDP to respond
4. Connect Playwright via `connectOverCDP`
5. Verify WhatsApp Web is loaded (not QR screen)
6. If QR screen is detected: log error, pause WhatsApp agent, alert operator via console

---

## 5. WhatsApp Agent

### 5.1 — Core Responsibilities

The WhatsApp Agent is a persistent service that:
- Maintains the CDP-connected Playwright page
- Exposes a message queue for incoming send requests
- Processes queue items: text messages and media (image/video)
- Uses Browser MCP as fallback for actions Playwright cannot execute

### 5.2 — Sending text messages

```
Target: configured chat name or phone number from config.whatsapp_target
```

**Flow:**
1. Search for contact: click search icon `[data-testid="search"]`
2. Type contact name/number
3. Click matching result in search results
4. Wait for chat to open: `[data-testid="conversation-header"]`
5. Click message input: `[data-testid="conversation-compose-box-input"]`
6. Type message text
7. Press Enter or click send button: `[data-testid="send"]`
8. Verify message appeared in chat (last message matches sent text)

### 5.3 — Sending images/videos

1. Navigate to target chat (same as above)
2. Click attach button: `[data-testid="attach-menu-plus"]` or `span[data-icon="plus"]`
3. Click "Photos & Videos" option from attach menu
4. Trigger file input: `input[type="file"][accept*="image"]`
5. Use `page.setInputFiles(selector, filePath)` to inject the file path
6. Wait for preview to appear
7. Optionally type caption in caption field
8. Click send button
9. Verify delivery (message appears with image thumbnail)

### 5.4 — Browser MCP Fallback

Browser MCP is used when Playwright CDP interactions fail or produce unpredictable results (e.g., WhatsApp Web updates its DOM). Specifically:

| Action | Primary | Fallback |
|---|---|---|
| Open chat | Playwright | Browser MCP navigate + click |
| Send text | Playwright type + Enter | Browser MCP fill + submit |
| Send image | Playwright setInputFiles | Browser MCP upload file |
| Detect QR screen | Playwright selector check | Browser MCP screenshot + check |
| Verify message sent | Playwright DOM check | Browser MCP screenshot |

The agent tries Playwright first, catches errors, then escalates to Browser MCP. Both use the same Chrome profile via CDP port 9222, so session state is shared.

### 5.5 — Message Queue

```js
class WhatsAppAgent {
  queue = []          // pending send jobs
  processing = false  // single-file queue (no parallel sends)

  async enqueue({ type, content, caption, filePath })
  async processQueue()
  async sendText(text)
  async sendMedia(filePath, caption)
  async ensureChatOpen()
  async reconnect()   // re-attaches CDP if connection drops
}
```

Queue is in-memory. Jobs not delivered within 60 seconds are retried once then dropped with error log.

---

## 6. Notification Orchestrator

### 6.1 — Event → Notification Mapping

| Event | Trigger condition | Action |
|---|---|---|
| `CYCLE_COMPLETE` | Every N cycles (configurable, default every 5) | Render `CycleSummary` video → send |
| `OPPORTUNITY` | `profit_pct >= target` | Render `OpportunityAlert` still → send immediately |
| `DIR_CHANGE` | Direction flips (BULLISH↔BEARISH) per payment method | Render `DirectionSignal` still → send |
| `LIQUIDITY_SPIKE` | Total USDT changes >25% from previous cycle | Render `LiquidityBarChart` still → send |
| `PRICE_MOVE` | Avg price moves >0.3% from previous cycle | Render `PriceLineChart` still → send |
| `MANUAL` | Operator sends "!report" to bot number | Render full `CycleSummary` → send immediately |

### 6.2 — Notification config

```json
{
  "whatsapp_target": "P2P Intel Group",
  "notify_on_opportunity": true,
  "notify_on_direction_change": true,
  "notify_on_liquidity_spike": true,
  "notify_on_price_move": true,
  "summary_every_n_cycles": 5,
  "quiet_hours": { "start": "02:00", "end": "07:00" },
  "price_move_threshold_pct": 0.3,
  "liquidity_spike_threshold_pct": 25
}
```

During quiet hours: buffer all notifications, release at quiet_hours.end.

---

## 7. Remotion Rendering Layer

### 7.1 — Project Structure

```
src/remotion/
├── Root.tsx                        ← Registers all compositions
├── theme.ts                        ← Colors, fonts, spacing constants
├── shared/
│   ├── AnimatedLine.tsx            ← SVG path that draws itself over time
│   ├── AnimatedBar.tsx             ← Bar that grows from 0 via spring()
│   ├── DataLabel.tsx               ← Animated number counter
│   ├── Background.tsx              ← Dark gradient background
│   └── Logo.tsx                    ← Bot watermark
└── compositions/
    ├── PriceLineChart.tsx          ← Still — price over last N snapshots
    ├── LiquidityBarChart.tsx       ← Still — BUY vs SELL USDT per bank
    ├── SpreadHistoryChart.tsx      ← Still — buy/sell spread over time
    ├── DirectionSignal.tsx         ← Still — BULLISH/BEARISH card per bank
    ├── OpportunityAlert.tsx        ← Still — profit opportunity card
    └── CycleSummary.tsx            ← Composition (10s) — animated summary
```

### 7.2 — Theme

```ts
// src/remotion/theme.ts
export const THEME = {
  bg: '#0D0D0D',
  surface: '#1A1A2E',
  accent: '#F0B90B',       // Binance yellow
  green: '#0ECB81',         // up / bullish
  red: '#F6465D',           // down / bearish
  neutral: '#848E9C',
  text: '#EAECEF',
  textDim: '#848E9C',
  fontFamily: 'Inter, sans-serif',
  borderRadius: 12,
}
```

---

## 8. Composition Specifications

### Composition 1: `PriceLineChart` (Still)
**File:** `src/remotion/compositions/PriceLineChart.tsx`  
**Type:** `<Still>` — single frame PNG  
**Dimensions:** 1080 × 1080  

**Props (Zod schema):**
```ts
z.object({
  payment_method: z.string(),
  side: z.enum(['BUY', 'SELL']),
  snapshots: z.array(z.object({
    snapshot_ts: z.string(),
    avg_price: z.number(),
    min_price: z.number(),
    max_price: z.number(),
  })),
  current_price: z.number(),
  price_change_pct: z.number(),
  title: z.string(),
})
```

**Visual design:**
- Dark background (`THEME.bg`)
- Header: payment method name + side badge (BUY=green, SELL=red)
- SVG line chart: X=time, Y=avg_price
- Shaded area under line (semi-transparent green or red)
- Min/max band as lighter shaded region
- Last point highlighted with pulsing dot
- Current price in large `headline5` typography
- Price change % with up/down arrow and color
- X axis: timestamps formatted as HH:MM
- Y axis: VES price with 3 decimal places
- Grid lines: subtle horizontal dashes
- Footer: "Last updated: HH:MM:SS" + bot watermark

---

### Composition 2: `LiquidityBarChart` (Still)
**File:** `src/remotion/compositions/LiquidityBarChart.tsx`  
**Type:** `<Still>` — single frame PNG  
**Dimensions:** 1080 × 1080  

**Props (Zod schema):**
```ts
z.object({
  snapshot_ts: z.string(),
  banks: z.array(z.object({
    payment_method: z.string(),
    offer_usdt: z.number(),    // BUY page liquidity
    demand_usdt: z.number(),   // SELL page liquidity
    direction: z.enum(['BULLISH', 'BEARISH', 'NEUTRAL']),
    imbalance_pct: z.number(),
  })),
})
```

**Visual design:**
- Grouped bar chart: each bank = one group, two bars (Offer blue, Demand orange)
- Bar height proportional to USDT amount
- Bar labels: USDT value formatted with K suffix (e.g. "45.3K")
- Direction badge above each group (▲ BULLISH green / ▼ BEARISH red / = NEUTRAL gray)
- Imbalance % shown below direction badge
- Legend top-right: ■ Offer (BUY) ■ Demand (SELL)
- Title: "Market Liquidity — {timestamp}"
- Aggregate row at bottom: Total Offer vs Total Demand → overall direction

---

### Composition 3: `SpreadHistoryChart` (Still)
**File:** `src/remotion/compositions/SpreadHistoryChart.tsx`  
**Type:** `<Still>` — single frame PNG  
**Dimensions:** 1080 × 1080  

**Props (Zod schema):**
```ts
z.object({
  payment_method: z.string(),
  history: z.array(z.object({
    snapshot_ts: z.string(),
    buy_price: z.number(),
    sell_price: z.number(),
    spread_ves: z.number(),
    profit_pct: z.number(),
  })),
  target_profit_pct: z.number(),
})
```

**Visual design:**
- Dual line chart: BUY price (green line) and SELL price (red line) on same Y axis
- Spread area: filled region between the two lines (green when profitable, gray otherwise)
- Third panel below (30% height): spread % bar chart over time
- Horizontal dashed line at `target_profit_pct` level
- Bars above target: bright green. Below target: muted gray
- Last spread value: large number center-bottom
- Title: "{payment_method} — Buy/Sell Spread History"

---

### Composition 4: `DirectionSignal` (Still)
**File:** `src/remotion/compositions/DirectionSignal.tsx`  
**Type:** `<Still>` — single frame PNG  
**Dimensions:** 1080 × 1080  

**Props (Zod schema):**
```ts
z.object({
  signals: z.array(z.object({
    payment_method: z.string(),
    direction: z.enum(['BULLISH', 'BEARISH', 'NEUTRAL']),
    offer_usdt: z.number(),
    demand_usdt: z.number(),
    imbalance_pct: z.number(),
    prev_direction: z.enum(['BULLISH', 'BEARISH', 'NEUTRAL']),
  })),
  snapshot_ts: z.string(),
})
```

**Visual design:**
- Grid of cards (2×N): one card per payment method
- Each card:
  - Bank name header
  - Large direction icon: ▲ (BULLISH green) / ▼ (BEARISH red) / → (NEUTRAL gray)
  - Direction text: "BULLISH", "BEARISH", "NEUTRAL"
  - Sub-line: "Demand +48.3% > Offer" or "Offer +12.1% > Demand"
  - Small "CHANGED ↺" badge if direction flipped from prev_direction
- Background card color: dark tint of the direction color
- Title: "Market Direction Update — {time}"

---

### Composition 5: `OpportunityAlert` (Still)
**File:** `src/remotion/compositions/OpportunityAlert.tsx`  
**Type:** `<Still>` — single frame PNG  
**Dimensions:** 1080 × 1080  

**Props (Zod schema):**
```ts
z.object({
  payment_method: z.string(),
  capital_ves: z.number(),
  buy_price: z.number(),
  sell_price: z.number(),
  spread_ves: z.number(),
  profit_ves: z.number(),
  profit_pct: z.number(),
  target_pct: z.number(),
  snapshot_ts: z.string(),
  usdt_amount: z.number(),
})
```

**Visual design:**
- Full-screen alert card with golden border (`THEME.accent`)
- Top: "⚡ PROFIT OPPORTUNITY" in large bold text
- Bank badge: payment_method pill
- Main numbers section (3 large stats):
  - Left: BUY price (green)
  - Center: Spread arrow (→) with spread_ves and profit_pct
  - Right: SELL price (red)
- Mid: "Capital: {capital_ves} VES → {usdt_amount} USDT → {capital_ves + profit_ves} VES"
- Profit highlight: large `+{profit_ves} VES` in bright green, `+{profit_pct}%` below
- Progress bar: profit_pct vs target_pct (how far above target)
- Bottom: timestamp + "Act within 60 seconds — prices change"
- Background: dark radial gradient with subtle golden glow center

---

### Composition 6: `CycleSummary` (Animated Composition)
**File:** `src/remotion/compositions/CycleSummary.tsx`  
**Type:** `<Composition>` — animated MP4 video  
**Dimensions:** 1080 × 1080  
**Duration:** 10 seconds (300 frames at 30fps)  
**FPS:** 30  

**Props (Zod schema):**
```ts
z.object({
  cycle_number: z.number(),
  snapshot_ts: z.string(),
  cycle_duration_seconds: z.number(),
  banks: z.array(z.object({
    payment_method: z.string(),
    buy_avg: z.number(),
    sell_avg: z.number(),
    buy_usdt: z.number(),
    sell_usdt: z.number(),
    direction: z.enum(['BULLISH', 'BEARISH', 'NEUTRAL']),
    spread_pct: z.number(),
  })),
  best_opportunity: z.object({
    payment_method: z.string(),
    profit_pct: z.number(),
    buy_price: z.number(),
    sell_price: z.number(),
  }).nullable(),
  overall_direction: z.enum(['BULLISH', 'BEARISH', 'NEUTRAL']),
})
```

**Animation timeline (all driven by `useCurrentFrame()`):**

```
Frame 0–30   (1s):  Background + title fade in. "CYCLE #N" springs up.
Frame 30–90  (2s):  Bank table rows slide in staggered (one per 10 frames).
                    Each row: payment_method | BUY price | SELL price | spread | direction badge
Frame 90–150 (2s):  Liquidity bar chart animates in — bars grow from 0 via spring()
Frame 150–210(2s):  Direction signal cards fade in — each card scales from 0.8→1.0
Frame 210–270(2s):  Best opportunity panel slides up from bottom (or "No opportunity" if null)
Frame 270–300(1s):  Footer: cycle time + next cycle countdown. Logo fade in.
```

**Remotion rules enforced:**
- All animations via `useCurrentFrame()` + `interpolate()` + `spring()`
- Zero CSS transitions or Tailwind animation classes
- All `spring()` calls use `{ damping: 200 }` for snappy feel
- Text uses inline `style` objects only
- Images via `<Img>` component from remotion

---

## 9. Render Agent

### 9.1 — Responsibilities

The Render Agent:
- Receives render requests from Notification Orchestrator
- Queries SQLite for the required data window (last N snapshots)
- Builds typed props object matching the target composition's Zod schema
- Invokes Remotion CLI to render the composition
- Returns the output file path to Notification Orchestrator

### 9.2 — SQLite queries per composition

**PriceLineChart:**
```sql
SELECT snapshot_ts, avg_price, min_price, max_price
FROM snapshots
WHERE payment_method = ? AND side = ? AND trade_type = 'NORMAL'
ORDER BY snapshot_ts DESC LIMIT 60;
```

**LiquidityBarChart:**
```sql
SELECT payment_method, offer_usdt, demand_usdt, direction, imbalance_pct
FROM liquidity
WHERE snapshot_ts = (SELECT MAX(snapshot_ts) FROM liquidity)
AND trade_type = 'NORMAL';
```

**SpreadHistoryChart:**
```sql
SELECT ps.snapshot_ts, ps.buy_price, ps.sell_price, ps.spread_ves, ps.profit_pct
FROM profit_signals ps
WHERE ps.payment_method = ?
ORDER BY ps.snapshot_ts DESC LIMIT 60;
```

**DirectionSignal:**
```sql
SELECT l1.payment_method, l1.direction, l1.offer_usdt, l1.demand_usdt, l1.imbalance_pct,
       l2.direction AS prev_direction
FROM liquidity l1
LEFT JOIN liquidity l2 ON l2.payment_method = l1.payment_method
  AND l2.snapshot_ts = (SELECT MAX(snapshot_ts) FROM liquidity WHERE snapshot_ts < l1.snapshot_ts)
WHERE l1.snapshot_ts = (SELECT MAX(snapshot_ts) FROM liquidity);
```

**OpportunityAlert:**
```sql
SELECT * FROM profit_signals
WHERE id = ? -- passed directly from MainOrchestrator event
```

**CycleSummary:**
```sql
-- Latest snapshot per bank
SELECT payment_method, avg_price AS buy_avg, MIN(avg_price) AS sell_avg,
       total_usdt AS buy_usdt, direction, ...
-- Multiple queries composed in RenderAgent
```

### 9.3 — Remotion render CLI invocation

```js
const { execSync } = require('child_process')
const path = require('path')

async function render({ compositionId, props, outputPath }) {
  const propsJson = JSON.stringify(props)
  const propsFile = `/tmp/remotion-props-${Date.now()}.json`
  
  fs.writeFileSync(propsFile, propsJson)
  
  // For Stills (PNG)
  const cmd = `npx remotion still \
    src/remotion/index.ts \
    ${compositionId} \
    ${outputPath} \
    --props="${propsFile}"`
  
  // For Compositions (MP4)
  const cmdVideo = `npx remotion render \
    src/remotion/index.ts \
    ${compositionId} \
    ${outputPath} \
    --props="${propsFile}" \
    --codec=h264`
  
  execSync(isStill ? cmd : cmdVideo, { stdio: 'pipe' })
  fs.unlinkSync(propsFile)
  
  return outputPath
}
```

Output files are written to `renders/` directory with timestamped filenames.

---

## 10. User Stories

### US-101: Chrome profile created and WhatsApp session persisted
**Description:** As the operator, I want to create the Chrome profile once and have the system reuse the WhatsApp Web session forever so I never need to re-scan a QR code.

**Acceptance Criteria:**
- [ ] Command `google-chrome --remote-debugging-port=9222 --user-data-dir=/home/angelmolina/.config/chrome-p2p-whatsapp-bot` launches Chrome with fresh profile
- [ ] Operator can scan QR code in that window
- [ ] After closing and relaunching Chrome with same command, WhatsApp Web loads directly to chats (no QR)
- [ ] System startup script checks port 9222 before launching Chrome
- [ ] If port 9222 is already open (Chrome running), system connects without launching new process

---

### US-102: Playwright connects to Chrome via CDP
**Description:** As the WhatsApp Agent, I need to attach to the running Chrome instance and get the WhatsApp Web page handle so I can control it.

**Acceptance Criteria:**
- [ ] `chromium.connectOverCDP('http://localhost:9222')` succeeds
- [ ] WhatsApp Web page identified from `browser.contexts()[0].pages()`
- [ ] If WhatsApp is not the active page, agent navigates to `https://web.whatsapp.com`
- [ ] Session check: if QR code element `[data-ref]` is present → agent halts + logs "WhatsApp not authenticated"
- [ ] If `#app` is present → agent signals `READY`

---

### US-103: WhatsApp Agent sends text message
**Description:** As the system, I need to send a formatted text message to the configured WhatsApp target when an event fires.

**Acceptance Criteria:**
- [ ] Agent searches for `config.whatsapp_target` in WhatsApp search
- [ ] Agent opens the correct chat
- [ ] Message is typed into compose box character by character (human-like, 20ms delay)
- [ ] Message is sent via Enter key
- [ ] Last message in chat DOM matches sent message content
- [ ] If send fails after 3 attempts, error is logged and job is dropped

---

### US-104: WhatsApp Agent sends image with caption
**Description:** As the system, I need to attach a rendered PNG chart to a WhatsApp message with a descriptive caption.

**Acceptance Criteria:**
- [ ] Agent navigates to target chat
- [ ] File input is triggered via Playwright `setInputFiles`
- [ ] Image preview appears in compose area before send
- [ ] Caption is typed into caption field
- [ ] Send button clicked
- [ ] Image thumbnail appears in chat DOM confirming delivery
- [ ] Temp render file is deleted after confirmed delivery

---

### US-105: Browser MCP fallback for WhatsApp send
**Description:** As the system, I need a fallback when Playwright cannot interact with the WhatsApp UI reliably.

**Acceptance Criteria:**
- [ ] If Playwright action throws or times out, agent catches error and escalates to Browser MCP
- [ ] Browser MCP uses same CDP port 9222 (shared session — no QR re-scan)
- [ ] MCP successfully completes the same action (navigate, click, type, send)
- [ ] Fallback attempt logged with `[MCP_FALLBACK]` prefix
- [ ] If MCP also fails, notification is queued for retry in 30 seconds

---

### US-106: Remotion renders PriceLineChart still
**Description:** As the Render Agent, I need to render a price history line chart PNG from the last 60 snapshots in SQLite.

**Acceptance Criteria:**
- [ ] Queries last 60 snapshots for target payment_method + side
- [ ] Builds valid props object matching `PriceLineChartSchema`
- [ ] Invokes `npx remotion still` with props JSON file
- [ ] Output PNG written to `renders/price-line-{payment}-{side}-{ts}.png`
- [ ] PNG is 1080×1080 pixels
- [ ] Chart shows visible line with labeled axes
- [ ] Render completes in under 15 seconds

---

### US-107: Remotion renders LiquidityBarChart still
**Description:** As the Render Agent, I need to render a grouped bar chart comparing BUY vs SELL liquidity across all 5 payment methods.

**Acceptance Criteria:**
- [ ] Queries latest liquidity row per payment method from SQLite
- [ ] Builds valid props matching `LiquidityBarChartSchema`
- [ ] Renders 1080×1080 PNG with grouped bars per bank
- [ ] Each bar labeled with USDT amount
- [ ] Direction badge visible above each group
- [ ] Overall direction banner at bottom of chart
- [ ] Render completes in under 15 seconds

---

### US-108: Remotion renders OpportunityAlert still
**Description:** As the Render Agent, I need to render an urgent-style alert card when a profit opportunity is detected.

**Acceptance Criteria:**
- [ ] Triggered immediately when MainOrchestrator emits `OPPORTUNITY` event
- [ ] Props include buy_price, sell_price, profit_pct, capital, spread from event payload
- [ ] Golden border and glow visible in output PNG
- [ ] All 3 large stat numbers visible and correct
- [ ] Render completes in under 10 seconds (time-critical notification)
- [ ] Rendered PNG sent to WhatsApp within 15 seconds of event

---

### US-109: Remotion renders CycleSummary animated video
**Description:** As the Render Agent, I need to render a 10-second animated market summary video after every N cycles.

**Acceptance Criteria:**
- [ ] Queries data for all 5 payment methods from latest cycle
- [ ] Builds valid `CycleSummarySchema` props
- [ ] Invokes `npx remotion render` targeting `CycleSummary` composition
- [ ] Output MP4 at 1080×1080, 30fps, H264 codec, ~10 seconds
- [ ] Animation sequence matches timeline spec: title → table → bars → direction → opportunity → footer
- [ ] All animations driven by `useCurrentFrame()` — zero CSS transitions
- [ ] Render completes in under 60 seconds
- [ ] MP4 sent to WhatsApp as video message

---

### US-110: Notification Orchestrator listens to MainOrchestrator events
**Description:** As the Notification Orchestrator, I need to subscribe to events from the MainOrchestrator and dispatch the correct render+send job.

**Acceptance Criteria:**
- [ ] Subscribes to: `CYCLE_COMPLETE`, `OPPORTUNITY`, `DIR_CHANGE`, `LIQUIDITY_SPIKE`, `PRICE_MOVE`
- [ ] Each event handler calls correct composition renderer
- [ ] Jobs are queued — only one render at a time (renders are CPU-heavy)
- [ ] During quiet hours, jobs except `OPPORTUNITY` are buffered
- [ ] `OPPORTUNITY` always bypasses quiet hours
- [ ] Each sent notification includes a formatted text + the chart image

---

### US-111: Manual !report command via WhatsApp
**Description:** As the operator, I want to send "!report" to the bot's WhatsApp chat and receive a full cycle summary immediately.

**Acceptance Criteria:**
- [ ] WhatsApp Agent polls incoming messages every 10 seconds
- [ ] Detects message containing "!report" from operator's own number or designated admin number
- [ ] Triggers immediate `CycleSummary` render with latest SQLite data
- [ ] Sends rendered MP4 + summary text back to same chat within 90 seconds
- [ ] Command is case-insensitive: "!Report", "!REPORT" all work

---

## 11. Functional Requirements

- **FR-101:** System creates Chrome profile on first run via documented terminal command
- **FR-102:** System checks port 9222 on startup before launching Chrome
- **FR-103:** Playwright connects via `chromium.connectOverCDP('http://localhost:9222')`
- **FR-104:** WhatsApp Agent detects authenticated vs QR state before proceeding
- **FR-105:** WhatsApp Agent sends text messages via Playwright DOM interaction
- **FR-106:** WhatsApp Agent sends images using `page.setInputFiles()`
- **FR-107:** Browser MCP fallback is attempted on any Playwright error
- **FR-108:** Notification Orchestrator subscribes to 5 MainOrchestrator event types
- **FR-109:** Quiet hours buffer all non-critical notifications
- **FR-110:** Render Agent queries correct SQLite tables for each composition type
- **FR-111:** Remotion `Still` renders PNG for: PriceLineChart, LiquidityBarChart, SpreadHistoryChart, DirectionSignal, OpportunityAlert
- **FR-112:** Remotion `Composition` renders MP4 for: CycleSummary
- **FR-113:** All Remotion animations driven exclusively by `useCurrentFrame()`
- **FR-114:** Zero CSS transitions or Tailwind animation classes in Remotion code
- **FR-115:** All compositions use Zod schemas for typed props
- **FR-116:** Renders output to `renders/` directory with timestamped filenames
- **FR-117:** Temp render files deleted after confirmed WhatsApp delivery
- **FR-118:** `!report` command triggers immediate full summary render+send
- **FR-119:** OpportunityAlert render + send completes within 15 seconds of event
- **FR-120:** CycleSummary render + send completes within 90 seconds of trigger

---

## 12. Non-Goals (Out of Scope)

- No WhatsApp Business API usage — pure web UI automation only
- No Telegram, Discord, or email notifications in v1
- No real-time streaming video — only rendered files sent as attachments
- No interactive bot commands beyond `!report` in v1
- No multi-recipient broadcast in v1 — single target chat only
- No Remotion Lambda cloud rendering — local render only
- No audio in rendered videos in v1
- No chart theming customization by operator in v1

---

## 13. Directory Structure (this layer)

```
project/
├── src/
│   ├── orchestrators/
│   │   └── notification.js          ← NotificationOrchestrator
│   ├── agents/
│   │   ├── whatsapp.js              ← WhatsAppAgent (CDP + Playwright + MCP fallback)
│   │   └── render.js                ← RenderAgent (SQLite query + Remotion CLI)
│   └── remotion/
│       ├── index.ts                 ← Entry point for Remotion CLI
│       ├── Root.tsx                 ← Registers all compositions
│       ├── theme.ts                 ← Design tokens
│       ├── shared/
│       │   ├── AnimatedLine.tsx
│       │   ├── AnimatedBar.tsx
│       │   ├── DataLabel.tsx
│       │   ├── Background.tsx
│       │   └── Logo.tsx
│       └── compositions/
│           ├── PriceLineChart.tsx
│           ├── LiquidityBarChart.tsx
│           ├── SpreadHistoryChart.tsx
│           ├── DirectionSignal.tsx
│           ├── OpportunityAlert.tsx
│           └── CycleSummary.tsx
├── renders/                         ← Output PNGs and MP4s (auto-cleaned)
├── config/
│   └── settings.json                ← Extended with whatsapp + notify config
└── skills/
    └── playwright-browser/
        └── SKILL.md                 ← Inherited skill (CDP mode)
```

---

## 14. Package Dependencies (this layer)

```json
{
  "dependencies": {
    "playwright": "latest",
    "remotion": "^4.0.0",
    "@remotion/cli": "^4.0.0",
    "@remotion/zod-types": "^4.0.0",
    "zod": "3.22.3",
    "react": "^18.0.0",
    "react-dom": "^18.0.0",
    "better-sqlite3": "^9.0.0",
    "winston": "^3.0.0",
    "winston-daily-rotate-file": "^4.0.0"
  }
}
```

---

## 15. Playwright Skill — CDP Mode Note

The implementing agent has `skills/playwright-browser/SKILL.md`.

For this layer, Playwright is NOT launching a new browser — it is **connecting to an existing one** via CDP. The skill's `chromium.launch()` pattern is replaced with:

```js
const { chromium } = require('playwright')
const browser = await chromium.connectOverCDP('http://localhost:9222')
```

All other Playwright patterns from SKILL.md apply identically: selectors, `waitForSelector`, `page.type()`, `page.click()`, `page.setInputFiles()`, screenshots to `/tmp/`, etc.

The `CI_ARGS` from SKILL.md are not needed since the browser is pre-launched by the operator.

---

## 16. Success Metrics

- WhatsApp message delivered within 5 seconds of send request
- OpportunityAlert image delivered within 15 seconds of detection
- CycleSummary video delivered within 90 seconds of trigger
- Zero dropped messages during a 24-hour run
- All 6 chart types render without error from real SQLite data
- Chrome CDP connection survives 24 hours without reconnection needed
- Rendered PNGs are visually correct when inspected manually

---

## 17. Open Questions

- Should the system auto-reconnect WhatsApp if Chrome crashes, or require manual restart?
- Should renders be cached — if the same data produces the same chart, skip re-render?
- Should `CycleSummary` include audio (e.g., a beep on opportunity frame)?
- Should `!report` support sub-commands like `!report banesco` for bank-specific charts?
- Should renders be stored long-term for historical review, or cleaned after delivery?
- What is the operator's hardware — will 4 concurrent scraper workers + Remotion rendering fit in RAM?

---

*End of PRD — Version 1.0.0*  
*Parent PRD: prd-binance-p2p-ves-market-intelligence.md*
