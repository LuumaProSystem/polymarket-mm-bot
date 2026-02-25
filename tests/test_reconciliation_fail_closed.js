/**
 * Test: Reconciliation Fail-Closed
 * 
 * Gate 3 - Fail-Closed
 * Test: Force synthetic mismatch, ensure action = PAUSE_TRADING
 */

const { reconcileIncremental, reconcilePeriodic } = require('../src/ledger/reconciliation');

console.log('🧪 Testing Reconciliation Fail-Closed...\n');

// Test Case 1: Incremental reconciliation with mismatch
console.log('1. Testing INCREMENTAL with position mismatch...');
const ledgerState1 = {
  positions: [
    { market_id: 'market_1', token_id: 'YES', shares_total: 100 }
  ],
  cash_balance_usd: 100
};

const externalStateWithMismatch = {
  positions: [
    { market_id: 'market_1', token_id: 'YES', shares_total: 50 } // Mismatch!
  ],
  bankroll: 100
};

const result1 = reconcileIncremental(ledgerState1, externalStateWithMismatch);
console.log(`   reconciled: ${result1.reconciled}`);
console.log(`   action: ${result1.action}`);
console.log(`   mismatch_severity: ${result1.mismatch_severity}`);
console.log(`   mismatch_reasons: ${result1.mismatch_reasons.join(', ')}`);

// Test Case 2: Incremental with no mismatch
console.log('\n2. Testing INCREMENTAL with no mismatch...');
const ledgerState2 = {
  positions: [
    { market_id: 'market_1', token_id: 'YES', shares_total: 100 }
  ],
  cash_balance_usd: 100
};

const externalStateNoMismatch = {
  positions: [
    { market_id: 'market_1', token_id: 'YES', shares_total: 100 }
  ],
  cashBalance: 100,
  bankroll: 100
};

const result2 = reconcileIncremental(ledgerState2, externalStateNoMismatch);
console.log(`   reconciled: ${result2.reconciled}`);
console.log(`   action: ${result2.action}`);

// Test Case 3: Periodic with severe mismatch
console.log('\n3. Testing PERIODIC with severe mismatch...');
const ledgerState3 = {
  positions: [
    { market_id: 'market_1', token_id: 'YES', shares_total: 100 }
  ],
  cash_balance_usd: 100
};

const externalStateSevere = {
  positions: [],
  balances: { USDC: 50 },
  rebuiltPositions: [
    { market_id: 'market_1', token_id: 'YES', shares_total: 200, cost_basis_total_usdc: 100 }
  ]
};

const result3 = reconcilePeriodic(ledgerState3, externalStateSevere);
console.log(`   reconciled: ${result3.reconciled}`);
console.log(`   action: ${result3.action}`);
console.log(`   mismatch_severity: ${result3.mismatch_severity}`);

// Assertions
let passed = true;

// Test 1: Mismatch should trigger PAUSE
if (result1.action !== 'PAUSE_TRADING') {
  console.error('❌ Test 1: Expected PAUSE_TRADING on mismatch!');
  passed = false;
}

// Test 2: No mismatch should allow CONTINUE
if (result2.action !== 'CONTINUE') {
  console.error('❌ Test 2: Expected CONTINUE when no mismatch!');
  passed = false;
}

// Test 3: Severe mismatch should trigger PAUSE
if (result3.action !== 'PAUSE_TRADING') {
  console.error('❌ Test 3: Expected PAUSE_TRADING on severe mismatch!');
  passed = false;
}

// Test 4: Fail-closed - any P0 severity = PAUSE
if (result3.mismatch_severity !== 'P0' && result3.mismatch_severity !== 'WARN') {
  console.error('❌ Test 4: Expected P0 or WARN severity!');
  passed = false;
}

console.log('\n' + (passed ? '✅ RECONCILIATION FAIL-CLOSED TEST PASSED' : '❌ RECONCILIATION FAIL-CLOSED TEST FAILED'));
process.exit(passed ? 0 : 1);
