const FeeSkill = {
  /**
   * Calculates profit considering the 0.50% standard maker/maker fee.
   * Buy fee: 0.25%, Sell fee: 0.25%
   */
  standardProfit: (buyPrice, sellPrice, usdtCapital) => {
    // 1. You buy USDT with VES (Maker ad on BUY page). Fee is taken in USDT.
    const usdtBought = usdtCapital;
    const usdtAfterFee = usdtBought * (1 - 0.0025); // 0.25% fee

    // 2. You sell USDT for VES (Maker ad on SELL page). Fee is taken in USDT or VES.
    const vesRecovered = usdtAfterFee * sellPrice;
    const vesAfterSellFee = vesRecovered * (1 - 0.0025); // 0.25% fee

    const vesSpent = usdtCapital * buyPrice;
    const netProfitVes = vesAfterSellFee - vesSpent;
    const netProfitPct = (netProfitVes / vesSpent) * 100;

    return {
      buy_price: buyPrice,
      sell_price: sellPrice,
      net_profit_ves: parseFloat(netProfitVes.toFixed(2)),
      net_profit_pct: parseFloat(netProfitPct.toFixed(4))
    };
  },

  /**
   * Calculates profit for Direct Sell or Volatile Strategy.
   * 0.125% total maker fee.
   */
  volatileProfit: (buyPrice, sellPrice, usdtCapital) => {
    // We are taker selling to an existing BUY ad (0% fee usually)
    // Then we are maker buying the USDT back (0.125% fee)
    // For simplicity per PRD, apply a flat 0.125% fee to the cycle.
    
    const usdtBought = usdtCapital;
    const usdtAfterFee = usdtBought * (1 - 0.00125); // 0.125% fee

    const vesRecovered = usdtAfterFee * sellPrice;
    const vesSpent = usdtCapital * buyPrice;
    
    const netProfitVes = vesRecovered - vesSpent;
    const netProfitPct = (netProfitVes / vesSpent) * 100;

    return {
      buy_price: buyPrice,
      sell_price: sellPrice,
      net_profit_ves: parseFloat(netProfitVes.toFixed(2)),
      net_profit_pct: parseFloat(netProfitPct.toFixed(4))
    };
  }
};

module.exports = FeeSkill;