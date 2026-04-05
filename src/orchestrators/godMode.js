const fs = require('fs');
const path = require('path');
const pLimit = require('p-limit');
const StorageSkill = require('../skills/storage');
const LoggerSkill = require('../skills/logger');
const WhatsappSkill = require('../skills/whatsapp');
const BrowserSkill = require('../skills/browser');
const NavigateSkill = require('../skills/navigate');
const FilterSkill = require('../skills/filter');
const ScrapeSkill = require('../skills/scrape');
const LiquiditySkill = require('../skills/liquidity');
const FeeSkill = require('../skills/fee');
const ConversionSkill = require('../skills/conversion');
const VelocitySkill = require('../skills/velocity');
const ScanAgent = require('../agents/scanAgent');

class GodModeOrchestrator {
  constructor() {
    this.configPath = path.resolve(__dirname, '../../config/settings.json');
    this.config = JSON.parse(fs.readFileSync(this.configPath, 'utf-8'));
    StorageSkill.init(this.config.db_path || 'data/p2p_market.db');
    
    // Mapeo de Nombres de WhatsApp según el banco y el tipo de trade
    this.groupsMap = {
      'NORMAL_Banesco': 'Operativa P2P Banesco 👑',
      'NORMAL_Mercantil': 'Operativa P2P Mercantil 🟠',
      'NORMAL_Provincial': 'Operativa P2P Provincial 🔵',
      'NORMAL_Bancamiga': 'Operativa P2P Bancamiga 🟢',
      'BLOCK_Banesco': 'Actividad bloques Banesco 🟨💎',
      'BLOCK_all-payments': 'Actividad bloques BDV 🟨💎' // El usuario pidió que all-payments se asigne a BDV
    };

    // Targets to scan
    this.targets = [
      { method: 'Banesco', type: 'NORMAL' },
      { method: 'Mercantil', type: 'NORMAL' },
      { method: 'Provincial', type: 'NORMAL' },
      { method: 'Bancamiga', type: 'NORMAL' },
      { method: 'Banesco', type: 'BLOCK' },
      { method: 'all-payments', type: 'BLOCK' }
    ];

    this.baselineLiquidity = {}; // To store absolute depth per bank
    this.previousFastScanState = {}; // For the 5s delta
    this.previousState = {};

    this.hftSequence = [
      {
        groupKey: 'NORMAL_Banesco',
        method: 'Banesco',
        type: 'NORMAL',
        buyUrl: 'https://p2p.binance.com/en/trade/Banesco/USDT?fiat=VES',
        sellUrl: 'https://p2p.binance.com/en/trade/sell/USDT?fiat=VES&payment=Banesco'
      },
      {
        groupKey: 'NORMAL_Mercantil',
        method: 'Mercantil',
        type: 'NORMAL',
        buyUrl: 'https://p2p.binance.com/en/trade/Mercantil/USDT?fiat=VES',
        sellUrl: 'https://p2p.binance.com/en/trade/sell/USDT?fiat=VES&payment=Mercantil'
      },
      {
        groupKey: 'NORMAL_Provincial',
        method: 'Provincial',
        type: 'NORMAL',
        buyUrl: 'https://p2p.binance.com/en/trade/Provincial/USDT?fiat=VES',
        sellUrl: 'https://p2p.binance.com/en/trade/sell/USDT?fiat=VES&payment=Provincial'
      },
      {
        groupKey: 'NORMAL_Bancamiga',
        method: 'Bancamiga',
        type: 'NORMAL',
        buyUrl: 'https://p2p.binance.com/en/trade/Bancamiga/USDT?fiat=VES',
        sellUrl: 'https://p2p.binance.com/en/trade/sell/USDT?fiat=VES&payment=Bancamiga'
      },
      {
        groupKey: 'BLOCK_Banesco',
        method: 'Banesco',
        type: 'BLOCK',
        buyUrl: 'https://p2p.binance.com/en/trade/blockTrade/buy?fiat=VES&payment=Banesco&asset=USDT',
        sellUrl: 'https://p2p.binance.com/en/trade/blockTrade/sell?fiat=VES&payment=Banesco&asset=USDT'
      },
      {
        groupKey: 'BLOCK_all-payments',
        method: 'all-payments',
        type: 'BLOCK',
        buyUrl: 'https://c2c.binance.com/blockTrade/buy?fiat=VES&payment=BANK&asset=USDT',
        sellUrl: 'https://c2c.binance.com/blockTrade/sell?fiat=VES&payment=all-payments&asset=USDT'
      }
    ];

    this.blockGapLinks = [
      { method: 'Banesco', url: 'https://p2p.binance.com/en/trade/blockTrade/sell?fiat=VES&payment=Banesco&asset=USDT' },
      { method: 'all-payments', url: 'https://c2c.binance.com/blockTrade/sell?fiat=VES&payment=all-payments&asset=USDT' }
    ];
  }

