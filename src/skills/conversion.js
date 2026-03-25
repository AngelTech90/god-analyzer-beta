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
   * Calculates the Standard Cycle SELL limit (Cap / 20)
   * Enforces the hard rule: never below the equivalent of 20 USDT in VES.
   */
  calculateStandardLimit: (snappedVes, buyPriceVes) => {
    let limit = Math.floor((snappedVes / 20) / 1000) * 1000; // Round to thousands
    const minRequiredVes = Math.ceil(20 * buyPriceVes);
    
    if (limit < minRequiredVes) {
      limit = minRequiredVes;
    }
    return limit;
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