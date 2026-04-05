const FeeSkill = {
  /**
   * Calculates profit considering the 0.50% standard maker/maker fee.
   * Buy fee: 0.25%, Sell fee: 0.25%
   */
  standardProfit: (buyPrice, sellPrice, usdtCapital) => {
    // We START by selling USDT for VES. Fee is taken in USDT (0.25%)
    const usdtSold = usdtCapital;
    const usdtAfterSellFee = usdtSold * (1 - 0.0025); // 0.25%
    const vesGained = usdtAfterSellFee * sellPrice;

    // Then we BUY USDT back with the VES gained. Fee is taken in USDT (0.25%)
    const usdtBought = vesGained / buyPrice;
    const usdtAfterBuyFee = usdtBought * (1 - 0.0025); // 0.25%

    const netProfitUsdt = usdtAfterBuyFee - usdtCapital;
    const netProfitPct = (netProfitUsdt / usdtCapital) * 100;

    return {
      buy_price: buyPrice,
      sell_price: sellPrice,
      net_profit_usdt: parseFloat(netProfitUsdt.toFixed(2)),
      net_profit_pct: parseFloat(netProfitPct.toFixed(4))
    };
  },

  /**
   * Calculates profit for Direct Sell or Volatile Strategy.
   * Taker Sell (0% fee), Maker Buy (0.125% fee usually, but let's use 0.25% for safety as Maker).
   */
  volatileProfit: (buyPrice, sellPrice, usdtCapital) => {
    // Taker SELL of USDT (0% fee, or negligible for Taker in VES pair)
    const vesGained = usdtCapital * sellPrice;
    
    // Maker BUY to recover USDT (0.25% fee)
    const usdtBought = vesGained / buyPrice;
    const usdtAfterBuyFee = usdtBought * (1 - 0.0025);

    const netProfitUsdt = usdtAfterBuyFee - usdtCapital;
    const netProfitPct = (netProfitUsdt / usdtCapital) * 100;

    return {
      buy_price: buyPrice,
      sell_price: sellPrice,
      net_profit_usdt: parseFloat(netProfitUsdt.toFixed(2)),
      net_profit_pct: parseFloat(netProfitPct.toFixed(4))
    };
  },

  /**
   * El algoritmo de "La Regla del Polvo" (Dust Rule) o Volumen Real
   * Evita inventar precios basándose en anuncios con capital insuficiente.
   */
  getReferenceAd: (ads, usdtCapital) => {
    if (!ads || ads.length === 0) return null;
    if (ads.length < 4) return ads[0];

    const threshold = usdtCapital * 0.25;

    let dustInFirst3 = 0;
    for (let i = 0; i < 3; i++) {
      if (ads[i].available_usdt < threshold) dustInFirst3++;
    }

    if (dustInFirst3 >= 3) {
      if (ads.length >= 4) return ads[3]; // Cuarto anuncio
      return ads[ads.length - 1];
    }

    let dustInFirst5 = 0;
    const limit5 = Math.min(5, ads.length);
    for (let i = 0; i < limit5; i++) {
      if (ads[i].available_usdt < threshold) dustInFirst5++;
    }

    if (dustInFirst5 >= 3) {
      if (ads.length >= 6) return ads[5]; // Sexto anuncio
      return ads[ads.length - 1];
    }

    return ads[0];
  }
};

module.exports = FeeSkill;