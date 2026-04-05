const fs = require('fs');
const path = require('path');
const NormalP2POrchestrator = require('./normalP2P');
const BlockTradeOrchestrator = require('./blockTrade');
const StorageSkill = require('../skills/storage');
const LiquiditySkill = require('../skills/liquidity');
const ProfitSkill = require('../skills/profit');
const LoggerSkill = require('../skills/logger');
const StrategyOrchestrator = require('./strategy');

class MainOrchestrator {
  constructor() {
    this.configPath = path.resolve(__dirname, '../../config/settings.json');
    this.config = null;
    this.cycleCount = 0;
    this.isRunning = false;
    this.lastCleanupDate = new Date().getDate(); // Track day for cleanup
  }

  loadConfig() {
    try {
      const raw = fs.readFileSync(this.configPath, 'utf-8');
      this.config = JSON.parse(raw);
      LoggerSkill.info('[MainOrchestrator] Config loaded successfully.');
    } catch (error) {
      LoggerSkill.error(`[MainOrchestrator] Failed to load config: ${error.message}`);
      process.exit(1);
    }
  }

  start() {
    this.loadConfig();
    StorageSkill.init(this.config.db_path || 'data/p2p_market.db');

    LoggerSkill.info(`[MainOrchestrator] Starting continuous market intelligence. Interval: ${this.config.scan_interval_seconds}s`);
    
    // Run first cycle immediately
    this.runCycle();

    // Schedule subsequent cycles
    setInterval(() => {
      if (!this.isRunning) {
        this.runCycle();
      } else {
        LoggerSkill.warn('[MainOrchestrator] Previous cycle still running. Skipping this interval to avoid overlap.');
      }
    }, this.config.scan_interval_seconds * 1000);
  }

  async runCycle() {
    this.isRunning = true;
    this.cycleCount++;
    const cycleStart = Date.now();
    const cycleTs = new Date().toISOString();
    
    // Database Cleanup Check (Run once a day)
    const currentDay = new Date().getDate();
    if (currentDay !== this.lastCleanupDate) {
      LoggerSkill.info('[MainOrchestrator] New day detected. Running daily database cleanup.');
      StorageSkill.cleanupOldData(7); // Keep 7 days of logs
      this.lastCleanupDate = currentDay;
    }

    LoggerSkill.info(`═══════════════════════════════════════════`);
    LoggerSkill.info(`CYCLE #${this.cycleCount} — ${cycleTs}`);
    LoggerSkill.info(`═══════════════════════════════════════════`);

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
      this.processResults(normalResults, cycleTs, 'NORMAL', blockResults);
      if (blockResults.length > 0) {
        this.processResults(blockResults, cycleTs, 'BLOCK', []);
      }

    } catch (error) {
      LoggerSkill.error(`[MainOrchestrator] Cycle failed: ${error.message}`);
    } finally {
      const cycleTime = Math.floor((Date.now() - cycleStart) / 1000);
      LoggerSkill.info(`Cycle time: ${cycleTime}s | Next in: ${this.config.scan_interval_seconds}s`);
      LoggerSkill.info(`═══════════════════════════════════════════`);
      this.isRunning = false;
    }
  }

  processResults(results, snapshot_ts, trade_type, blockResults) {
    const paymentMethods = this.config.payment_methods || [];
    const capitalRaw = this.config.capital_usdt || 1000;
    
    // LoggerSkill.info(`PAYMENT    SIDE   ADS   USDT       AVG PRICE`);
    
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
      LoggerSkill.info(`${pm.padEnd(10)} BUY    ${buyAds.length.toString().padEnd(5)} ${buyMetrics.total_usdt.toString().padEnd(10)} ${buyMetrics.avg_price}`);
      LoggerSkill.info(`${pm.padEnd(10)} SELL   ${sellAds.length.toString().padEnd(5)} ${sellMetrics.total_usdt.toString().padEnd(10)} ${sellMetrics.avg_price}`);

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

      LoggerSkill.info(`LIQUIDITY DIRECTION (${trade_type}): ${pm}  → ${directionObj.direction}  (Demand ${directionObj.demand_usdt} vs Offer ${directionObj.offer_usdt}, Diff: ${directionObj.imbalance_pct}%)`);

      // Run HFT Strategies (Only makes sense for NORMAL trades typically)
      if (trade_type === 'NORMAL') {
        const strategyOrchestrator = new StrategyOrchestrator(this.config);
        
        // Find best buy price for conversion math
        const currentBuyPrice = Math.min(...buyAds.map(a => a.price_ves).filter(p => p > 0));

        let blockBuyAds = [];
        let blockSellAds = [];
        if (blockResults && blockResults.length > 0) {
           const bBuyJobs = blockResults.filter(r => r.config && r.config.payment_method === pm && r.config.side === 'BUY');
           const bSellJobs = blockResults.filter(r => r.config && r.config.payment_method === pm && r.config.side === 'SELL');
           bBuyJobs.forEach(job => blockBuyAds.push(...(job.ads || [])));
           bSellJobs.forEach(job => blockSellAds.push(...(job.ads || [])));
        }

        strategyOrchestrator.evaluateMarket({
          buyAds,
          sellAds,
          blockBuyAds,
          blockSellAds,
          velocityMetrics: null, // Will be linked via FastScanAgent directly in future iteration
          currentBuyPrice
        });
      }
    });
  }
}

module.exports = MainOrchestrator;