const ConversionSkill = require('../skills/conversion');
const FeeSkill = require('../skills/fee');
const StorageSkill = require('../skills/storage');
const LoggerSkill = require('../skills/logger');

class StrategyOrchestrator {
  constructor(config) {
    this.config = config; // { capital_usdt, payment_method, ... }
    this.isVolatileMode = false;
  }

  /**
   * Main evaluation loop. In a real environment, this receives fresh data 
   * from the MainOrchestrator and FastScanAgent every few seconds.
   */
  evaluateMarket(marketData) {
    const { buyAds, sellAds, blockBuyAds, blockSellAds, velocityMetrics, currentBuyPrice } = marketData;

    LoggerSkill.info(`[StrategyOrchestrator] Evaluating market for ${this.config.payment_method} | Capital: ${this.config.capital_usdt} USDT`);

    // 1. Evaluate Standard Cycle
    this.evaluateStandardCycle(buyAds, sellAds, currentBuyPrice);

    // 2. Evaluate Direct Sell Gap (No VES capital needed)
    this.evaluateDirectSellGap(buyAds, sellAds);

    // 3. Evaluate Volatile Crash Hunter
    this.evaluateVolatileCrash(sellAds, blockBuyAds, velocityMetrics, currentBuyPrice);
  }

  evaluateStandardCycle(buyAds, sellAds, currentBuyPrice) {
    // 1. Convert USDT to VES and snap to 50k grid
    const rawVes = ConversionSkill.convertUsdtToVes(this.config.capital_usdt, currentBuyPrice);
    const snappedVes = ConversionSkill.snapToGrid50k(rawVes);
    
    // 2. Calculate SELL limit (Cap / 20)
    const sellLimit = ConversionSkill.calculateStandardLimit(snappedVes, currentBuyPrice);

    // 3. Find best prices matching our calculated limits
    // Buy page = we are buying USDT from them. We want the lowest price.
    const bestBuy = buyAds.find(ad => ad.max_limit_ves >= snappedVes);
    // Sell page = we are selling USDT to them. We want the highest price.
    const bestSell = sellAds.find(ad => ad.max_limit_ves >= sellLimit);

    if (bestBuy && bestSell) {
      // 4. Calculate Profit (0.25% maker + 0.25% maker)
      const profit = FeeSkill.standardProfit(bestBuy.price_ves, bestSell.price_ves, this.config.capital_usdt);

      if (profit.net_profit_pct > 0) {
        LoggerSkill.signal(`[STANDARD] Cycle! Expected Profit: ${profit.net_profit_pct}%`);
        StorageSkill.insertStrategySignal({
          timestamp: new Date().toISOString(),
          strategy_type: 'STANDARD',
          action: 'CREATE_MAKER_ADS',
          target_price: bestSell.price_ves,
          calculated_limit_ves: sellLimit,
          expected_profit_pct: profit.net_profit_pct
        });
      }
    }
  }

  evaluateDirectSellGap(buyAds, sellAds) {
    // We look for the absolute highest price on the BUY page (where users buy USDT with VES)
    // We will TAKER SELL to them, so we want the highest bid.
    if (!buyAds || buyAds.length === 0) return;

    const highestBidAd = buyAds.reduce((prev, current) => (prev.price_ves > current.price_ves) ? prev : current);

    // Minimum limit of the target ad
    const targetMinLimit = highestBidAd.min_limit_ves;

    // Calculate our own limit to buy back (Cap / 20)
    // Rule: Never below 20 USDT equivalent
    const ourBuyBackLimit = ConversionSkill.calculateStandardLimit(targetMinLimit, highestBidAd.price_ves);

    // Find the cheapest ad on the SELL page to undercut
    const lowestOfferAd = sellAds.reduce((prev, current) => (prev.price_ves < current.price_ves) ? prev : current);

    // We will place a MAKER BUY ad slightly below the lowest offer, or just calculate theoretical gap
    const ourBuyBackPrice = lowestOfferAd.price_ves - 0.01;

    // Calculate Profit (Taker Sell 0% + Maker Buy 0.125%)
    // Assuming capital is equivalent to the target's min limit in USDT
    const theoreticalUsdt = targetMinLimit / highestBidAd.price_ves;
    const profit = FeeSkill.volatileProfit(ourBuyBackPrice, highestBidAd.price_ves, theoreticalUsdt);

    if (profit.net_profit_pct > 0.3) { // Threshold for direct sell
      LoggerSkill.signal(`[DIRECT_SELL] Gap found! Sell @ ${highestBidAd.price_ves} | Buy back @ ${ourBuyBackPrice}. Expected Profit: ${profit.net_profit_pct}%`);
      StorageSkill.insertStrategySignal({
        timestamp: new Date().toISOString(),
        strategy_type: 'DIRECT_SELL',
        action: 'EXECUTE_TAKER_SELL',
        target_price: highestBidAd.price_ves,
        calculated_limit_ves: ourBuyBackLimit,
        expected_profit_pct: profit.net_profit_pct
      });
    }
  }

  evaluateVolatileCrash(sellAds, blockBuyAds, velocityMetrics, currentBuyPrice) {
    // 1. Detect Surge Setup
    // If block trades have huge liquidity, we enter Volatile Mode
    const blockLiquidity = blockBuyAds.reduce((sum, ad) => sum + ad.available_usdt, 0);
    if (blockLiquidity > 50000 && !this.isVolatileMode) {
      LoggerSkill.warn(`[Strategy: VOLATILE] Massive block liquidity detected (${blockLiquidity} USDT). Entering VOLATILE MODE.`);
      this.isVolatileMode = true;
    }

    if (!this.isVolatileMode) return;

    // 2. The Trap: Calculate limits (Cap / 8)
    const rawVes = ConversionSkill.convertUsdtToVes(this.config.capital_usdt, currentBuyPrice);
    const snappedVes = ConversionSkill.snapToGrid50k(rawVes);
    const volatileLimit = ConversionSkill.calculateVolatileLimit(snappedVes, currentBuyPrice);

    // 3. The Execution: Monitor 5s Velocity for sudden drops
    // If velocityMetrics show high 'usdt_drained' (e.g., > 5000 USDT in 5s)
    if (velocityMetrics && velocityMetrics.usdt_drained > 5000) {
      LoggerSkill.signal(`[VOLATILE] 🚨 CRASH SIGNAL! ${velocityMetrics.usdt_drained} USDT drained in 5s! Executing TAKER SELL dump!`);
      
      StorageSkill.insertStrategySignal({
        timestamp: new Date().toISOString(),
        strategy_type: 'VOLATILE_CRASH',
        action: 'EXECUTE_TAKER_SELL_DUMP',
        target_price: currentBuyPrice, // Sell at market before it drops
        calculated_limit_ves: volatileLimit,
        expected_profit_pct: null // Front-running, profit is avoiding loss + rebuying at bottom
      });

      // Reset mode after firing
      this.isVolatileMode = false;
    }
  }
}

module.exports = StrategyOrchestrator;