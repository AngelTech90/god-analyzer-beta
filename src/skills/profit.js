const ProfitSkill = {
  /**
   * Rounds capital down to the nearest multiple of 50,000 VES
   */
  roundCapital: (rawCapital) => {
    const gridStep = 50000;
    // Always round DOWN to nearest multiple (conservative)
    let roundedCapital = Math.floor(rawCapital / gridStep) * gridStep;
    
    // Minimum rounded capital is 50,000 VES
    if (roundedCapital < gridStep) {
      roundedCapital = gridStep;
    }
    
    return {
      raw_capital: rawCapital,
      rounded_capital: roundedCapital,
      grid_step: gridStep
    };
  },

  /**
   * Calculates what VES amount to type in the SELL filter based on capital split strategy
   */
  sellFilterAmount: (roundedCapital, splitFactor = 15) => {
    const rawFilter = roundedCapital / splitFactor;
    
    // Round down to nearest number ending in 3+ zeros (nearest 1,000)
    let sellFilterAmount = Math.floor(rawFilter / 1000) * 1000;
    
    // Minimum filter amount: 5,000 VES
    if (sellFilterAmount < 5000) {
      sellFilterAmount = 5000;
    }
    
    return {
      sell_filter_amount: sellFilterAmount,
      split_factor: splitFactor
    };
  },

  /**
   * Calculates expected profit given user capital, buy price, sell price, and target margin
   */
  compute: ({ buyAds, sellAds, roundedCapital, targetPct }) => {
    // We need best prices available
    // For a BUYER (we use the BUY page): We want the lowest price (min_price)
    // For a SELLER (we use the SELL page): We want the highest price (max_price)
    
    let buyPrice = Infinity;
    let sellPrice = -Infinity;

    if (buyAds && buyAds.length > 0) {
      buyAds.forEach(ad => {
        if (ad.price_ves && ad.price_ves > 0 && ad.price_ves < buyPrice) {
          buyPrice = ad.price_ves;
        }
      });
    }

    if (sellAds && sellAds.length > 0) {
      sellAds.forEach(ad => {
        if (ad.price_ves && ad.price_ves > 0 && ad.price_ves > sellPrice) {
          sellPrice = ad.price_ves;
        }
      });
    }

    // Default or fallback values
    if (buyPrice === Infinity) buyPrice = 0;
    if (sellPrice === -Infinity) sellPrice = 0;

    let spreadVes = 0;
    let profitVes = 0;
    let profitPct = 0;
    let isOpportunity = false;
    let capitalUsed = roundedCapital;

    if (buyPrice > 0 && sellPrice > 0) {
      // Usdt received from buying
      const usdtReceived = roundedCapital / buyPrice;
      // Ves recovered from selling
      const vesRecovered = usdtReceived * sellPrice;
      
      spreadVes = sellPrice - buyPrice;
      profitVes = vesRecovered - roundedCapital;
      profitPct = (profitVes / roundedCapital) * 100;
      
      // Target check
      if (profitPct >= targetPct) {
        isOpportunity = true;
      }
    }

    return {
      buy_price: parseFloat(buyPrice.toFixed(2)),
      sell_price: parseFloat(sellPrice.toFixed(2)),
      spread_ves: parseFloat(spreadVes.toFixed(2)),
      profit_ves: parseFloat(profitVes.toFixed(2)),
      profit_pct: parseFloat(profitPct.toFixed(4)),
      capital_used: capitalUsed,
      is_opportunity: isOpportunity
    };
  }
};

module.exports = ProfitSkill;