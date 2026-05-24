const fs = require('fs');
const path = require('path');
const pLimit = require('p-limit');
const StorageSkill = require('../skills/storage');
const LoggerSkill = require('../skills/logger');
const WhatsappSkill = require('../skills/whatsapp');
const BrowserSkill = require('../skills/browser');
const NavigateSkill = require('../skills/navigate');
const FilterSkill = require('../skills/filter');
const MerchantFilterSkill = require('../skills/merchantFilter');
const ScrapeSkill = require('../skills/scrape');
const LiquiditySkill = require('../skills/liquidity');
const FeeSkill = require('../skills/fee');
const ConversionSkill = require('../skills/conversion');
const VelocitySkill = require('../skills/velocity');
const ProxySkill = require('../skills/proxy');
const ScanAgent = require('../agents/scanAgent');

class GodModeOrchestrator {
  constructor() {
    this.configPath = path.resolve(__dirname, '../../config/settings.json');
    this.config = JSON.parse(fs.readFileSync(this.configPath, 'utf-8'));
    StorageSkill.init(this.config.db_path || 'data/p2p_market.db');
    
    this.groupsMap = {
      'NORMAL_Banesco': 'Operativa P2P Banesco 👑',
      'NORMAL_Mercantil': 'Operativa P2P Mercantil 🟠',
      'NORMAL_Provincial': 'Operativa P2P Provincial 🔵',
      'NORMAL_Bancamiga': 'Operativa P2P Bancamiga 🟢',
      'NORMAL_BNC': 'Operativa BNC',
      'BLOCK_Banesco': 'Actividad bloques Banesco 🟨💎',
      'BLOCK_BDV': 'Actividad bloques BDV 🟨💎'
    };

    this.targets = [
      { method: 'Banesco', type: 'NORMAL' },
      { method: 'Mercantil', type: 'NORMAL' },
      { method: 'Provincial', type: 'NORMAL' },
      { method: 'Bancamiga', type: 'NORMAL' },
      { method: 'BNCBancoNacional', type: 'NORMAL' },
      { method: 'Banesco', type: 'BLOCK' },
      { method: 'BancoDeVenezuela', type: 'BLOCK' }
    ];

    this.baselineLiquidity = {};
    this.previousFastScanState = {};
    this.previousState = {};

    this.hftSequence = [
      // ── BLOQUES PRIMERO (Liquidez Absoluta, cero brechas) ──
      {
        groupKey: 'BLOCK_BDV',
        method: 'BancoDeVenezuela',
        type: 'BLOCK',
        buyUrl: 'https://p2p.binance.com/blockTrade/buy?fiat=VES&payment=BancoDeVenezuela&asset=USDT',
        sellUrl: 'https://p2p.binance.com/blockTrade/sell?fiat=VES&payment=BancoDeVenezuela&asset=USDT'
      },
      {
        groupKey: 'BLOCK_Banesco',
        method: 'Banesco',
        type: 'BLOCK',
        buyUrl: 'https://p2p.binance.com/blockTrade/buy?fiat=VES&payment=all-payments&asset=USDT',
        sellUrl: 'https://p2p.binance.com/blockTrade/sell?fiat=VES&payment=all-payments&asset=USDT'
      },
      // ── NORMAL (Liquidez + Maker-Maker + Taker-Maker) ──
      {
        groupKey: 'NORMAL_BNC',
        method: 'BNCBancoNacional',
        type: 'NORMAL',
        buyUrl: 'https://p2p.binance.com/trade/BNCBancoNacional/USDT?fiat=VES',
        sellUrl: 'https://p2p.binance.com/trade/sell/USDT?fiat=VES&payment=all-payments'
      },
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
      }
    ];
  }

  async run() {
    LoggerSkill.info("⚡ [GOD MODE] Iniciando Orquestador...");

    let waConnected = await WhatsappSkill.connect();
    let retryCount = 0;
    const MAX_RETRIES = 5;
    
    while (!waConnected && retryCount < MAX_RETRIES) {
      retryCount++;
      LoggerSkill.warn(`[GOD MODE] WhatsApp connection attempt ${retryCount}/${MAX_RETRIES} failed. Retrying in 5s...`);
      await new Promise(r => setTimeout(r, 5000));
      waConnected = await WhatsappSkill.connect();
    }
    
    if (!waConnected) {
      LoggerSkill.error("❌ CRÍTICO: CDP No conectado después de múltiples intentos. Abortando.");
      process.exit(1);
    }
    
    LoggerSkill.info("✅ WhatsApp conectado. Iniciando escaneo...");
    await this.phase1HeavyScan();
    await this.phase2SequentialHFT();
  }

  async phase1HeavyScan() {
    LoggerSkill.info("🔥 [FASE 1] Iniciando Escaneo Pesado Absoluto del Mercado...");
    const limit = pLimit(this.config.concurrency || 4);
    const jobs = [];

    this.targets.forEach(t => {
      ['BUY', 'SELL'].forEach(side => {
        const url = t.type === 'NORMAL' 
          ? (side === 'BUY' ? `https://p2p.binance.com/en/trade/${t.method}/USDT?fiat=VES` : `https://p2p.binance.com/en/trade/sell/USDT?fiat=VES&payment=${t.method}`)
          : `https://p2p.binance.com/en/trade/blockTrade/${side.toLowerCase()}?fiat=VES&payment=${t.method}&asset=USDT`;

        const proxyUrl = ProxySkill.getNextProxy();

        jobs.push(limit(() => new ScanAgent({
          url,
          payment_method: t.method,
          side,
          trade_type: t.type,
          merchant_filter: 'ALL',
          ves_amount: null,
          max_pages: 999,
          use_headless: true,
          proxy_url: proxyUrl
        }).execute()));
      });
    });

    const results = await Promise.all(jobs);

    this.targets.forEach(t => {
      const buyAds = results.find(r => r.config.payment_method === t.method && r.config.side === 'BUY' && r.config.trade_type === t.type)?.ads || [];
      const sellAds = results.find(r => r.config.payment_method === t.method && r.config.side === 'SELL' && r.config.trade_type === t.type)?.ads || [];
      
      const buyLiq = LiquiditySkill.compute(buyAds).total_usdt;
      const sellLiq = LiquiditySkill.compute(sellAds).total_usdt;

      this.baselineLiquidity[`${t.type}_${t.method}`] = { buyLiq, sellLiq };
      this.previousState[`${t.type}_${t.method}_BUY`] = [];
      this.previousState[`${t.type}_${t.method}_SELL`] = [];
    });

    LoggerSkill.info("✅ [FASE 1] Carga Pesada Completada. No se volverá a ejecutar en este proceso.");
  }

  async phase2SequentialHFT() {
    LoggerSkill.info("⚡ [PHASE 2] Starting Single-Tab Sequential HFT Loop in Headless Mode...");
    
    let consecutiveBans = 0;
    let browser, page;

    const initBrowser = async (proxyUrl) => {
      const session = await BrowserSkill.launchHeadless(proxyUrl);
      browser = session.browser;
      page = session.page;

      await page.addInitScript(() => {
        const style = document.createElement('style');
        style.innerHTML = '#onetrust-consent-sdk, .ot-sdk-container { display: none !important; pointer-events: none !important; }';
        document.head.appendChild(style);
      });
    };

    // Inicia el primer browser (se rotará en cada ciclo)
    await initBrowser(ProxySkill.getNextProxy());

    let cycleCount = 0;
    const MAX_CYCLES_BEFORE_CLEANUP = 100;
    const MAX_RUNTIME_MS = 60 * 1000; // Restart every 60 seconds
    const startTime = Date.now();

    while (true) {
      // Force restart every 90 minutes to keep connections fresh
      if (Date.now() - startTime > MAX_RUNTIME_MS) {
        LoggerSkill.warn(`[HFT] Runtime exceeded 60 seconds. Forcing restart...`);
        process.exit(0); // PM2 auto-restarts
      }
      
      cycleCount++;
      
      // ROTACIÓN DE PROXY EN CADA CICLO (EVASIÓN PROACTIVA)
      if (cycleCount > 1) {
        const nextProxy = ProxySkill.getNextProxy();
        LoggerSkill.info(`[ANTI-BAN] Rotando IP preventivamente para el ciclo ${cycleCount}. Túnel: ${nextProxy || 'IP Local'}`);
        await BrowserSkill.close(browser, page);
        await initBrowser(nextProxy);
      }
      
      // Periodic cleanup to prevent memory leak
      if (cycleCount % MAX_CYCLES_BEFORE_CLEANUP === 0) {
        LoggerSkill.info(`[HFT] Cycle ${cycleCount}: Cleaning up previousState...`);
        this.previousState = {};
        this.baselineLiquidity = {};
        LoggerSkill.info('[HFT] Memory cleanup complete.');
      }
      
      LoggerSkill.info(`\n🔄 --- NEW HFT CYCLE #${cycleCount} ---`);

      for (const target of this.hftSequence) {
        LoggerSkill.info(`[HFT] Scanning ${target.groupKey}...`);
        const groupName = this.groupsMap[target.groupKey];
        const refPrice = this.globalBestBuyPrice || 43.00;
        const capitalVes = this.config.capital_usdt * refPrice;

        if (target.type === 'BLOCK') {
          // ==========================================
          // REGLA 1: BLOQUES = SOLO REPORTE DE LIQUIDEZ. CERO BRECHAS.
          // ==========================================
          
          const navRes1 = await NavigateSkill.goto(page, target.buyUrl);
          const filterRes1 = await MerchantFilterSkill.setVerified(page, true);
          const buyRes = await ScrapeSkill.extractPage(page);
          const buyAds = buyRes.success ? buyRes.ads : [];
          if (!navRes1.success || !filterRes1.success || !buyRes.success) {
            consecutiveBans++;
          } else {
            consecutiveBans = 0;
          }

          const navRes2 = await NavigateSkill.goto(page, target.sellUrl);
          const filterRes2 = await MerchantFilterSkill.setVerified(page, true);
          const sellRes = await ScrapeSkill.extractPage(page);
          const sellAds = sellRes.success ? sellRes.ads : [];
          if (!navRes2.success || !filterRes2.success || !sellRes.success) {
            consecutiveBans++;
          } else {
            consecutiveBans = 0;
          }

          // Actualizar Velocity
          const velBuy = VelocitySkill.calculateDelta(this.previousState[`${target.groupKey}_BUY`], buyAds);
          const velSell = VelocitySkill.calculateDelta(this.previousState[`${target.groupKey}_SELL`], sellAds);

          this.previousState[`${target.groupKey}_BUY`] = buyAds;
          this.previousState[`${target.groupKey}_SELL`] = sellAds;

          // Emitir Actividad
          const hasMovement = velBuy.usdt_drained > 0 || velSell.usdt_drained > 0 || velBuy.usdt_added > 0 || velSell.usdt_added > 0;
          
          // Initialize baseline with defensive check - ensure BOTH keys exist
          this.baselineLiquidity[target.groupKey] = this.baselineLiquidity[target.groupKey] || { buyLiq: 0, sellLiq: 0 };
          const baseline = this.baselineLiquidity[target.groupKey];

if (hasMovement) {
            const netChangeSell = velSell.usdt_added - velSell.usdt_drained;
            const newTotalLiqSell = (baseline?.sellLiq ?? 0) + netChangeSell;
            (this.baselineLiquidity[target.groupKey] || {}).sellLiq = newTotalLiqSell;
            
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
        } else if (target.type === 'NORMAL') {
          // ==========================================
          // REGLA 2: NORMALES = ACTIVIDAD + MAKER-MAKER + TAKER-MAKER (EXCEPCIÓN BANESCO)
          // ==========================================
          
          // --- A. MAKER BUY (Página SELL, No Verificados) ---
          const navResA = await NavigateSkill.goto(page, target.sellUrl);
          const filterResA = await MerchantFilterSkill.setVerified(page, false);
          
          const chunk15 = ConversionSkill.calculateStandardLimit(capitalVes, refPrice, 15);
          const chunk25 = ConversionSkill.calculateStandardLimit(capitalVes, refPrice, 25);
          const minRecompraVes = Math.min(chunk15, chunk25);
          const maxRecompraVes = Math.max(chunk15, chunk25);
          
          await FilterSkill.setAmount(page, minRecompraVes);
          
          const makerBuyRes = await ScrapeSkill.extractPage(page);
          if (!navResA.success || !filterResA.success || !makerBuyRes.success) {
            consecutiveBans++;
          } else {
            consecutiveBans = 0;
          }
          
          let makerBuyAds = makerBuyRes.success ? makerBuyRes.ads : [];
          makerBuyAds = makerBuyAds.filter(ad => ad.pay_time_mins !== 45);

          const sortedMakerBuyAds = makerBuyAds.sort((a, b) => b.price_ves - a.price_ves);
          const highestMakerBuying = FeeSkill.getReferenceAd(sortedMakerBuyAds, this.config.capital_usdt);
          const ourMakerBuyPrice = highestMakerBuying ? highestMakerBuying.price_ves + 0.01 : refPrice;

          const velSell = VelocitySkill.calculateDelta(this.previousState[`${target.groupKey}_SELL`], makerBuyAds);
          this.previousState[`${target.groupKey}_SELL`] = makerBuyAds;

          // --- B. MAKER SELL (Página BUY, No Verificados) ---
          const navResB = await NavigateSkill.goto(page, target.buyUrl);
          const filterResB = await MerchantFilterSkill.setVerified(page, false);
          
          const ventaLimitVes = Math.ceil((1000 * refPrice) / 1000) * 1000;
          await FilterSkill.setAmount(page, ventaLimitVes);
          
          const makerSellRes = await ScrapeSkill.extractPage(page);
          if (!navResB.success || !filterResB.success || !makerSellRes.success) {
            consecutiveBans++;
          } else {
            consecutiveBans = 0;
          }
          
          let makerSellAds = makerSellRes.success ? makerSellRes.ads : [];

          if (makerSellAds.length > 0) {
            const minPrice = Math.min(...makerSellAds.map(a => a.price_ves).filter(p => p > 0));
            if (minPrice > 0 && (!this.globalBestBuyPrice || minPrice < this.globalBestBuyPrice)) {
              this.globalBestBuyPrice = minPrice;
            }
          }

          const sortedMakerSellAds = makerSellAds.sort((a, b) => a.price_ves - b.price_ves);
          const cheapestMakerSelling = FeeSkill.getReferenceAd(sortedMakerSellAds, this.config.capital_usdt);
          const ourMakerSellPrice = cheapestMakerSelling ? cheapestMakerSelling.price_ves - 0.01 : refPrice;

          const velBuy = VelocitySkill.calculateDelta(this.previousState[`${target.groupKey}_BUY`], makerSellAds);
          this.previousState[`${target.groupKey}_BUY`] = makerSellAds;

          // --- C. MENSAJE DE ACTIVIDAD NORMAL ---
          const hasMovement = velBuy.usdt_drained > 0 || velSell.usdt_drained > 0 || velBuy.usdt_added > 0 || velSell.usdt_added > 0;
          
          // Initialize baseline with defensive check - ensure BOTH keys exist
          this.baselineLiquidity[target.groupKey] = this.baselineLiquidity[target.groupKey] || { buyLiq: 0, sellLiq: 0 };
          const baseline = this.baselineLiquidity[target.groupKey];

if (hasMovement) {
            const netChangeSell = velSell.usdt_added - velSell.usdt_drained;
            const newTotalLiqSell = (baseline?.sellLiq ?? 0) + netChangeSell;
            if (this.baselineLiquidity[target.groupKey]) {
              this.baselineLiquidity[target.groupKey].sellLiq = newTotalLiqSell;
            }
            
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

          // --- D. MAKER-MAKER BRECHA ---
          if (cheapestMakerSelling && highestMakerBuying) {
            const makerMakerProfit = FeeSkill.standardProfit(ourMakerBuyPrice, ourMakerSellPrice, this.config.capital_usdt);
            if (makerMakerProfit.net_profit_pct >= 0.20 && makerMakerProfit.net_profit_pct < 100) {
              const profitMsg = `🔥 *OPORTUNIDAD MAKER-MAKER* 🔥\n` +
                `💵 *Profit USDT:* ${makerMakerProfit.net_profit_pct}% (+${makerMakerProfit.net_profit_usdt} USDT)\n` +
                `🏦 *Método:* ${target.method} (No Verificados)\n` +
                `📉 *1. Vender USDT a:* ${ourMakerSellPrice} VES\n` +
                `💰 *Mínimo Venta Sugerido:* ${ventaLimitVes} VES\n` +
                `📈 *2. Recomprar USDT a:* ${ourMakerBuyPrice} VES\n` +
                `💰 *Mínimo Recompra Sugerido:* ${minRecompraVes} VES\n` +
                `💰 *Máximo Recompra Sugerido:* ${maxRecompraVes} VES\n` +
                `💦 *Liq. Venta 1era Pág:* ${velSell.usdt_added} USDT\n` +
                `💦 *Liq. Compra 1era Pág:* ${velBuy.usdt_added} USDT\n` +
                `🌐 [Ver Mercado Binance](${target.buyUrl})`;
              WhatsappSkill.enqueueMessage(profitMsg, groupName);
            }
          }

          // --- E. TAKER-MAKER BRECHA (LA EXCEPCIÓN BANESCO) ---
          // Solo para Banesco: cruzamos nuestro 'ourMakerBuyPrice' normal con el mejor postor del bloque
          if (target.method === 'Banesco') {
             // El bloque de Banesco ya fue escaneado antes en la secuencia, extraemos el caché:
             const blockSellAds = this.previousState['BLOCK_Banesco_SELL'] || [];
             if (blockSellAds.length > 0) {
               const sortedBlockAds = blockSellAds.sort((a, b) => b.price_ves - a.price_ves);
               const highestBidAd = FeeSkill.getReferenceAd(sortedBlockAds, this.config.capital_usdt);
               
               if (highestBidAd) {
                 const takerMakerProfit = FeeSkill.volatileProfit(ourMakerBuyPrice, highestBidAd.price_ves, this.config.capital_usdt);
                 if (takerMakerProfit.net_profit_pct >= 0.25 && takerMakerProfit.net_profit_pct < 100) {
                   const blockSellUrl = this.hftSequence.find(t => t.groupKey === 'BLOCK_Banesco').sellUrl;
                   const directLink = highestBidAd.advertiser_no ? `https://c2c.binance.com/en/advertiserDetail?advertiserNo=${highestBidAd.advertiser_no}` : blockSellUrl;
                   
                   const directMsg = `🚨 *VENTA DIRECTA (TAKER-MAKER)* 🚨\n` +
                     `🏦 Método: Banesco (Cruze Bloque -> Normal)\n` +
                     `📉 *1. Vender directo a (Taker Block):* ${highestBidAd.price_ves} VES (Verificado)\n` +
                     `💰 *Mínimo del Taker:* ${highestBidAd.min_limit_ves} VES\n` +
                     `📈 *2. Recomprar en Normal a:* ${ourMakerBuyPrice} VES (No Verificado)\n` +
                     `💰 *Mínimo Recompra Sugerido:* ${minRecompraVes} VES\n` +
                     `💰 *Máximo Recompra Sugerido:* ${maxRecompraVes} VES\n` +
                     `💵 Profit USDT Esperado: ${takerMakerProfit.net_profit_pct}% (+${takerMakerProfit.net_profit_usdt} USDT)\n` +
                     `🔗 [Venderle a ${highestBidAd.merchant_name}](${directLink})`;
                   WhatsappSkill.enqueueMessage(directMsg, groupName); // Enviamos al grupo normal de Banesco
                 }
               }
             }
          }
        } // fin NORMAL

        // === ROTADOR DE PROXIES (EVASIÓN DE CLOUDFLARE) ===
        if (consecutiveBans >= 3) {
          LoggerSkill.warn("🚨 [ANTI-BAN] Detectado bloqueo de Cloudflare/Binance (3 fallos seguidos). Rotando IP...");
          const newProxy = ProxySkill.getNextProxy();
          LoggerSkill.info(`[ANTI-BAN] Cambiando a túnel VPN SOCKS5: ${newProxy}`);
          //WhatsappSkill.enqueueMessage(`🔄 *HFT ROTACIÓN VPN*\nBinance bloqueó la IP. Saltando al nodo: ${newProxy}`, this.groupsMap['NORMAL_Banesco']);
          
          await BrowserSkill.close(browser, page);
          await initBrowser(newProxy);
          
          consecutiveBans = 0;
          break; // Rompemos el ciclo para empezar limpio
        }
      } // Fin hftSequence

      LoggerSkill.info(`[HFT] Cycle complete. Resting 7 seconds (Anti-Ban Threshold)...`);
      await new Promise(r => setTimeout(r, 7000));
    }
  }
}

if (require.main === module) {
  const orch = new GodModeOrchestrator();
  orch.run().catch(console.error);
}

module.exports = GodModeOrchestrator;
