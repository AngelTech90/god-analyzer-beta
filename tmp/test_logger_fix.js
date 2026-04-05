const LoggerSkill = require('../src/skills/logger');
LoggerSkill.info("This should NOT appear in console, but SHOULD be in app-YYYY-MM-DD.log");
LoggerSkill.warn("This SHOULD appear in console!");
LoggerSkill.error("This SHOULD appear in console!");
LoggerSkill.signal("THIS IS A SIGNAL, SHOULD APPEAR IN CONSOLE!");
