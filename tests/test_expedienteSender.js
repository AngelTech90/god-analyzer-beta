const assert = require('assert');
const path = require('path');
const fs = require('fs');

// ── We test the PURE LOGIC of ExpedienteSender (no Playwright) ──

const PROJECT_ROOT = path.resolve(__dirname, '..');
const EXPEDIENTES_DIR = path.join(PROJECT_ROOT, 'data/expedientes');

// We'll require the module AFTER writing it — for now define expected behavior
let ExpedienteSender;

try {
  ExpedienteSender = require('../src/skills/expedienteSender');
} catch (e) {
  console.error('❌ Module not found: src/skills/expedienteSender.js');
  console.error('   Write the module first, then re-run this test.');
  process.exit(1);
}

let passed = 0;
let failed = 0;

function test(name, fn) {
  try {
    fn();
    console.log(`  ✅ ${name}`);
    passed++;
  } catch (e) {
    console.log(`  ❌ ${name}`);
    console.log(`     ${e.message}`);
    failed++;
  }
}

// ════════════════════════════════════════════════════════
// 1. resolveDestination()
// ════════════════════════════════════════════════════════
console.log('\n── resolveDestination() ──');

test('"T_" maps to "operativa binance contabilidad"', () => {
  const dest = ExpedienteSender.resolveDestination('T_');
  assert.strictEqual(dest, 'operativa binance contabilidad');
});

test('Any other sender maps to their unsanitized name', () => {
  const dest = ExpedienteSender.resolveDestination('Gabriel_Pinzon_P2P_Mastery_CTID');
  assert.strictEqual(dest, 'Gabriel Pinzon P2P Mastery CTID');
});

test('Single word sender stays as-is', () => {
  const dest = ExpedienteSender.resolveDestination('Carlos');
  assert.strictEqual(dest, 'Carlos');
});

test('Sender with multiple underscores unsanitizes correctly', () => {
  const dest = ExpedienteSender.resolveDestination('Juan_Pablo_Lopez');
  assert.strictEqual(dest, 'Juan Pablo Lopez');
});

// ════════════════════════════════════════════════════════
// 2. findLatestExpediente()
// ════════════════════════════════════════════════════════
console.log('\n── findLatestExpediente() ──');

test('Returns null for non-existent sender', () => {
  const result = ExpedienteSender.findLatestExpediente('NONEXISTENT_SENDER_999');
  assert.strictEqual(result, null);
});

test('Returns the most recent JSON for T_', () => {
  // T_ has 2026-04-19.json and 2026-04-21.json — should pick 2026-04-21
  const result = ExpedienteSender.findLatestExpediente('T_');
  if (result === null) {
    // If data doesn't exist on this machine, skip gracefully
    console.log('     ⚠️  SKIPPED (no T_ data on disk)');
    return;
  }
  assert.ok(result.endsWith('.json'), 'Should end with .json');
  assert.ok(fs.existsSync(result), 'File should exist on disk');
  // The filename should be the most recent date
  const basename = path.basename(result);
  assert.strictEqual(basename, '2026-04-21.json');
});

test('Returns full absolute path', () => {
  const result = ExpedienteSender.findLatestExpediente('T_');
  if (result === null) {
    console.log('     ⚠️  SKIPPED (no T_ data on disk)');
    return;
  }
  assert.ok(path.isAbsolute(result), 'Path should be absolute');
});

// ════════════════════════════════════════════════════════
// 3. buildSendPlan() — orchestrates destination + file
// ════════════════════════════════════════════════════════
console.log('\n── buildSendPlan() ──');

test('T_ plan: goes to "operativa binance contabilidad"', () => {
  const plan = ExpedienteSender.buildSendPlan('T_');
  if (plan === null) {
    console.log('     ⚠️  SKIPPED (no T_ data on disk)');
    return;
  }
  assert.strictEqual(plan.destination, 'operativa binance contabilidad');
  assert.ok(plan.filePath.endsWith('.json'));
  assert.strictEqual(plan.sender, 'T_');
});

test('Other sender plan: goes to their unsanitized name', () => {
  const plan = ExpedienteSender.buildSendPlan('Gabriel_Pinzon_P2P_Mastery_CTID');
  if (plan === null) {
    console.log('     ⚠️  SKIPPED (no data on disk)');
    return;
  }
  assert.strictEqual(plan.destination, 'Gabriel Pinzon P2P Mastery CTID');
});

test('Non-existent sender returns null', () => {
  const plan = ExpedienteSender.buildSendPlan('GHOST_USER_404');
  assert.strictEqual(plan, null);
});

// ════════════════════════════════════════════════════════
// RESULTS
// ════════════════════════════════════════════════════════
console.log(`\n══ RESULTS: ${passed} passed, ${failed} failed ══\n`);
process.exit(failed > 0 ? 1 : 0);
