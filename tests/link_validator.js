/**
 * Link Validator — tests every extraction URL defined in src/config/urls.js
 * plus environment endpoints (CDP ports, SOCKS5 proxy farm).
 *
 * Usage:
 *   node tests/link_validator.js            # full run
 *
 * Output:
 *   - Console table (per-link verdict)
 *   - logs/link_report.json
 *   - screenshots of failures in logs/link_validator/
 *
 * Exit code: 0 = all passed/warnings only, 1 = at least one failure.
 */
const fs = require('fs');
const path = require('path');
const net = require('net');
const { chromium } = require('playwright');
const pLimit = require('p-limit');
const Urls = require('../src/config/urls');

const REPORT_DIR = path.resolve(__dirname, '../logs');
const SHOT_DIR = path.join(REPORT_DIR, 'link_validator');
const GOTO_TIMEOUT = 30000;
const CONCURRENCY = 4;

const UA = 'Mozilla/5.0 (Windows NT 10.; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';

// ---------------------------------------------------------------------------
// URL matrix built from the single source of truth
// ---------------------------------------------------------------------------
function buildUrlMatrix() {
  const banks = ['BancoDeVenezuela', 'Banesco', 'Mercantil', 'Provincial', 'Bancamiga', 'BNCBancoNacional'];
  const items = [];

  banks.forEach(b => {
    items.push({ name: `NORMAL BUY  ${b}`, url: Urls.normalBuyUrl(b), expect: 'market' });
    items.push({ name: `NORMAL SELL ${b}`, url: Urls.normalSellUrl(b), expect: 'market' });
  });

  items.push(
    { name: 'BLOCK BUY  BancoDeVenezuela', url: Urls.blockBuyUrl('BancoDeVenezuela'), expect: 'market' },
    { name: 'BLOCK SELL BancoDeVenezuela', url: Urls.blockSellUrl('BancoDeVenezuela'), expect: 'market' },
    { name: 'BLOCK BUY  all-payments', url: Urls.blockBuyUrl('all-payments'), expect: 'market' },
    { name: 'BLOCK SELL all-payments', url: Urls.blockSellUrl('all-payments'), expect: 'market' },
    { name: 'C2C advertiserDetail', url: Urls.advertiserUrl('Q9OKLROK'), expect: 'profile' },
    { name: 'WhatsApp Web', url: 'https://web.whatsapp.com', expect: 'whatsapp' }
  );

  return items;
}

// ---------------------------------------------------------------------------
// Page analysis heuristics (resilient to Binance CSS/class churn)
// ---------------------------------------------------------------------------
function analyzeBody(text, expect) {
  const t = text || '';
  const lower = t.toLowerCase();

  if (/just a moment|attention required|cf-chl|checking your browser/.test(lower)) {
    return { verdict: 'FAIL', detail: 'Cloudflare challenge / bot block' };
  }
  if (/page not found|this page isn.t available|webpage is unavailable/.test(lower)) {
    return { verdict: 'FAIL', detail: 'Not-found / error page content' };
  }

  const priceMatches = t.match(/\d{1,3}(?:,\d{3})*\.\d{2}/g) || [];
  const hasUsdt = t.includes('USDT');

  if (expect === 'market') {
    if (hasUsdt && priceMatches.length >= 3) {
      return { verdict: 'PASS', detail: `market loaded (~${priceMatches.length} prices)` };
    }
    if (/log ?in|sign (in|up)/.test(lower) && !hasUsdt) {
      return { verdict: 'WARN', detail: 'login wall, market data hidden' };
    }
    return { verdict: 'FAIL', detail: `no market data (prices=${priceMatches.length}, usdt=${hasUsdt})` };
  }

  if (expect === 'profile') {
    if (t.length > 2000 && !/not found/.test(lower)) {
      return { verdict: 'PASS', detail: `profile page rendered (${t.length} chars)` };
    }
    return { verdict: 'WARN', detail: 'thin content (may need real advertiserNo)' };
  }

  if (expect === 'whatsapp') {
    if (/whatsapp/.test(lower)) return { verdict: 'PASS', detail: 'WhatsApp Web reachable' };
    return { verdict: 'FAIL', detail: 'WhatsApp content missing' };
  }

  return { verdict: 'WARN', detail: 'unknown expectation' };
}

// ---------------------------------------------------------------------------
// Environment probes
// ---------------------------------------------------------------------------
function probeTcp(port, host = '127.0.0.1', timeout = 600) {
  return new Promise(resolve => {
    const s = net.connect({ port, host });
    const done = r => { s.destroy(); resolve(r); };
    s.setTimeout(timeout);
    s.once('connect', () => done(true));
    s.once('timeout', () => done(false));
    s.once('error', () => done(false));
  });
}

async function probeCdp(url) {
  try {
    const b = await chromium.connectOverCDP(url, { timeout: 3000 });
    const n = b.contexts().length;
    await b.close();
    return { up: true, detail: `${n} context(s)` };
  } catch (e) {
    return { up: false, detail: e.message.split('\n')[0] };
  }
}

