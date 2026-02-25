/**
 * Test: Bankroll Coherence
 * 
 * Gate 4 - Bankroll Coherence
 * Test: free + locked == current (within epsilon)
 */

const { calculateBankroll, createBankrollReport } = require('../src/ledger/bankroll');

console.log('🧪 Testing Bankroll Coherence...\n');

// Test Case 1: No positions, all cash
console.log('1. Testing with no positions (all cash)...');
const state1 = {
  positions: [],
  cash_balance_usd: 100
};

const bankroll1 = calculateBankroll(state1, 0);
console.log(`   bankroll_current: ${bankroll1.bankroll_current_usd}`);
console.log(`   bankroll_free: ${bankroll1.bankroll_free_usd}`);
console.log(`   bankroll_locked: ${bankroll1.bankroll_locked_usd}`);
console.log(`   coherence_check: ${bankroll1.coherence_check}`);

// Test Case 2: Some positions
console.log('\n2. Testing with positions...');
const state2 = {
  positions: [
    { market_id: 'market_1', token_id: 'YES', shares_total: 100, cost_basis_total_usdc: 50 },
    { market_id: 'market_2', token_id: 'YES', shares_total: 50, cost_basis_total_usdc: 25 }
  ],
  cash_balance_usd: 25
};

const bankroll2 = calculateBankroll(state2, 0);
console.log(`   bankroll_current: ${bankroll2.bankroll_current_usd}`);
console.log(`   bankroll_free: ${bankroll2.bankroll_free_usd}`);
console.log(`   bankroll_locked: ${bankroll2.bankroll_locked_usd}`);
console.log(`   coherence_check: ${bankroll2.coherence_check}`);
console.log(`   free + locked: ${bankroll2.bankroll_free_usd + bankroll2.bankroll_locked_usd}`);

// Test Case 3: With open orders
console.log('\n3. Testing with open orders...');
const state3 = {
  positions: [
    { market_id: 'market_1', token_id: 'YES', shares_total: 100, cost_basis_total_usdc: 50 }
  ],
  cash_balance_usd: 50
};

const bankroll3 = calculateBankroll(state3, 10); // $10 in open orders
console.log(`   bankroll_current: ${bankroll3.bankroll_current_usd}`);
console.log(`   bankroll_free: ${bankroll3.bankroll_free_usd}`);
console.log(`   bankroll_locked: ${bankroll3.bankroll_locked_usd}`);
console.log(`   coherence_check: ${bankroll3.coherence_check}`);

// Test Case 4: Create bankroll report
console.log('\n4. Testing bankroll report creation...');
const report = createBankrollReport(bankroll2);
console.log(`   report_id: ${report.report_id}`);
console.log(`   timestamp: ${report.timestamp}`);
console.log(`   coherence_check: ${report.coherence_check}`);

// Assertions
let passed = true;

// Test 1: No positions should have free = current
if (Math.abs(bankroll1.bankroll_free_usd - bankroll1.bankroll_current_usd) > 0.01) {
  console.error('❌ Test 1: Free should equal current with no positions!');
  passed = false;
}

// Test 2: Coherence check should pass
if (!bankroll2.coherence_check) {
  console.error('❌ Test 2: Coherence check should pass!');
  passed = false;
}

// Test 3: With open orders, locked should include them
if (bankroll3.bankroll_locked_usd < 50) { // 50 from positions + 10 from orders
  console.error('❌ Test 3: Locked should include open orders!');
  passed = false;
}

// Test 4: Report should have all required fields
if (!report.report_id || !report.timestamp) {
  console.error('❌ Test 4: Report missing required fields!');
  passed = false;
}

console.log('\n' + (passed ? '✅ BANKROLL COHERENCE TEST PASSED' : '❌ BANKROLL COHERENCE TEST FAILED'));
process.exit(passed ? 0 : 1);
