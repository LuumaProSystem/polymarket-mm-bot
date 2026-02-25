/**
 * Test: FIFO Lot Engine Correctness
 * 
 * Gate 2 - FIFO Correctness
 * Test: sell 30 from 100 buy ⇒ remaining 70 with correct realized PnL
 */

const { createLot, matchFIFO, updateLotsAfterSell } = require('../src/ledger/lots');

console.log('🧪 Testing FIFO Lot Engine...\n');

// Test case: Buy 100 shares at $0.50, then sell 30 shares at $0.60
const buyFill = {
  fill_id: 'fill_001',
  ts: Date.now(),
  market_id: 'market_abc',
  token_id: 'YES',
  side: 'BUY',
  price: 0.50,
  shares: 100,
  notional_usdc: 50,
  fee_usdc: 0,
  fee_shares: 0
};

const sellFill = {
  fill_id: 'fill_002',
  ts: Date.now() + 1000,
  market_id: 'market_abc',
  token_id: 'YES',
  side: 'SELL',
  price: 0.60,
  shares: 30,
  notional_usdc: 18,
  fee_usdc: 0.05
};

// Step 1: Create buy lot
const buyLot = createLot(buyFill);
console.log('1. Created buy lot:');
console.log(`   shares_remaining: ${buyLot.shares_remaining}`);
console.log(`   cost_basis_usdc_total: ${buyLot.cost_basis_usdc_total}`);
console.log(`   avg_cost: ${buyLot.avg_cost}`);

// Step 2: Match sell against buy lot (FIFO)
const matchResult = matchFIFO([buyLot], sellFill);
console.log('\n2. FIFO match result:');
console.log(`   success: ${matchResult.success}`);
console.log(`   realizedPnL: ${matchResult.realizedPnL.toFixed(4)}`);

// Expected: proceeds = 30 * 0.60 - 0.05 = 17.95
// cost_basis = 0.50 * 30 = 15.00
// realizedPnL = 17.95 - 15.00 = 2.95
const expectedPnL = (30 * 0.60 - 0.05) - (0.50 * 30);
console.log(`   expectedPnL: ${expectedPnL.toFixed(4)}`);

// Step 3: Update lots after sell
const updatedLots = updateLotsAfterSell([buyLot], matchResult.matchedLots);
console.log('\n3. Updated lot after sell:');
console.log(`   shares_remaining: ${updatedLots[0]?.shares_remaining}`);
console.log(`   expected: 70`);

// Assertions
let passed = true;

if (Math.abs(matchResult.realizedPnL - expectedPnL) > 0.01) {
  console.error('❌ PnL mismatch!');
  passed = false;
}

if (Math.abs(updatedLots[0]?.shares_remaining - 70) > 0.01) {
  console.error('❌ Remaining shares mismatch!');
  passed = false;
}

if (!matchResult.success) {
  console.error('❌ FIFO match failed!');
  passed = false;
}

console.log('\n' + (passed ? '✅ FIFO TEST PASSED' : '❌ FIFO TEST FAILED'));
process.exit(passed ? 0 : 1);
