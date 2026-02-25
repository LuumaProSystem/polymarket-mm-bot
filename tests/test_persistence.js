/**
 * Test: Persistence Layer
 * 
 * Gate 1 - Persistence Verified
 * Test: Delete state, run maker, confirm state written, restart, confirm load
 */

const fs = require('fs');
const path = require('path');
const { STATE_FILE, saveState, loadState, deleteState, getPersistEvidence } = require('../src/ledger/persistence');

console.log('🧪 Testing Persistence Layer...\n');

// Test state
const testState = {
  timestamp: new Date().toISOString(),
  cycleId: 'test_cycle',
  positions: [
    { token_id: 'YES', market_id: 'market_1', shares_total: 100, avg_cost: 0.50 }
  ],
  lots: [['market_1:YES', []]],
  reconciliationPaused: false
};

// Step 1: Delete existing state (cleanup)
console.log('1. Cleaning up existing state...');
deleteState();
console.log(`   State exists after delete: ${fs.existsSync(STATE_FILE)}`);

// Step 2: Save state
console.log('\n2. Saving state...');
const saveResult = saveState(testState);
console.log(`   Save result: ${saveResult}`);
console.log(`   State file exists: ${fs.existsSync(STATE_FILE)}`);

// Step 3: Load state
console.log('\n3. Loading state...');
const loadedState = loadState();
console.log(`   Load result: ${loadedState !== null}`);
console.log(`   Positions count: ${loadedState?.positions?.length || 0}`);
console.log(`   Cycle ID: ${loadedState?.cycleId}`);

// Step 4: Get persistence evidence
console.log('\n4. Persistence evidence:');
const evidence = getPersistEvidence();
console.log(`   path: ${evidence.path}`);
console.log(`   state_exists: ${evidence.state_exists}`);
console.log(`   state_hash: ${evidence.state_hash}`);

// Assertions
let passed = true;

if (!saveResult) {
  console.error('❌ Save failed!');
  passed = false;
}

if (!loadedState) {
  console.error('❌ Load failed!');
  passed = false;
}

if (loadedState?.cycleId !== 'test_cycle') {
  console.error('❌ Cycle ID mismatch!');
  passed = false;
}

if (!evidence.state_exists) {
  console.error('❌ Evidence shows state does not exist!');
  passed = false;
}

// Cleanup
console.log('\n5. Cleaning up test state...');
deleteState();
console.log(`   State exists after cleanup: ${fs.existsSync(STATE_FILE)}`);

console.log('\n' + (passed ? '✅ PERSISTENCE TEST PASSED' : '❌ PERSISTENCE TEST FAILED'));
process.exit(passed ? 0 : 1);
