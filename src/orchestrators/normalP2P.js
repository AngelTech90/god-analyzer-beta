const LoggerSkill = require("../skills/logger");
const pLimit = require('p-limit');
const ScanAgent = require('../agents/scanAgent');

class NormalP2POrchestrator {
  constructor(config) {
    this.config = config;
  }

  async run() {
    LoggerSkill.info('[NormalP2POrchestrator] Starting cycle...');
    const limit = pLimit(this.config.concurrency || 4);

    const jobs = [];
    const paymentMethods = this.config.payment_methods || [];
    const maxPages = this.config.max_pages || 5;

    // Filters per side
    // SELL side uses the sellFilterAmount. BUY side uses rounded capital directly.
    const ProfitSkill = require('../skills/profit');
    const { rounded_capital } = ProfitSkill.roundCapital(this.config.capital_ves);
    const { sell_filter_amount } = ProfitSkill.sellFilterAmount(rounded_capital, this.config.split_factor);

    // Create job list
    paymentMethods.forEach(pm => {
      ['BUY', 'SELL'].forEach(side => {
        
        let url = '';
        if (side === 'BUY') {
          // Normal + Verified (BUY)
          url = `https://p2p.binance.com/en/trade/${pm}/USDT?fiat=VES`;
        } else {
          // Normal + Verified (SELL)
          url = `https://p2p.binance.com/en/trade/sell/USDT?fiat=VES&payment=${pm}`;
        }

        const baseJob = {
          url,
          payment_method: pm,
          side,
          trade_type: 'NORMAL',
          max_pages: maxPages,
          ves_amount: side === 'BUY' ? rounded_capital : sell_filter_amount
        };

        if (this.config.include_verified_scan) {
          jobs.push(limit(() => new ScanAgent({ ...baseJob, merchant_filter: 'VERIFIED' }).execute()));
        }

        if (this.config.include_unverified_scan) {
          jobs.push(limit(() => new ScanAgent({ ...baseJob, merchant_filter: 'ALL' }).execute()));
        }
      });
    });

    // Execute all concurrently with limit
    const startTime = Date.now();
    const results = await Promise.all(jobs);
    const duration = (Date.now() - startTime) / 1000;

    LoggerSkill.info(`[NormalP2POrchestrator] Cycle completed in ${duration}s. Total Jobs: ${results.length}`);
    return results;
  }
}

module.exports = NormalP2POrchestrator;