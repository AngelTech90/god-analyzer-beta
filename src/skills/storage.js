const Database = require('better-sqlite3');
const fs = require('fs');
const path = require('path');
const LoggerSkill = require('./logger');

let db;
let isLocked = false; // Application-level lock to prevent event loop blocking during VACUUM

const StorageSkill = {
  init: (dbPath) => {
    try {
      const dir = path.dirname(dbPath);
      if (!fs.existsSync(dir)) {
        fs.mkdirSync(dir, { recursive: true });
      }

      // Increase default 5000ms busy timeout to 30000ms just in case
      db = new Database(dbPath, { timeout: 30000 });
      db.pragma('journal_mode = WAL');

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
          snapshot_id INTEGER REFERENCES snapshots(id) ON DELETE CASCADE,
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
          snapshot_id INTEGER REFERENCES snapshots(id) ON DELETE CASCADE,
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
      LoggerSkill.info(`[StorageSkill] Database initialized successfully at ${dbPath}`);
    } catch (error) {
      LoggerSkill.error(`[StorageSkill] Database initialization failed: ${error.message}`);
    }
  },

  insertSnapshot: (data) => {
    if (!db) return null;
    if (isLocked) {
      LoggerSkill.warn('[StorageSkill] Database is locked for maintenance, skipping snapshot insert.');
      return null;
    }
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
      LoggerSkill.error(`[StorageSkill] Error inserting snapshot: ${error.message}`);
      return null;
    }
  },

  insertAds: (snapshotId, ads) => {
    if (!db || !ads || ads.length === 0) return;
    if (isLocked) {
      LoggerSkill.warn('[StorageSkill] Database is locked for maintenance, skipping ads insert.');
      return;
    }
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
      LoggerSkill.error(`[StorageSkill] Error bulk inserting ads: ${error.message}`);
    }
  },

  insertPageMetrics: (snapshotId, metricsArray) => {
    if (!db || !metricsArray || metricsArray.length === 0) return;
    if (isLocked) {
      LoggerSkill.warn('[StorageSkill] Database is locked for maintenance, skipping metrics insert.');
      return;
    }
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
      LoggerSkill.error(`[StorageSkill] Error bulk inserting page metrics: ${error.message}`);
    }
  },

  insertLiquidity: (data) => {
    if (!db) return;
    if (isLocked) {
      LoggerSkill.warn('[StorageSkill] Database is locked for maintenance, skipping liquidity insert.');
      return;
    }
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
      LoggerSkill.error(`[StorageSkill] Error inserting liquidity: ${error.message}`);
    }
  },

  insertProfitSignal: (data) => {
    if (!db) return;
    if (isLocked) {
      LoggerSkill.warn('[StorageSkill] Database is locked for maintenance, skipping profit signal insert.');
      return;
    }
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
      LoggerSkill.error(`[StorageSkill] Error inserting profit signal: ${error.message}`);
    }
  },

  insertVelocityMetrics: (data) => {
    if (!db) return;
    if (isLocked) {
      LoggerSkill.warn('[StorageSkill] Database is locked for maintenance, skipping velocity metrics insert.');
      return;
    }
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
      LoggerSkill.error(`[StorageSkill] Error inserting velocity metrics: ${error.message}`);
    }
  },

  insertStrategySignal: (data) => {
    if (!db) return;
    if (isLocked) {
      LoggerSkill.warn('[StorageSkill] Database is locked for maintenance, skipping strategy signal insert.');
      return;
    }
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
      LoggerSkill.error(`[StorageSkill] Error inserting strategy signal: ${error.message}`);
    }
  },

  cleanupOldData: (daysToKeep = 7) => {
    if (!db) return;
    if (isLocked) return;

    try {
      isLocked = true; // Lock DB across agents to prevent VACUUM crashes
      LoggerSkill.info(`[StorageSkill] Running DB Cleanup. Deleting records older than ${daysToKeep} days...`);
      
      const transaction = db.transaction(() => {
        const dateThreshold = `date('now', '-${daysToKeep} days')`;

        // Delete child records first to maintain relational integrity (even if we added ON DELETE CASCADE just now, 
        // older tables might not have it unless we recreate the DB)
        db.prepare(`DELETE FROM ads WHERE snapshot_id IN (SELECT id FROM snapshots WHERE snapshot_ts < ${dateThreshold})`).run();
        db.prepare(`DELETE FROM page_metrics WHERE snapshot_id IN (SELECT id FROM snapshots WHERE snapshot_ts < ${dateThreshold})`).run();
        
        // Delete parent records
        db.prepare(`DELETE FROM snapshots WHERE snapshot_ts < ${dateThreshold}`).run();
        db.prepare(`DELETE FROM liquidity WHERE snapshot_ts < ${dateThreshold}`).run();
        db.prepare(`DELETE FROM profit_signals WHERE snapshot_ts < ${dateThreshold}`).run();
        db.prepare(`DELETE FROM strategy_signals WHERE timestamp < ${dateThreshold}`).run();
        db.prepare(`DELETE FROM velocity_metrics WHERE timestamp < ${dateThreshold}`).run();
      });

      transaction();
      
      // Free up disk space after massive deletions
      db.exec('VACUUM');
      
      LoggerSkill.info(`[StorageSkill] DB Cleanup complete and vacuumed.`);
    } catch (error) {
      LoggerSkill.error(`[StorageSkill] Error during DB cleanup: ${error.message}`);
    } finally {
      isLocked = false; // Release lock regardless of outcome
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
      LoggerSkill.error(`[StorageSkill] Query error: ${error.message}`);
      return null;
    }
  },

  close: () => {
    if (db) {
      db.close();
      LoggerSkill.info('[StorageSkill] Database connection closed.');
    }
  }
};

module.exports = StorageSkill;