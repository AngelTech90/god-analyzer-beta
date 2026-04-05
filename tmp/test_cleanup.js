const StorageSkill = require('../src/skills/storage');
StorageSkill.init('data/p2p_market.db');
StorageSkill.cleanupOldData(7);
StorageSkill.close();
