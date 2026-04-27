/**
 * OCR Concurrency Benchmark
 * Compare sequential vs parallel processing of video frames
 */

const fs = require('fs');
const path = require('path');
const { execSync } = require('child_process');
const { promisify } = require('util');
const exec = promisify(require('child_process').exec);

const PROJECT_ROOT = path.resolve(__dirname, '..');

// Get frames from test directory
const TEST_DIR = path.join(PROJECT_ROOT, 'tmp/test_frames');
const frames = fs.readdirSync(TEST_DIR)
  .filter(f => f.endsWith('.png'))
  .map(f => path.join(TEST_DIR, f));

console.log(`=== OCR Concurrency Benchmark ===`);
console.log(`Frames: ${frames.length}`);
console.log('');

// Function to run OCR on single frame
async function runOCR(imagePath) {
  const start = Date.now();
  try {
    const result = execSync(`python3 -c "
import sys
sys.path.insert(0, 'src/python')
from extractors.router import extract_data
r = extract_data('${imagePath.replace(/'/g, "'\\''")}')
print(len(r.get('orders', [])))
"`, { encoding: 'utf-8', timeout: 30000, cwd: PROJECT_ROOT });
    return { time: Date.now() - start, orders: parseInt(result.trim()) || 0, error: null };
  } catch (e) {
    return { time: Date.now() - start, orders: 0, error: e.message };
  }
}

// SEQUENTIAL
async function runSequential(frames) {
  console.log('--- SEQUENTIAL ---');
  const start = Date.now();
  let totalOrders = 0;
  
  for (let i = 0; i < frames.length; i++) {
    const r = await runOCR(frames[i]);
    totalOrders += r.orders;
    if ((i + 1) % 10 === 0) {
      process.stdout.write(`${i + 1}/${frames.length}... `);
    }
  }
  
  const totalTime = Date.now() - start;
  console.log(`\nSequential: ${totalTime}ms (${(totalTime/1000).toFixed(1)}s) for ${frames.length} frames`);
  console.log(`Average: ${(totalTime/frames.length).toFixed(0)}ms per frame`);
  console.log(`Orders found: ${totalOrders}`);
  return { time: totalTime, orders: totalOrders };
}

// PARALLEL with concurrency limit
async function runParallel(frames, concurrency = 4) {
  console.log(`--- PARALLEL (concurrency=${concurrency}) ---`);
  const start = Date.now();
  let totalOrders = 0;
  
  for (let i = 0; i < frames.length; i += concurrency) {
    const chunk = frames.slice(i, i + concurrency);
    const results = await Promise.all(chunk.map(runOCR));
    
    for (const r of results) {
      totalOrders += r.orders;
    }
    
    const progress = Math.min(i + concurrency, frames.length);
    process.stdout.write(`${progress}/${frames.length}... `);
  }
  
  const totalTime = Date.now() - start;
  console.log(`\nParallel: ${totalTime}ms (${(totalTime/1000).toFixed(1)}s) for ${frames.length} frames`);
  console.log(`Average: ${(totalTime/frames.length).toFixed(0)}ms per frame`);
  console.log(`Orders found: ${totalOrders}`);
  return { time: totalTime, orders: totalOrders };
}

// Run tests
async function main() {
  // Sequential
  const seq = await runSequential(frames);
  
  // Clean output buffer
  await new Promise(r => setTimeout(r, 500));
  console.log('');
  
  // Parallel with 4 concurrent
  const par4 = await runParallel(frames, 4);
  
  console.log('');
  console.log('=== COMPARISON ===');
  console.log(`Sequential: ${(seq.time/1000).toFixed(1)}s`);
  console.log(`Parallel 4: ${(par4.time/1000).toFixed(1)}s`);
  console.log(`Speedup: ${(seq.time/par4.time).toFixed(2)}x`);
  console.log(`Time saved: ${((seq.time - par4.time)/1000).toFixed(1)}s`);
}

main().catch(console.error);