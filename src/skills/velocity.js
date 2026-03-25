const VelocitySkill = {
  /**
   * Compares an older snapshot of ads to a newer one (from Page 1) to determine liquidity velocity.
   * Helps detect how fast USDT is draining and which merchants left the page.
   */
  calculateDelta: (oldAds, newAds) => {
    if (!oldAds || !newAds) return { usdt_drained: 0, ads_dropped: 0, ads_added: 0, details: [] };

    let usdt_drained = 0;
    let ads_dropped = 0;
    let ads_added = 0;
    const details = [];

    // Map old ads for quick lookup
    const oldMap = new Map();
    oldAds.forEach(ad => {
      oldMap.set(ad.merchant_name, ad.available_usdt);
    });

    // Map new ads
    const newMap = new Map();
    newAds.forEach(ad => {
      newMap.set(ad.merchant_name, ad.available_usdt);
      
      if (!oldMap.has(ad.merchant_name)) {
        // Merchant is brand new on Page 1
        ads_added++;
        details.push({ merchant: ad.merchant_name, event: 'ENTERED_PAGE_1', usdt: ad.available_usdt });
      } else {
        // Merchant exists in both, check for drained USDT
        const oldUsdt = oldMap.get(ad.merchant_name);
        if (oldUsdt > ad.available_usdt) {
          const drain = oldUsdt - ad.available_usdt;
          usdt_drained += drain;
          details.push({ merchant: ad.merchant_name, event: 'DRAINED', usdt_lost: drain });
        }
      }
    });

    // Check who left Page 1
    oldMap.forEach((oldUsdt, merchant) => {
      if (!newMap.has(merchant)) {
        // Merchant disappeared from Page 1 (could have sold out or changed price)
        ads_dropped++;
        usdt_drained += oldUsdt; // Assuming their entire liquidity was taken or removed
        details.push({ merchant, event: 'LEFT_PAGE_1', usdt_lost: oldUsdt });
      }
    });

    return {
      usdt_drained: parseFloat(usdt_drained.toFixed(2)),
      ads_dropped,
      ads_added,
      details
    };
  }
};

module.exports = VelocitySkill;