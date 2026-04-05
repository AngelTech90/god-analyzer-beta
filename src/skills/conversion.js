const ConversionSkill = {
  /**
   * Converts capital in USDT to VES using the current best BUY price.
   */
  convertUsdtToVes: (capitalUsdt, buyPriceVes) => {
    return capitalUsdt * buyPriceVes;
  },

  /**
   * Snaps a raw VES value to the nearest lower 50k multiple.
   */
  snapToGrid50k: (rawVes) => {
    return Math.floor(rawVes / 50000) * 50000;
  },

  /**
   * Calculates the Standard Cycle SELL limit (Cap / splitFactor)
   * The slice is rounded down to thousands (e.g. 13560 -> 13000).
   * Enforces the hard rule: never below the equivalent of 20 USDT in VES.
   */
  calculateStandardLimit: (snappedVes, buyPriceVes, splitFactor = 20) => {
    let limit = Math.floor((snappedVes / splitFactor) / 1000) * 1000; // Round to thousands
    const minRequiredVes = Math.ceil(20 * buyPriceVes);
    
    if (limit < minRequiredVes) {
      limit = minRequiredVes;
    }
    return limit;
  },

  /**
   * Normalizes an opponent's minimum USDT limit to the nearest 100 USDT downwards
   * (e.g. 3941 USDT -> 3900 USDT).
   */
  normalizeUsdtLimit: (rawUsdt) => {
    return Math.floor(rawUsdt / 100) * 100;
  },

  /**
   * Calculates the Volatile Strategy SELL limit (Cap / 8)
   */
  calculateVolatileLimit: (snappedVes, buyPriceVes) => {
    let limit = Math.floor((snappedVes / 8) / 1000) * 1000;
    const minRequiredVes = Math.ceil(20 * buyPriceVes);

    if (limit < minRequiredVes) {
      limit = minRequiredVes;
    }
    return limit;
  }
};

module.exports = ConversionSkill;