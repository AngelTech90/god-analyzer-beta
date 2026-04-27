/**
 * Quick OCR Timing Test
 */

const fs = require('fs');
const path = require('path');
const { execSync } = require('child_process');

const PROJECT_ROOT = path.resolve(__dirname, '..');
const TEST_DIR = path.join(PROJECT_ROOT, 'tmp/test_frames');

// Just 3 frames for quick test
const frames = fs.readdirSync(TEST_DIR)
  .filter(f => f.endsWith('.png'))
  .slice(0, 3)
  .map(f => path.join(TEST_DIR, f));

console.log(`=== Quick OCR Test (${frames.length} frames) ===`);

for (const frame of frames) {
  const start = Date.now();
  try {
    const result = execSync(`python3 -c "
import sys
sys.path.insert(0, 'src/python')
from extractors.router import extract_data
r = extract_data('${frame.replace(/'/g, "'\\''")}')
print(len(r.get('orders', [])))
"`, { encoding: 'utf-8', timeout: 60000, cwd: PROJECT_ROOT });
    const elapsed = Date.now() - start;
    console.log(`${path.basename(frame)}: ${elapsed}ms - ${result.trim()} orders`);
  } catch (e) {
    console.log(`${path.basename(frame)}: ERROR - ${e.message.substring(0, 50)}`);
  }
}

console.log('Done');