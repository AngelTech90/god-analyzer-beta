const BINANCE_P2P_BASE = 'https://p2p.binance.com';
const C2C_BASE = 'https://c2c.binance.com';

const normalBuyUrl = (method) => `${BINANCE_P2P_BASE}/trade/${method}/USDT?fiat=VES`;

const normalSellUrl = (method) => `${BINANCE_P2P_BASE}/trade/sell/USDT?fiat=VES&payment=${method}`;

const blockBuyUrl = (method) => `${BINANCE_P2P_BASE}/blockTrade/buy?fiat=VES&payment=${method}&asset=USDT`;

const blockSellUrl = (method) => `${BINANCE_P2P_BASE}/blockTrade/sell?fiat=VES&payment=${method}&asset=USDT`;

const advertiserUrl = (advertiserNo) => `${C2C_BASE}/en/advertiserDetail?advertiserNo=${advertiserNo}`;

module.exports = {
  BINANCE_P2P_BASE,
  C2C_BASE,
  normalBuyUrl,
  normalSellUrl,
  blockBuyUrl,
  blockSellUrl,
  advertiserUrl
};
