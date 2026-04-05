const LoggerSkill = require("../skills/logger");
const pLimit = require('p-limit');
const ScanAgent = require('../agents/scanAgent');

class BlockTradeOrchestrator {
  constructor(config) {
    this.config = config;
  }

  async run() {
    LoggerSkill.info('[BlockTradeOrchestrator] Starting cycle...');
    const limit = pLimit(this.config.concurrency || 4);

    const jobs = [];
    const paymentMethods = this.config.payment_methods || [];
    const maxPages = this.config.max_pages || 5;

    // Create job list
    paymentMethods.forEach(pm => {
      ['BUY', 'SELL'].forEach(side => {
        let url = '';
        if (side === 'BUY') {
          // Block Trade BUY
          url = `https://p2p.binance.com/en/trade/blockTrade/buy?fiat=VES&payment=${pm}&asset=USDT`;
        } else {
          // Block Trade SELL
          url = `https://p2p.binance.com/en/trade/blockTrade/sell?fiat=VES&payment=${pm}&asset=USDT`;
        }

        jobs.push(limit(() => new ScanAgent({
          url,
          payment_method: pm,
          side,
          trade_type: 'BLOCK',
          merchant_filter: 'N/A', // No merchant filter on block trades
          ves_amount: null,       // Usually no amount filter UI for block trades
          max_pages: maxPages
        }).execute()));
      });
    });

    // Execute all concurrently with limit
    const startTime = Date.now();
    const results = await Promise.all(jobs);
    const duration = (Date.now() - startTime) / 1000;

    LoggerSkill.info(`[BlockTradeOrchestrator] Cycle completed in ${duration}s. Total Jobs: ${results.length}`);
    return results;
  }
}

module.exports = BlockTradeOrchestrator;