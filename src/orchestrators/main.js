const fs = require('fs');
const path = require('path');
const NormalP2POrchestrator = require('./normalP2P');
const BlockTradeOrchestrator = require('./blockTrade');
const StorageSkill = require('../skills/storage');
const LiquiditySkill = require('../skills/liquidity');
const ProfitSkill = require('../skills/profit');

class MainOrchestrator {
  constructor() {
    this.configPath = path.resolve(__dirname, '../../config/settings.json');
    this.config = null;
    this.cycleCount = 0;
    this.isRunning = false;
  }

  loadConfig() {
    try {
      const raw = fs.readFileSync(this.configPath, 'utf-8');
      this.config = JSON.parse(raw);
      console.log('[MainOrchestrator] Config loaded successfully.');
    } catch (error) {
      console.error('[MainOrchestrator] Failed to load config:', error.message);
      process.exit(1);
    }
  }

  start() {
    this.loadConfig();
    StorageSkill.init(this.config.db_path || 'data/p2p_market.db');

    console.log(`[MainOrchestrator] Starting continuous market intelligence. Interval: ${this.config.scan_interval_seconds}s`);
    
    // Run first cycle immediately
    this.runCycle();

    // Schedule subsequent cycles
    setInterval(() => {
      if (!this.isRunning) {
        this.runCycle();
      } else {
        console.warn('[MainOrchestrator] Previous cycle still running. Skipping this interval to avoid overlap.');
      }
    }, this.config.scan_interval_seconds * 1000);
  }

  async runCycle() {
    this.isRunning = true;
    this.cycleCount++;
    const cycleStart = Date.now();
    const cycleTs = new Date().toISOString();
    
    console.log(`\n═══════════════════════════════════════════`);
    console.log(`CYCLE #${this.cycleCount} — ${cycleTs}`);
    console.log(`═══════════════════════════════════════════`);

    try {
      // 1. Dispatch Normal P2P
      const normalOrch = new NormalP2POrchestrator(this.config);
      const normalResults = await normalOrch.run();

      // 2. Dispatch Block Trades (if enabled)
      let blockResults = [];
      if (this.config.include_block_trades) {
        const blockOrch = new BlockTradeOrchestrator(this.config);
        blockResults = await blockOrch.run();
      }

      // 3. Aggregate results & Compute Signals
      this.processResults(normalResults, cycleTs, 'NORMAL');
      if (blockResults.length > 0) {
        this.processResults(blockResults, cycleTs, 'BLOCK');
      }

    } catch (error) {
      console.error('[MainOrchestrator] Cycle failed:', error.message);
    } finally {
      const cycleTime = Math.floor((Date.now() - cycleStart) / 1000);
      console.log(`\nCycle time: ${cycleTime}s | Next in: ${this.config.scan_interval_seconds}s`);
      console.log(`═══════════════════════════════════════════\n`);
      this.isRunning = false;
    }
  }

  processResults(results, snapshot_ts, trade_type) {
    const paymentMethods = this.config.payment_methods || [];
    const capitalRaw = this.config.capital_ves || 250000;
    const targetPct = this.config.profit_target_pct || 0.5;

    console.log(`\nPAYMENT    SIDE   ADS   USDT       AVG PRICE`);
    
    paymentMethods.forEach(pm => {
      // Find results for this payment method
      const buyJobs = results.filter(r => r.config && r.config.payment_method === pm && r.config.side === 'BUY');
      const sellJobs = results.filter(r => r.config && r.config.payment_method === pm && r.config.side === 'SELL');

      // Aggregate BUY
      let buyAds = [];
      buyJobs.forEach(job => buyAds.push(...(job.ads || [])));
      const buyMetrics = LiquiditySkill.compute(buyAds);

      // Aggregate SELL
      let sellAds = [];
      sellJobs.forEach(job => sellAds.push(...(job.ads || [])));
      const sellMetrics = LiquiditySkill.compute(sellAds);

      // Print table rows
      console.log(`${pm.padEnd(10)} BUY    ${buyAds.length.toString().padEnd(5)} ${buyMetrics.total_usdt.toString().padEnd(10)} ${buyMetrics.avg_price}`);
      console.log(`${pm.padEnd(10)} SELL   ${sellAds.length.toString().padEnd(5)} ${sellMetrics.total_usdt.toString().padEnd(10)} ${sellMetrics.avg_price}`);

      // Compute Direction
      const directionObj = LiquiditySkill.direction(buyMetrics, sellMetrics);
      
      // Store Liquidity
      StorageSkill.insertLiquidity({
        snapshot_ts,
        payment_method: pm,
        trade_type,
        offer_usdt: directionObj.offer_usdt,
        demand_usdt: directionObj.demand_usdt,
        direction: directionObj.direction,
        imbalance_pct: directionObj.imbalance_pct
      });

      console.log(`\nLIQUIDITY DIRECTION (${trade_type}):`);
      console.log(`${pm}  → ${directionObj.direction}  (Demand ${directionObj.demand_usdt} vs Offer ${directionObj.offer_usdt}, Diff: ${directionObj.imbalance_pct}%)`);

      // Compute Profit Signal (Only makes sense for NORMAL trades typically)
      if (trade_type === 'NORMAL') {
        const { rounded_capital } = ProfitSkill.roundCapital(capitalRaw);
        const signal = ProfitSkill.compute({
          buyAds,
          sellAds,
          roundedCapital: rounded_capital,
          targetPct
        });

        // Store Profit Signal
        StorageSkill.insertProfitSignal({
          snapshot_ts,
          payment_method: pm,
          capital_ves: rounded_capital,
          buy_price: signal.buy_price,
          sell_price: signal.sell_price,
          spread_ves: signal.spread_ves,
          profit_ves: signal.profit_ves,
          profit_pct: signal.profit_pct,
          is_opportunity: signal.is_opportunity
        });

        console.log(`\nPROFIT SIGNAL (capital: ${rounded_capital} VES):`);
        console.log(`Buy @ ${signal.buy_price} | Sell @ ${signal.sell_price} | Spread: ${signal.spread_ves}`);
        const oppText = signal.is_opportunity ? `← OPPORTUNITY FOUND (>= ${targetPct}%)` : `← BELOW TARGET (${targetPct}%)`;
        console.log(`Profit: ${signal.profit_ves} VES (${signal.profit_pct}%) ${oppText}`);
      }
    });
  }
}

module.exports = MainOrchestrator;