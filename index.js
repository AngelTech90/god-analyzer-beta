const MainOrchestrator = require('./src/orchestrators/main');
const StorageSkill = require('./src/skills/storage');
const LoggerSkill = require('./src/skills/logger');

LoggerSkill.info('Booting Binance P2P VES Market Intelligence System...');

const orchestrator = new MainOrchestrator();

// Graceful shutdown logic per PRD US-016
const shutdown = async (signal) => {
  LoggerSkill.warn(`[System] Received ${signal}. Shutting down gracefully...`);
  
  // Close database connection
  StorageSkill.close();

  // Browsers are managed and closed individually by each ScanAgent upon completion, 
  // so we just exit the process once the DB is safely closed.
  LoggerSkill.info('[System] Exiting process.');
  process.exit(0);
};

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));

// Handle uncaught errors to prevent complete crashes
process.on('uncaughtException', (err) => {
  LoggerSkill.error(`[System] Uncaught Exception: ${err.message}\n${err.stack}`);
});

process.on('unhandledRejection', (reason, promise) => {
  LoggerSkill.error(`[System] Unhandled Rejection at: ${promise}, reason: ${reason}`);
});

// Start the show
try {
  orchestrator.start();
} catch (error) {
  LoggerSkill.error(`[System] Fatal error during startup: ${error.message}`);
  process.exit(1);
}