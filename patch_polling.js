const fs = require('fs');
const path = './src/orchestrators/accountingBot.js';
let code = fs.readFileSync(path, 'utf-8');

const newPollFunc = `  async pollForNewMessages() {
    const page = this.page;
    const POLL_INTERVAL_MS = 10000;

    LoggerSkill.info('[Accounting] Initial scan complete. Command listener active (10s). Gallery scan is now On-Demand.');

    const processedCommands = new Set();

    while (true) {
      try {
        const messages = await page.$$('div.message-in, div.message-out');
        
        for (let i = 0; i < messages.length; i++) {
          try {
              const msg = messages[i];
              if (!msg) continue;
              const dataId = await msg.getAttribute('data-id').catch(() => null);
              
              if (!dataId || processedCommands.has(dataId)) continue;

              let messageText = null;
              try { messageText = await this.extractMessageText(msg); } catch {}

              if (messageText && messageText.trim() === '/cargarOperativas') {
                processedCommands.add(dataId);
                
                const { sender } = await this.extractSenderAndTimestamp(msg, i).catch(() => ({ sender: 'Angel Molina' }));
                const actualSender = sender || 'Angel Molina';
                LoggerSkill.info(\`[Accounting] New command detected from \${actualSender}. Starting On-Demand Gallery Scan...\`);
                
                await this.scanGalleryImages();
                
                LoggerSkill.info(\`[Accounting] On-Demand scan complete. Sending Excel to \${actualSender}...\`);
                await this.handleExportCommand(actualSender);
              }
          } catch(innerErr) {
              // Ignore individual message read errors
          }
        }
      } catch (err) {
        LoggerSkill.error(\`[Accounting] Polling error: \${err.message}\`);
      }

      await new Promise((resolve) => setTimeout(resolve, POLL_INTERVAL_MS));
    }
  }`;

const oldPollRegex = /async pollForNewMessages\(\) \{[\s\S]*?await new Promise\(\(resolve\) => setTimeout\(resolve, POLL_INTERVAL_MS\)\);\n    \}\n  \}/m;
code = code.replace(oldPollRegex, newPollFunc);

fs.writeFileSync(path, code);
console.log('Polling loop completely fixed and restored.');