  async run() {
    LoggerSkill.info("⚡ [GOD MODE] Iniciando Orquestador...");
    
    const waConnected = await WhatsappSkill.connect();
    if (!waConnected) {
      LoggerSkill.error("❌ CRÍTICO: CDP No conectado. Abortando sistema.");
      process.exit(1);
    }
    
    await this.phase1HeavyScan();
    await this.phase2SequentialHFT();
  }

  /**
   * FASE 1: Carga Pesada (Toda la liquidez absoluta, todas las páginas, sin filtros)
   */
  async phase1HeavyScan() {
    LoggerSkill.info("🔥 [FASE 1] Iniciando Escaneo Pesado Absoluto del Mercado...");
    const limit = pLimit(this.config.concurrency || 4);
    const jobs = [];

    this.targets.forEach(t => {
      ['BUY', 'SELL'].forEach(side => {
        const url = t.type === 'NORMAL' 
          ? (side === 'BUY' ? `https://p2p.binance.com/en/trade/${t.method}/USDT?fiat=VES` : `https://p2p.binance.com/en/trade/sell/USDT?fiat=VES&payment=${t.method}`)
          : `https://p2p.binance.com/en/trade/blockTrade/${side.toLowerCase()}?fiat=VES&payment=${t.method}&asset=USDT`;

        jobs.push(limit(() => new ScanAgent({
          url,
          payment_method: t.method,
          side,
          trade_type: t.type,
          merchant_filter: 'ALL',
          ves_amount: null, // No filters! Absolute depth
          max_pages: 999,
          use_headless: true
        }).execute()));
      });
    });

    const results = await Promise.all(jobs);

    // Save baselines
    this.targets.forEach(t => {
      const buyAds = results.find(r => r.config.payment_method === t.method && r.config.side === 'BUY' && r.config.trade_type === t.type)?.ads || [];
      const sellAds = results.find(r => r.config.payment_method === t.method && r.config.side === 'SELL' && r.config.trade_type === t.type)?.ads || [];
      
      const buyLiq = LiquiditySkill.compute(buyAds).total_usdt;
      const sellLiq = LiquiditySkill.compute(sellAds).total_usdt;

      this.baselineLiquidity[`${t.type}_${t.method}`] = { buyLiq, sellLiq };
      this.previousFastScanState[`${t.type}_${t.method}_BUY`] = [];
      this.previousFastScanState[`${t.type}_${t.method}_SELL`] = [];
    });

    LoggerSkill.info("✅ [FASE 1] Carga Pesada Completada.");
  }

