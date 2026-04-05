const VelocitySkill = {
  /**
   * Compares an older snapshot of ads to a newer one (from Page 1) to determine liquidity velocity.
   * Computes top 5 inflows and outflows for the God Visualizer report.
   */
  calculateDelta: (oldAds, newAds) => {
    if (!oldAds || !newAds) return { usdt_drained: 0, usdt_added: 0, ads_dropped: 0, ads_added: 0, top5_outflow: [], top5_inflow: [], details: [] };

    let usdt_drained = 0;
    let usdt_added = 0;
    let ads_dropped = 0;
    let ads_added_count = 0;
    
    const outflows = []; // { name, amount }
    const inflows = [];  // { name, amount }
    const details = [];

    // Map old ads
    const oldMap = new Map();
    oldAds.forEach(ad => {
      oldMap.set(ad.merchant_name, ad.available_usdt);
    });

    // Map new ads and find inflows/drains
    const newMap = new Map();
    newAds.forEach(ad => {
      newMap.set(ad.merchant_name, ad.available_usdt);
      
      if (!oldMap.has(ad.merchant_name)) {
        // New merchant entered Page 1
        ads_added_count++;
        usdt_added += ad.available_usdt;
        inflows.push({ name: ad.merchant_name, amount: ad.available_usdt });
        details.push({ merchant: ad.merchant_name, event: 'ENTERED_PAGE_1', usdt: ad.available_usdt });
      } else {
        const oldUsdt = oldMap.get(ad.merchant_name);
        if (oldUsdt > ad.available_usdt) {
          // Drained
          const drain = oldUsdt - ad.available_usdt;
          usdt_drained += drain;
          outflows.push({ name: ad.merchant_name, amount: drain });
          details.push({ merchant: ad.merchant_name, event: 'DRAINED', usdt_lost: drain });
        } else if (oldUsdt < ad.available_usdt) {
          // Added liquidity
          const added = ad.available_usdt - oldUsdt;
          usdt_added += added;
          inflows.push({ name: ad.merchant_name, amount: added });
          details.push({ merchant: ad.merchant_name, event: 'ADDED_LIQUIDITY', usdt_added: added });
        }
      }
    });

    // Check who left Page 1
    oldMap.forEach((oldUsdt, merchant) => {
      if (!newMap.has(merchant)) {
        ads_dropped++;
        usdt_drained += oldUsdt; 
        outflows.push({ name: merchant, amount: oldUsdt });
        details.push({ merchant, event: 'LEFT_PAGE_1', usdt_lost: oldUsdt });
      }
    });

    // Sort to get Top 5
    const top5_outflow = outflows.sort((a, b) => b.amount - a.amount).slice(0, 5);
    const top5_inflow = inflows.sort((a, b) => b.amount - a.amount).slice(0, 5);

    return {
      usdt_drained: parseFloat(usdt_drained.toFixed(2)),
      usdt_added: parseFloat(usdt_added.toFixed(2)),
      ads_dropped,
      ads_added: ads_added_count,
      top5_outflow,
      top5_inflow,
      details
    };
  }
};

module.exports = VelocitySkill;