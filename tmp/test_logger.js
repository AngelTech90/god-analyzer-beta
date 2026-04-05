const LoggerSkill = require('../src/skills/logger');
LoggerSkill.info('Testing Winston Info Log');
LoggerSkill.error('Testing Winston Error Log');
LoggerSkill.warn('Testing Winston Warn Log');
LoggerSkill.signal('TESTING CUSTOM SIGNAL!');