  /**
   * FASE 2: Escaneo HFT de 5 segundos
   * Usa una sola instancia de Chrome con múltiples pestañas para recargarlas (page.reload)
   */
  async phase2SequentialHFT() {
    LoggerSkill.info("⚡ [PHASE 2] Starting Single-Tab Sequential HFT Loop in Headless Mode...");
    
    // Connect using headless browser as requested by user to avoid CDP lockup during scraping
    const { browser, page } = await BrowserSkill.launchHeadless();

    // Inject CSS to hide OneTrust Cookie Banner so filters can be clicked in headless mode
    await page.addInitScript(() => {
      const style = document.createElement('style');
      style.innerHTML = '#onetrust-consent-sdk, .ot-sdk-container { display: none !important; pointer-events: none !important; }';
      document.head.appendChild(style);
    });

    while (true) {
      LoggerSkill.info(`\n🔄 --- NEW HFT CYCLE ---`);

      // Sequential scan
      for (const target of this.hftSequence) {
        LoggerSkill.info(`[HFT] Scanning ${target.groupKey}...`);
        const groupName = this.groupsMap[target.groupKey];
        
        // --- 1. BUY SIDE ---
        await NavigateSkill.goto(page, target.buyUrl);
        await MerchantFilterSkill.setVerified(page, false); // No verificados para tener TODO el panorama
        
        let buyLimitVes = null;
        if (target.type === 'NORMAL') {
          buyLimitVes = ConversionSkill.snapToGrid50k(ConversionSkill.convertUsdtToVes(this.config.capital_usdt, this.globalBestBuyPrice || 650));
          
          // Rule: divide by split_factor (20 to 30)
          buyLimitVes = ConversionSkill.calculateStandardLimit(buyLimitVes, this.globalBestBuyPrice || 650, this.config.split_factor || 20);
          await FilterSkill.setAmount(page, buyLimitVes);
        }
        
        const buyAdsRes = await ScrapeSkill.extractPage(page);
        let buyAds = buyAdsRes.success ? buyAdsRes.ads : [];

        if (target.type === 'NORMAL' && buyAds.length > 0) {
          const minPrice = Math.min(...buyAds.map(a => a.price_ves).filter(p => p > 0));
          if (minPrice > 0 && (!this.globalBestBuyPrice || minPrice < this.globalBestBuyPrice)) {
            this.globalBestBuyPrice = minPrice;
          }
        }

        // --- 2. SELL SIDE ---
        await NavigateSkill.goto(page, target.sellUrl);
        await MerchantFilterSkill.setVerified(page, false); // No verificados

        let sellLimitVes = null;
        if (target.type === 'NORMAL') {
          sellLimitVes = ConversionSkill.calculateStandardLimit(buyLimitVes || 50000, this.globalBestBuyPrice || 650, this.config.split_factor || 20);
          await FilterSkill.setAmount(page, sellLimitVes);
        }
        const sellAdsRes = await ScrapeSkill.extractPage(page);
        let sellAds = sellAdsRes.success ? sellAdsRes.ads : [];
        
        if (target.type === 'NORMAL') {
          sellAds = sellAds.filter(ad => ad.pay_time_mins !== 45);
        }

        // Restaurar a verificados para que el estado normal quede limpio si Binance lo necesita
        await MerchantFilterSkill.setVerified(page, true);

        // --- 3. VELOCITY CALCULATION ---
        const velBuy = VelocitySkill.calculateDelta(this.previousState[`${target.groupKey}_BUY`], buyAds);
        const velSell = VelocitySkill.calculateDelta(this.previousState[`${target.groupKey}_SELL`], sellAds);

        this.previousState[`${target.groupKey}_BUY`] = buyAds;
        this.previousState[`${target.groupKey}_SELL`] = sellAds;

        const hasMovement = velBuy.usdt_drained > 0 || velSell.usdt_drained > 0 || velBuy.usdt_added > 0 || velSell.usdt_added > 0;
        const baseline = this.baselineLiquidity[target.groupKey] || { buyLiq: 0, sellLiq: 0 };

        if (hasMovement) {
          const netChangeSell = velSell.usdt_added - velSell.usdt_drained;
          const newTotalLiqSell = baseline.sellLiq + netChangeSell;
          this.baselineLiquidity[target.groupKey].sellLiq = newTotalLiqSell; // Actualizamos tracking en memoria
          
          const trend = velSell.usdt_drained > velBuy.usdt_drained ? "ALCISTA 📈 (Drenaje Fuerte en Venta)" : "BAJISTA 📉 (Drenaje en Compra)";
          const liqIndicator = netChangeSell > 0 ? "🟢 (Más liquidez)" : (netChangeSell < 0 ? "🔴 (Menos liquidez)" : "⚪ (Igual)");
          const formatTop5 = (arr, isDrop) => arr.length ? arr.map((item, i) => `${i+1}. ${item.name}: ${isDrop ? '-' : '+'}${item.amount} USDT`).join('\n') : 'Sin movimiento.';

          const velocityMsg = `⚡ *ACTIVIDAD P2P ${target.method.toUpperCase()} (${target.type})* ⚡\n` +
            `📈 *Tendencia:* ${trend}\n` +
            `💰 *Entradas Venta:* +${velSell.usdt_added} USDT\n` +
            `💸 *Salidas Venta:* -${velSell.usdt_drained} USDT\n` +
            `💦 *Liquidez Total Venta:* ${newTotalLiqSell} USDT ${liqIndicator}\n\n` +
            `🔴 *Top 5 Salidas (USDT Drenados):*\n${formatTop5(velSell.top5_outflow, true)}\n\n` +
            `🟢 *Top 5 Entradas (USDT Nuevos):*\n${formatTop5(velSell.top5_inflow, false)}`;
          
          WhatsappSkill.enqueueMessage(velocityMsg, groupName);
        }

        // --- 4. PROFIT ALERTS (Standard Cycle) ---
        if (target.type === 'NORMAL' && buyAds.length > 0 && sellAds.length > 0) {
          // SELLING USDT: Competimos en BUY (Makers venden). Ordenamos de menor a mayor.
          const sortedBuyAds = buyAds.sort((a, b) => a.price_ves - b.price_ves);
          const cheapestMakerSelling = FeeSkill.getReferenceAd(sortedBuyAds, this.config.capital_usdt);
          
          // BUYING USDT: Competimos en SELL (Makers compran). Ordenamos de mayor a menor.
          const sortedSellAds = sellAds.sort((a, b) => b.price_ves - a.price_ves);
          const highestMakerBuying = FeeSkill.getReferenceAd(sortedSellAds, this.config.capital_usdt);
          
          // Nosotros como Makers nos ponemos justo arriba de ellos (+/- 0.01)
          const ourMakerSellPrice = cheapestMakerSelling.price_ves - 0.01;
          const ourMakerBuyPrice = highestMakerBuying.price_ves + 0.01;
          
          // Ciclo Real: Arrancamos vendiendo los USDT, y con esos VES recompramos los USDT
          const profit = FeeSkill.standardProfit(ourMakerBuyPrice, ourMakerSellPrice, this.config.capital_usdt);

          if (profit.net_profit_pct >= 0.20) {
            const profitMsg = `🔥 *OPORTUNIDAD MAKER-MAKER* 🔥\n` +
              `💵 *Profit USDT:* ${profit.net_profit_pct}% (+${profit.net_profit_usdt} USDT)\n` +
              `🏦 *Método:* ${target.method} (No Verificados)\n` +
              `📉 *1. Vendemos USDT a:* ${ourMakerSellPrice} VES\n` +
              `📈 *2. Recompramos USDT a:* ${ourMakerBuyPrice} VES\n` +
              `💰 *Mínimo Compra Sugerido:* ${sellLimitVes} VES\n` +
              `🌐 [Ver Mercado Binance](${target.buyUrl})`;
            
            WhatsappSkill.enqueueMessage(profitMsg, groupName);
          }
        }
      }

      // --- 5. GAP HUNTING IN BLOCK SELL PAGES ---
      LoggerSkill.info(`[HFT] Hunting Gaps in Block SELL pages...`);
      for (const gapLink of this.blockGapLinks) {
        await NavigateSkill.goto(page, gapLink.url);
        await MerchantFilterSkill.setVerified(page, true); // Dejamos en Verified por defecto para Taker Block
        const { ads, success } = await ScrapeSkill.extractPage(page);
        
        if (success && ads.length > 0 && this.globalBestBuyPrice) {
          // Buscamos a quién venderle (Taker Sell) en los bloques
          const sortedBlockAds = ads.sort((a, b) => b.price_ves - a.price_ves);
          const highestBidAd = FeeSkill.getReferenceAd(sortedBlockAds, this.config.capital_usdt);
          
          // Recompramos como Maker en el mercado Normal usando el globalBestBuyPrice (+0.01)
          const ourBuyBackPrice = this.globalBestBuyPrice + 0.01; 
          
          const profit = FeeSkill.volatileProfit(ourBuyBackPrice, highestBidAd.price_ves, this.config.capital_usdt);

          if (profit.net_profit_pct >= 0.20) {
            const groupName = this.groupsMap[`BLOCK_${gapLink.method === 'all-payments' ? 'all-payments' : 'Banesco'}`] || this.groupsMap['BLOCK_all-payments'];
            const directLink = highestBidAd.advertiser_no ? `https://c2c.binance.com/en/advertiserDetail?advertiserNo=${highestBidAd.advertiser_no}` : gapLink.url;
            
            const directMsg = `🚨 *CRASH VOLÁTIL DETECTADO (TAKER SELL -> MAKER BUY)* 🚨\n` +
              `🏦 Bloques: ${gapLink.method}\n` +
              `📉 *1. Vender directo a (Taker Block):* ${highestBidAd.price_ves} VES (Verificado)\n` +
              `📈 *2. Recomprar en Normal (Maker Buy):* ${ourBuyBackPrice} VES (No Verificado)\n` +
              `💰 *Mínimo del Taker:* ${highestBidAd.min_limit_ves} VES\n` +
              `💵 Profit USDT Esperado: ${profit.net_profit_pct}%\n` +
              `🔗 [Ejecutar Orden Inmediata](${directLink})`;

            WhatsappSkill.enqueueMessage(directMsg, groupName);
          }
        }
      }

      LoggerSkill.info(`[HFT] Cycle complete. Resting 2 seconds...`);
      await new Promise(r => setTimeout(r, 2000));
    }
  }
}

// Para ejecutar individualmente
if (require.main === module) {
  const orch = new GodModeOrchestrator();
  orch.run().catch(console.error);
}

module.exports = GodModeOrchestrator;