// ---------------------------------------------------------------------------
// Main
// ---------------------------------------------------------------------------
(async () => {
  fs.mkdirSync(SHOT_DIR, { recursive: true });
  const matrix = buildUrlMatrix();
  const results = [];
  const limit = pLimit(CONCURRENCY);

  console.log(`\nLink Validator — ${matrix.length} URLs, concurrency ${CONCURRENCY}\n`);

  const browser = await chromium.launch({
    headless: true,
    args: ['--no-sandbox', '--disable-dev-shm-usage', '--disable-gpu']
  });

  await Promise.all(matrix.map(item => limit(async () => {
    const context = await browser.newContext({
      userAgent: UA,
      viewport: { width: 1920, height: 1080 },
      locale: 'en-US'
    });
    const page = await context.newPage();
    const rec = { name: item.name, url: item.url, ok: null, status: null, finalUrl: null, ms: null, detail: '', verdict: 'FAIL' };

    const t0 = Date.now();
    try {
      const resp = await page.goto(item.url, { waitUntil: 'domcontentloaded', timeout: GOTO_TIMEOUT });
      // Poll for market data (SPA lazy-load); fall back to fixed settle for non-market pages
      if (item.expect === 'market') {
        await page.waitForFunction(
          () => (document.body.innerText.match(/\d{1,3}(?:,\d{3})*\.\d{2}/g) || []).length >= 3,
          { timeout: 15000 }
        ).catch(() => {});
      } else {
        await page.waitForTimeout(2500);
      }
      rec.status = resp ? resp.status() : null;
      rec.finalUrl = page.url();
      rec.ms = Date.now() - t0;
      const bodyText = await page.evaluate(() => document.body.innerText).catch(() => '');
      const analysis = analyzeBody(bodyText, item.expect);
      rec.verdict = analysis.verdict;
      rec.detail = analysis.detail;
      if (rec.status && rec.status >= 400) rec.verdict = 'FAIL';
    } catch (e) {
      rec.ms = Date.now() - t0;
      rec.detail = e.message.split('\n')[0].slice(0, 120);
      rec.verdict = 'FAIL';
      try {
        await page.screenshot({ path: path.join(SHOT_DIR, item.name.replace(/[^\w]+/g, '_') + '.png') });
      } catch (_) { /* ignore */ }
    }

    await context.close().catch(() => {});
    results.push(rec);
  })));

  await browser.close();

  // --- Environment probes ---------------------------------------------------
  const env = { cdp_9222: await probeCdp('http://127.0.0.1:9222'), cdp_9223: await probeCdp('http://127.0.0.1:9223'), socks_ports: {} };
  for (let p = 1080; p <= 1091; p++) env.socks_ports[p] = await probeTcp(p);

  // --- Report ---------------------------------------------------------------
  results.sort((a, b) => a.name.localeCompare(b.name));
  const pad = (s, n) => String(s).padEnd(n);
  console.log(pad('VERDICT', 9) + pad('NAME', 32) + pad('HTTP', 6) + pad('MS', 7) + 'DETAIL');
  console.log('-'.repeat(100));
  results.forEach(r => {
    const icon = r.verdict === 'PASS' ? '\x1b[32m✔ PASS\x1b[0m' : r.verdict === 'WARN' ? '\x1b[33m~ WARN\x1b[0m' : '\x1b[31m✘ FAIL\x1b[0m';
    console.log(pad(icon, 16) + pad(r.name, 32) + pad(r.status ?? '-', 6) + pad(r.ms ?? '-', 7) + r.detail);
  });

  console.log('\nEnvironment:');
  console.log(`  CDP :9222 -> ${env.cdp_9222.up ? 'UP (' + env.cdp_9222.detail + ')' : 'down'}   CDP :9223 -> ${env.cdp_9223.up ? 'UP (' + env.cdp_9223.detail + ')' : 'down'}`);
  const openPorts = Object.entries(env.socks_ports).filter(([, up]) => up).map(([p]) => p);
  console.log(`  SOCKS5 farm (1080-1091): ${openPorts.length ? 'listening: ' + openPorts.join(',') : 'all down (proxy system not running)'}`);

  const summary = {
    total: results.length,
    pass: results.filter(r => r.verdict === 'PASS').length,
    warn: results.filter(r => r.verdict === 'WARN').length,
    fail: results.filter(r => r.verdict === 'FAIL').length
  };
  console.log(`\nSummary: ${summary.pass} pass / ${summary.warn} warn / ${summary.fail} fail\n`);

  fs.writeFileSync(path.join(REPORT_DIR, 'link_report.json'), JSON.stringify({ timestamp: new Date().toISOString(), summary, urls: results, environment: env }, null, 2));
  console.log(`Report saved: logs/link_report.json`);

  process.exit(summary.fail > 0 ? 1 : 0);
})();
