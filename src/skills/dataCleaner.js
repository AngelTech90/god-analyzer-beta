const fs = require('fs');
const path = require('path');
const LoggerSkill = require('./logger');

class DataCleanerSkill {
    static nukeAll(projectRoot) {
        LoggerSkill.info('[DataCleaner] Iniciando limpieza total (Tabula Rasa)...');
        try {
            const receiptsDir = path.join(projectRoot, 'data', 'receipts');
            if (fs.existsSync(receiptsDir)) {
                fs.readdirSync(receiptsDir).forEach(f => fs.unlinkSync(path.join(receiptsDir, f)));
            }
            
            const expDir = path.join(projectRoot, 'data', 'expedientes');
            if (fs.existsSync(expDir)) {
                fs.rmSync(expDir, { recursive: true, force: true });
                fs.mkdirSync(path.join(expDir, 'Angel_Molina'), { recursive: true });
            }
            
            const globalJson = path.join(projectRoot, 'data', 'global_expedientes.json');
            if (fs.existsSync(globalJson)) fs.unlinkSync(globalJson);
            
            const exportsDir = path.join(projectRoot, 'data', 'exports');
            if (fs.existsSync(exportsDir)) {
                fs.readdirSync(exportsDir).forEach(f => {
                    if(f.endsWith('.xlsx')) fs.unlinkSync(path.join(exportsDir, f));
                });
            }
            
            const hashesFile = path.join(projectRoot, 'data', 'processed_hashes.json');
            fs.writeFileSync(hashesFile, '[]');
            
            LoggerSkill.info('[DataCleaner] Limpieza total completada. El sistema está en 0.');
        } catch (err) {
            LoggerSkill.error(`[DataCleaner] Error limpiando datos: ${err.message}`);
        }
    }
}
module.exports = DataCleanerSkill;
