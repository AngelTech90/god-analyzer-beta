# PRD v2.0: Advanced Algorithmic Strategies & Real-Time Velocity Engine
**Version:** 2.0.0
**Status:** Draft
**Target Architecture:** Multi-Agent HFT (High-Frequency Trading) Intelligence Overlay
**New Dependencies:** None (reuses Puppeteer/Playwright, SQLite)

---

## 1. Introduction / Overview
Phase 2 elevates the system from a static order-book snapshot tool to a dynamic, real-time High-Frequency Market Intelligence Engine. A new **Strategy Orchestration Layer** will sit *above* the current `MainOrchestrator`. 

This new layer introduces 3 mathematical P2P trading strategies, dynamic USDT-to-VES capital routing, strict commission tiering, and an ultra-fast 5-second liquidity velocity scanner restricted to Page 1. The goal is to detect aggressive liquidity injections (surges) or sudden drains (crashes) in Block Trades and Page 1, enabling the system to front-run market corrections by identifying the exact moment to execute direct sales (Taker) or place new ads (Maker).

---

## 2. Core New Features & Strategies

### Feature A: Dynamic Capital Routing
Instead of hardcoding a static VES capital, the system accepts `Capital (USDT)` and `Payment Method`.
1. **Conversion:** The system reads the current market BUY price (e.g., 1000 USDT * 643.78 VES/USDT = 643,780 VES).
2. **Grid Snapping:** It finds the nearest multiple of 50,000 VES (e.g., 600,000 VES).
3. **Filter Calculation:** 
   - Standard: `Grid VES / 20` (rounded down to nearest clean number, e.g., 16,666 -> 16,000 VES).
   - Volatile: `Grid VES / 8` (rounded down).
4. **Hard Rule:** The final VES minimum limit must **NEVER** be equivalent to less than 20 USDT.

### Feature B: Commission Tiers
Profit calculations must strictly account for Binance P2P fees:
- **Standard Unverified User:** 0.25% Maker fee on BUY ad + 0.25% Maker fee on SELL ad (Total 0.50%).
- **Direct Sell / Volatile Strategy:** 0.125% fee (assuming VIP/Promotional tier or Taker/Maker mix where Taker is 0% and Maker is 0.125%).

### Feature C: Ultra-Fast Velocity Scanner (5s Interval)
A new `FastScanAgent` will execute violent, 5-second interval scrapes of **ONLY Page 1**.
- **Metrics Tracked:** 
  1. Merchants disappearing from Page 1.
  2. USDT drained (decrease in `available_usdt` for existing merchants).
  3. New merchants entering Page 1 with fresh USDT.
- **Goal:** Calculate "True Liquidity Velocity" (how many USDT are leaving the first page every 5 seconds).

### Strategy 1: The Standard P2P Cycle (Maker/Maker)
- Requires initial USDT capital.
- Buys USDT via Maker ad (on BUY page), Sells USDT via Maker ad (on SELL page).
- Uses `Cap / 20` for SELL limits.
- Pays 0.25% + 0.25% in fees.

### Strategy 2: Direct Sell Gap (Taker/Maker)
- Requires **NO initial VES capital**, only USDT and a Payment Method.
- The system scans the BUY page (where others are buying USDT with VES) to find the highest priced ads.
- **Action:** We sell our USDT directly to them (Taker Sell = 0% fee usually, but calculated at 0.125% as per user rules).
- We extract their minimum VES limit, divide by 20, round down (Rule: >20 USDT).
- We then place our own BUY ad (on the SELL page) below that price to rebuy the USDT cheaper.

### Strategy 3: Volatile Crash Hunter (The 0.125% Strategy)
- Completely ignores the BUY page. Focuses 100% on the SELL page.
- **Trigger 1 (The Setup):** Detects a sudden, aggressive liquidity surge in Block Trades (Banesco/All-Payments) and a progressive surge in Normal Blocks. 
- **Trigger 2 (The Trap):** We calculate the ad price and limit using `Cap / 8` (rounded down). We place our BUY ad (on the SELL page).
- **Trigger 3 (The Execution):** We monitor the 5-second True Liquidity Velocity. We wait for:
  1. A sudden, sharp drop in Block Trade liquidity.
  2. Followed immediately by a reduction/drain in the 5-second standard liquidity on Page 1.
- **Conclusion:** The price is about to crash. We immediately execute multiple Direct Sales (Taker) against any high-priced ads that haven't adjusted their prices down yet.

---

## 3. New Architecture Overlay

The new architecture wraps the existing foundation:

```text
┌─────────────────────────────────────────────────────────────┐
│                 STRATEGY ORCHESTRATOR (v2)                  │
│  - Receives Capital (USDT) & Payment Method                 │
│  - Decides which of the 3 strategies to deploy              │
└──────┬───────────────────────┬──────────────────────────────┘
       │                       │
┌──────▼──────────────┐ ┌──────▼──────────────────────────────┐
│ MainOrchestrator    │ │ FastScanOrchestrator (Velocity)     │
│ (Existing v1)       │ │ - Runs every 5 seconds              │
│ - Full depth scans  │ │ - Scans Page 1 ONLY                 │
│ - Base market data  │ │ - Feeds VelocitySkill               │
└──────┬──────────────┘ └──────┬──────────────────────────────┘
       │                       │
┌──────▼───────────────────────▼──────────────────────────────┐
│                    NEW SKILLS LAYER                         │
│ ├─ ConversionSkill (USDT->VES Grid Math, /20, /8 rounding)  │
│ ├─ FeeSkill (0.25% vs 0.125% logic)                         │
│ ├─ VelocitySkill (Calculates 5s Page 1 Delta: Drained USDT) │
│ └─ StrategySkill (Signal logic for Crash Hunter & Direct)   │
└─────────────────────────────────────────────────────────────┘
```

---

## 4. SQLite Schema Updates (v2)

**Table: `velocity_metrics`**
Tracks the 5-second ultra-fast scans.
- `id` (PK)
- `timestamp`
- `payment_method`
- `usdt_drained` (Amount of USDT that disappeared in 5s)
- `ads_dropped` (Number of merchants that left Page 1)
- `ads_added` (Number of new merchants)

**Table: `strategy_signals`**
Logs the exact execution triggers for the 3 strategies.
- `id` (PK)
- `timestamp`
- `strategy_type` ('STANDARD', 'DIRECT_SELL', 'VOLATILE_CRASH')
- `action` ('CREATE_MAKER_AD', 'EXECUTE_TAKER_SELL')
- `target_price`
- `calculated_limit_ves`
- `expected_profit_pct`

---

## 5. Execution Flow (Next Steps)
1. Implement `ConversionSkill` and `FeeSkill` to handle the new mathematical foundations (Grid snapping, /20, /8, Min 20 USDT).
2. Implement the `FastScanAgent` capable of looping every 5 seconds without memory leaks.
3. Implement `VelocitySkill` to compare the current 5s snapshot against the previous one (identifying deltas in merchant arrays).
4. Implement the `StrategyOrchestrator` to tie the signals together.
5. Move to CDP (Customer Data Platform) and WhatsApp integration PRD.