const ProfitSkill = {
  roundCapital: (rawCapital) => {
    const gridStep = 50000;
    let roundedCapital = Math.floor(rawCapital / gridStep) * gridStep;
    if (roundedCapital < gridStep) {
      roundedCapital = gridStep;
    }
    return {
      raw_capital: rawCapital,
      rounded_capital: roundedCapital,
      grid_step: gridStep
    };
  },

  sellFilterAmount: (roundedCapital, splitFactor = 15) => {
    const rawFilter = roundedCapital / splitFactor;
    let sellFilterAmount = Math.floor(rawFilter / 1000) * 1000;
    if (sellFilterAmount < 5000) {
      sellFilterAmount = 5000;
    }
    return {
      sell_filter_amount: sellFilterAmount,
      split_factor: splitFactor
    };
  },

  compute: ({ buyAds, sellAds, roundedCapital, targetPct }) => {
    // SELLER (Maker): We place a SELL ad on the BUY page. Takers buy from us. We offer lowest price.
    let makerSellPrice = Infinity;

    // BUYER (Maker): We place a BUY ad on the SELL page. Takers sell to us. We offer highest price.
    let makerBuyPrice = -Infinity;

    if (buyAds && buyAds.length > 0) {
      buyAds.forEach(ad => {
        if (ad.price_ves && ad.price_ves > 0 && ad.price_ves < makerSellPrice) {
          makerSellPrice = ad.price_ves;
        }
      });
    }

    if (sellAds && sellAds.length > 0) {
      sellAds.forEach(ad => {
        if (ad.price_ves && ad.price_ves > 0 && ad.price_ves > makerBuyPrice) {
          makerBuyPrice = ad.price_ves;
        }
      });
    }

    if (makerSellPrice === Infinity) makerSellPrice = 0;
    if (makerBuyPrice === -Infinity) makerBuyPrice = 0;

    let spreadVes = 0;
    let profitVes = 0;
    let profitPct = 0;
    let isOpportunity = false;
    let capitalUsed = roundedCapital;

    if (makerSellPrice > 0 && makerBuyPrice > 0) {
      // 1. We buy USDT on the SELL page. Binance charges 0.25% fee to Makers.
      const rawUsdtReceived = roundedCapital / makerBuyPrice;
      const usdtAfterFee = rawUsdtReceived * (1 - 0.0025);
      
      // 2. We sell that USDT on the BUY page. Binance charges 0.25% fee.
      const rawVesRecovered = usdtAfterFee * makerSellPrice;
      const finalVesRecovered = rawVesRecovered * (1 - 0.0025);
      
      spreadVes = makerSellPrice - makerBuyPrice;
      profitVes = finalVesRecovered - roundedCapital;
      profitPct = (profitVes / roundedCapital) * 100;
      
      if (profitPct >= targetPct) {
        isOpportunity = true;
      }
    }

    return {
      buy_price: parseFloat(makerBuyPrice.toFixed(2)),
      sell_price: parseFloat(makerSellPrice.toFixed(2)),
      spread_ves: parseFloat(spreadVes.toFixed(2)),
      profit_ves: parseFloat(profitVes.toFixed(2)),
      profit_pct: parseFloat(profitPct.toFixed(4)),
      capital_used: capitalUsed,
      is_opportunity: isOpportunity
    };
  }
};

module.exports = ProfitSkill;
