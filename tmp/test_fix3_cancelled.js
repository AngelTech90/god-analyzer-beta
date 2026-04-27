/**
 * TEST: Fix 3 - Cancelled Order Detection
 * 
 * Problem: The 922.36 USDT order is marked as "Cancelado" in the OCR,
 * but is_cancelled is coming as false in the final output.
 * 
 * Analysis from code:
 * - Python list_view.py line 49: sets order["status"] = "Cancelado"
 * - JS accountingBot.js line 850: sets is_cancelled based on ocr.status
 * 
 * The logic looks correct: is_cancelled: (ocr.status === 'Cancelado' || ocr.status === 'Cancelada')
 * 
 * Possible issues:
 * 1. The status is not being passed from Python to JS correctly
 * 2. The status is being overwritten somewhere
 * 3. The OCR is not detecting "Cancelado" correctly
 * 
 * Let's test the current logic and see what happens with different status values.
 */

const testCases = [
  // Case 1: Should be marked as cancelled
  { status: "Cancelado", expected_cancelled: true, label: "status='Cancelado'" },
  { status: "Cancelada", expected_cancelled: true, label: "status='Cancelada'" },
  { status: "CANCELADO", expected_cancelled: true, label: "status='CANCELADO' (uppercase)" },
  { status: "cancelado", expected_cancelled: true, label: "status='cancelado' (lowercase)" },
  
  // Case 2: Should NOT be marked as cancelled
  { status: "Completado", expected_cancelled: false, label: "status='Completado'" },
  { status: "completado", expected_cancelled: false, label: "status='completado' (lowercase)" },
  { status: null, expected_cancelled: false, label: "status=null" },
  { status: undefined, expected_cancelled: false, label: "status=undefined" },
  { status: "", expected_cancelled: false, label: "status='' (empty)" },
];

// Current JS logic from accountingBot.js line 850
function current_is_cancelled(ocr_status) {
  return (ocr_status === 'Cancelado' || ocr_status === 'Cancelada');
}

// Better logic: case-insensitive
function improved_is_cancelled(ocr_status) {
  if (!ocr_status) return false;
  const s = String(ocr_status).toLowerCase();
  return s === 'cancelado' || s === 'cancelada';
}

console.log("=== TEST: Fix 3 - Cancelled Detection ===\n");

console.log("Current logic: status === 'Cancelado' || status === 'Cancelada'");
console.log("-".repeat(60));
testCases.forEach(tc => {
  const result = current_is_cancelled(tc.status);
  const pass = result === tc.expected_cancelled;
  console.log(`${pass ? '✅' : '❌'} ${tc.label}: is_cancelled=${result} (expected ${tc.expected_cancelled})`);
});

console.log("\nImproved logic: toLowerCase() check");
console.log("-".repeat(60));
testCases.forEach(tc => {
  const result = improved_is_cancelled(tc.status);
  const pass = result === tc.expected_cancelled;
  console.log(`${pass ? '✅' : '❌'} ${tc.label}: is_cancelled=${result} (expected ${tc.expected_cancelled})`);
});

// Now let's test the actual data from the extracted orders
console.log("\n=== REAL DATA TEST ===");
console.log("Checking extracted orders for cancelled status...\n");

const fs = require('fs');
const data = JSON.parse(fs.readFileSync('data/expedientes/T__test_video/2026-04-21.json', 'utf8'));

const salesWithIssues = data.orders.filter(o => 
  o.order_type === 'Vender' && 
  (o.usdt_amount === 922.36 || o.order_number?.includes('228748726441591971'))
);

console.log("Orders matching 922.36 sale:");
salesWithIssues.forEach(o => {
  console.log(`  usdt: ${o.usdt_amount}, status: '${o.status}', is_cancelled: ${o.is_cancelled}`);
  console.log(`  order_number: ${o.order_number}`);
  console.log(`  image_path: ${o.image_path}`);
  console.log();
});

// Check all sales for their status
console.log("All sales in expediente:");
data.orders.filter(o => o.order_type === 'Vender').forEach(o => {
  console.log(`  ${o.usdt_amount} USDT | status='${o.status}' | is_cancelled=${o.is_cancelled} | ${o.order_number?.slice(0,20)}`);
});

console.log("\n=== CONCLUSION ===");
console.log("Current logic is correct for exact 'Cancelado'/'Cancelada'");
console.log("But if OCR returns null/empty, is_cancelled defaults to false");
console.log("Check if the actual OCR output has status='Cancelado' for 922.36");