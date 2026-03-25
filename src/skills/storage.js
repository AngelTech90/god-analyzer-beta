const Database = require('better-sqlite3');
const fs = require('fs');
const path = require('path');

let db;

const StorageSkill = {
  init: (dbPath) => {
    try {
      // Ensure directory exists
      const dir = path.dirname(dbPath);
      if (!fs.existsSync(dir)) {
        fs.mkdirSync(dir, { recursive: true });
      }

      db = new Database(dbPath, {
        // verbose: console.log // Uncomment for debugging
      });
      
      // Enable WAL mode for better concurrency and performance
      db.pragma('journal_mode = WAL');

      // Create Tables
      db.exec(`
        CREATE TABLE IF NOT EXISTS snapshots (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          snapshot_ts TEXT NOT NULL,
          payment_method TEXT NOT NULL,
          trade_type TEXT NOT NULL,
          side TEXT NOT NULL,
          merchant_filter TEXT NOT NULL,
          ves_filter_amount REAL,
          total_ads INTEGER,
          total_usdt REAL,
          avg_price REAL,
          min_price REAL,
          max_price REAL,
          pages_scraped INTEGER,
          global_avg_liquidity_per_page REAL
        );

        CREATE TABLE IF NOT EXISTS ads (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          snapshot_id INTEGER REFERENCES snapshots(id),
          merchant_name TEXT,
          orders INTEGER,
          completion_pct REAL,
          price_ves REAL,
          available_usdt REAL,
          min_limit_ves REAL,
          max_limit_ves REAL,
          payment_methods TEXT,
          requires_verification INTEGER,
          is_online INTEGER,
          pay_time_mins INTEGER
        );

        CREATE TABLE IF NOT EXISTS page_metrics (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          snapshot_id INTEGER REFERENCES snapshots(id),
          page_number INTEGER,
          avg_liquidity REAL,
          top_3_ads TEXT
        );

        CREATE TABLE IF NOT EXISTS liquidity (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          snapshot_ts TEXT NOT NULL,
          payment_method TEXT NOT NULL,
          trade_type TEXT NOT NULL,
          offer_usdt REAL,
          demand_usdt REAL,
          direction TEXT,
          imbalance_pct REAL
        );

        CREATE TABLE IF NOT EXISTS profit_signals (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          snapshot_ts TEXT NOT NULL,
          payment_method TEXT NOT NULL,
          capital_ves REAL,
          buy_price REAL,
          sell_price REAL,
          spread_ves REAL,
          profit_ves REAL,
          profit_pct REAL,
          is_opportunity INTEGER
        );

        CREATE TABLE IF NOT EXISTS strategy_signals (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          timestamp TEXT NOT NULL,
          strategy_type TEXT NOT NULL,
          action TEXT NOT NULL,
          target_price REAL,
          calculated_limit_ves REAL,
          expected_profit_pct REAL
        );

        CREATE TABLE IF NOT EXISTS velocity_metrics (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          timestamp TEXT NOT NULL,
          payment_method TEXT NOT NULL,
          trade_type TEXT NOT NULL,
          side TEXT NOT NULL,
          usdt_drained REAL,
          ads_dropped INTEGER,
          ads_added INTEGER
        );
      `);
      console.log(`[StorageSkill] Database initialized successfully at ${dbPath}`);
    } catch (error) {
      console.error('[StorageSkill] Database initialization failed:', error.message);
      // Non-blocking approach per PRD
    }
  },

  insertSnapshot: (data) => {
    if (!db) return null;
    try {
      const stmt = db.prepare(`
        INSERT INTO snapshots (
          snapshot_ts, payment_method, trade_type, side, merchant_filter,
          ves_filter_amount, total_ads, total_usdt, avg_price, min_price, max_price, pages_scraped, global_avg_liquidity_per_page
        ) VALUES (
          @snapshot_ts, @payment_method, @trade_type, @side, @merchant_filter,
          @ves_filter_amount, @total_ads, @total_usdt, @avg_price, @min_price, @max_price, @pages_scraped, @global_avg_liquidity_per_page
        )
      `);
      const info = stmt.run({
        ...data,
        global_avg_liquidity_per_page: data.global_avg_liquidity_per_page || 0
      });
      return info.lastInsertRowid;
    } catch (error) {
      console.error('[StorageSkill] Error inserting snapshot:', error.message);
      return null;
    }
  },

  insertAds: (snapshotId, ads) => {
    if (!db || !ads || ads.length === 0) return;
    try {
      const stmt = db.prepare(`
        INSERT INTO ads (
          snapshot_id, merchant_name, orders, completion_pct, price_ves,
          available_usdt, min_limit_ves, max_limit_ves, payment_methods,
          requires_verification, is_online, pay_time_mins
        ) VALUES (
          @snapshot_id, @merchant_name, @orders, @completion_pct, @price_ves,
          @available_usdt, @min_limit_ves, @max_limit_ves, @payment_methods,
          @requires_verification, @is_online, @pay_time_mins
        )
      `);
      
      const insertMany = db.transaction((adsArray) => {
        for (const ad of adsArray) {
          stmt.run({
            snapshot_id: snapshotId,
            merchant_name: ad.merchant_name || null,
            orders: ad.orders || 0,
            completion_pct: ad.completion_pct || 0,
            price_ves: ad.price_ves || 0,
            available_usdt: ad.available_usdt || 0,
            min_limit_ves: ad.min_limit_ves || 0,
            max_limit_ves: ad.max_limit_ves || 0,
            payment_methods: ad.payment_methods ? JSON.stringify(ad.payment_methods) : '[]',
            requires_verification: ad.requires_verification ? 1 : 0,
            is_online: ad.is_online ? 1 : 0,
            pay_time_mins: ad.pay_time_mins || 15
          });
        }
      });
      
      insertMany(ads);
    } catch (error) {
      console.error('[StorageSkill] Error bulk inserting ads:', error.message);
    }
  },

  insertPageMetrics: (snapshotId, metricsArray) => {
    if (!db || !metricsArray || metricsArray.length === 0) return;
    try {
      const stmt = db.prepare(`
        INSERT INTO page_metrics (
          snapshot_id, page_number, avg_liquidity, top_3_ads
        ) VALUES (
          @snapshot_id, @page_number, @avg_liquidity, @top_3_ads
        )
      `);
      
      const insertMany = db.transaction((metrics) => {
        for (const m of metrics) {
          stmt.run({
            snapshot_id: snapshotId,
            page_number: m.page_number,
            avg_liquidity: m.avg_liquidity,
            top_3_ads: m.top_3_ads ? JSON.stringify(m.top_3_ads) : '[]'
          });
        }
      });
      
      insertMany(metricsArray);
    } catch (error) {
      console.error('[StorageSkill] Error bulk inserting page metrics:', error.message);
    }
  },

  insertLiquidity: (data) => {
    if (!db) return;
    try {
      const stmt = db.prepare(`
        INSERT INTO liquidity (
          snapshot_ts, payment_method, trade_type, offer_usdt, demand_usdt, direction, imbalance_pct
        ) VALUES (
          @snapshot_ts, @payment_method, @trade_type, @offer_usdt, @demand_usdt, @direction, @imbalance_pct
        )
      `);
      stmt.run(data);
    } catch (error) {
      console.error('[StorageSkill] Error inserting liquidity:', error.message);
    }
  },

  insertProfitSignal: (data) => {
    if (!db) return;
    try {
      const stmt = db.prepare(`
        INSERT INTO profit_signals (
          snapshot_ts, payment_method, capital_ves, buy_price, sell_price,
          spread_ves, profit_ves, profit_pct, is_opportunity
        ) VALUES (
          @snapshot_ts, @payment_method, @capital_ves, @buy_price, @sell_price,
          @spread_ves, @profit_ves, @profit_pct, @is_opportunity
        )
      `);
      if (typeof data.is_opportunity === 'boolean') {
        data.is_opportunity = data.is_opportunity ? 1 : 0;
      }
      stmt.run(data);
    } catch (error) {
      console.error('[StorageSkill] Error inserting profit signal:', error.message);
    }
  },

  insertVelocityMetrics: (data) => {
    if (!db) return;
    try {
      const stmt = db.prepare(`
        INSERT INTO velocity_metrics (
          timestamp, payment_method, trade_type, side, usdt_drained, ads_dropped, ads_added
        ) VALUES (
          @timestamp, @payment_method, @trade_type, @side, @usdt_drained, @ads_dropped, @ads_added
        )
      `);
      stmt.run(data);
    } catch (error) {
      console.error('[StorageSkill] Error inserting velocity metrics:', error.message);
    }
  },

  insertStrategySignal: (data) => {
    if (!db) return;
    try {
      const stmt = db.prepare(`
        INSERT INTO strategy_signals (
          timestamp, strategy_type, action, target_price, calculated_limit_ves, expected_profit_pct
        ) VALUES (
          @timestamp, @strategy_type, @action, @target_price, @calculated_limit_ves, @expected_profit_pct
        )
      `);
      stmt.run(data);
    } catch (error) {
      console.error('[StorageSkill] Error inserting strategy signal:', error.message);
    }
  },

  query: (sql, params = {}) => {
    if (!db) return [];
    try {
      const stmt = db.prepare(sql);
      if (sql.trim().toUpperCase().startsWith('SELECT')) {
        return stmt.all(params);
      } else {
        return stmt.run(params);
      }
    } catch (error) {
      console.error('[StorageSkill] Query error:', error.message);
      return null;
    }
  },

  close: () => {
    if (db) {
      db.close();
      console.log('[StorageSkill] Database connection closed.');
    }
  }
};

module.exports = StorageSkill;