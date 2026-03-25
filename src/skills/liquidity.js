const LiquiditySkill = {
  /**
   * Computes total USDT liquidity, average price, min, and max price from an array of ads
   */
  compute: (ads) => {
    if (!ads || ads.length === 0) {
      return { total_usdt: 0, ad_count: 0, avg_price: 0, min_price: 0, max_price: 0, valid: false };
    }

    let total_usdt = 0;
    let sum_price_weight = 0; // for weighted average if we wanted, but we'll do simple average or volume-weighted
    
    // We'll calculate min/max and simple average
    let min_price = Infinity;
    let max_price = -Infinity;
    let valid_prices = 0;
    let sum_prices = 0;

    ads.forEach(ad => {
      if (ad.available_usdt && !isNaN(ad.available_usdt)) {
        total_usdt += ad.available_usdt;
      }
      
      if (ad.price_ves && !isNaN(ad.price_ves) && ad.price_ves > 0) {
        if (ad.price_ves < min_price) min_price = ad.price_ves;
        if (ad.price_ves > max_price) max_price = ad.price_ves;
        sum_prices += ad.price_ves;
        valid_prices++;
      }
    });

    const avg_price = valid_prices > 0 ? sum_prices / valid_prices : 0;
    
    // Cleanup infinites if all prices were invalid
    if (min_price === Infinity) min_price = 0;
    if (max_price === -Infinity) max_price = 0;

    return {
      total_usdt: parseFloat(total_usdt.toFixed(2)),
      ad_count: ads.length,
      avg_price: parseFloat(avg_price.toFixed(2)),
      min_price: parseFloat(min_price.toFixed(2)),
      max_price: parseFloat(max_price.toFixed(2)),
      valid: true
    };
  },

  /**
   * Infers market direction (BULLISH, BEARISH, NEUTRAL) based on liquidity imbalance
   */
  direction: (buyMetrics, sellMetrics) => {
    const offer_usdt = buyMetrics.total_usdt || 0;
    const demand_usdt = sellMetrics.total_usdt || 0;

    // Prevent division by zero
    if (offer_usdt === 0 && demand_usdt === 0) {
      return { direction: 'NEUTRAL', offer_usdt, demand_usdt, imbalance_pct: 0 };
    }

    const max_liquidity = Math.max(offer_usdt, demand_usdt);
    const difference = Math.abs(offer_usdt - demand_usdt);
    
    // Imbalance formula: diff / max * 100
    const imbalance_pct = (difference / max_liquidity) * 100;

    let dir = 'NEUTRAL';
    
    // If imbalance is less than 10%, it's effectively neutral
    if (imbalance_pct > 10) {
      if (demand_usdt > offer_usdt) {
        // Surplus demand -> Buyers outweigh sellers -> Upward pressure
        dir = 'BULLISH';
      } else {
        // Surplus supply -> Sellers outweigh buyers -> Downward pressure
        dir = 'BEARISH';
      }
    }

    return {
      direction: dir,
      offer_usdt,
      demand_usdt,
      imbalance_pct: parseFloat(imbalance_pct.toFixed(2))
    };
  }
};

module.exports = LiquiditySkill;