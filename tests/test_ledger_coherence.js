/**
 * test_ledger_coherence.js - Module 9 Ledger Coherence Test
 * 
 * Tests that ledger updates match fills and evidence artifacts are correct.
 * Day 1: Tests with synthetic SIM fills.
 */

const fs = require('fs').promises;
const path = require('path');
const { LedgerStore } = require('../src/ledger/ledgerStore');
const { LedgerIngest } = require('../src/ledger/ledgerIngest');

// Test configuration
const TEST_CONFIG = {
  evidencePath: path.join(__dirname, '..', 'evidence', 'test_ledger_coherence'),
  cycleCount: 5,
  simFillProbability: 0.5 // 50% chance of SIM fill per cycle for testing
};

/**
 * Generate a synthetic SIM fill for testing
 */
function generateSimFill(cycleId, tokenId = 'YES_123', marketId = 'market_123') {
  const side = Math.random() > 0.5 ? 'BUY' : 'SELL';
  const shares = Math.floor(Math.random() * 5) + 1;
  const price = (Math.random() * 0.6) + 0.2; // 0.2 to 0.8
  
  return {
    fill_id: `sim_fill_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`,
    ts: Date.now(),
    market_id: marketId,
    token_id: tokenId,
    side: side,
    price: price,
    shares: shares,
    notional_usdc: price * shares,
    fee_usdc: 0,
    fee_shares: 0,
    order_id: `sim_order_${cycleId}`,
    batch_id: null,
    run_id: `sim_run_${cycleId}`,
    mode: 'SIM',
    source: 'SIM_FILL'
  };
}

/**
 * Run ledger coherence test
 */
async function runLedgerCoherenceTest() {
  console.log('🧪 Running Ledger Coherence Test...');
  
  let ledgerStore;
  let ledgerIngest;
  
  try {
    // Clean up previous test evidence
    await fs.rm(TEST_CONFIG.evidencePath, { recursive: true, force: true });
    await fs.mkdir(TEST_CONFIG.evidencePath, { recursive: true });
    
    // Initialize ledger store
    ledgerStore = new LedgerStore({ evidenceDir: TEST_CONFIG.evidencePath });
    ledgerStore.setCycleId('cycle_0');
    
    // Initialize ledger ingest
    ledgerIngest = new LedgerIngest(ledgerStore);
    ledgerIngest.configureSimFills({
      enabled: true,
      probability: TEST_CONFIG.simFillProbability
    });
    
    const testResults = {
      cyclesProcessed: 0,
      simFillsGenerated: 0,
      fillsIngested: 0,
      evidenceFilesWritten: 0,
      assertions: {
        passed: 0,
        failed: 0,
        details: []
      }
    };
    
    // Process test cycles
    for (let i = 1; i <= TEST_CONFIG.cycleCount; i++) {
      const cycleId = `cycle_${i}`;
      const cyclePath = path.join(TEST_CONFIG.evidencePath, cycleId);
      
      await fs.mkdir(cyclePath, { recursive: true });
      
      // Update ledger store with current cycle ID
      ledgerStore.setCycleId(cycleId);
      
      // Generate and potentially ingest SIM fills
      if (Math.random() < TEST_CONFIG.simFillProbability) {
        const simFill = generateSimFill(cycleId);
        testResults.simFillsGenerated++;
        
        // Ingest the SIM fill
        const result = ledgerIngest.ingestFill(simFill);
        if (result.success) {
          testResults.fillsIngested++;
        }
      }
      
      // Write ledger evidence artifacts
      const writtenFiles = await ledgerStore.writeEvidence(cyclePath);
      if (writtenFiles) {
        testResults.evidenceFilesWritten += 3; // ledger_state, ledger_events, reconciliation_stub
      }
      
      testResults.cyclesProcessed++;
      
      console.log(`  Cycle ${i}: ${testResults.simFillsGenerated > testResults.cyclesProcessed ? 1 : 0} SIM fills generated`);
    }
    
    // Run assertions
    await runAssertions(testResults, ledgerStore);
    
    // Print summary
    console.log('\n📊 Test Summary:');
    console.log(`  Cycles processed: ${testResults.cyclesProcessed}`);
    console.log(`  SIM fills generated: ${testResults.simFillsGenerated}`);
    console.log(`  Fills ingested: ${testResults.fillsIngested}`);
    console.log(`  Evidence files written: ${testResults.evidenceFilesWritten}`);
    console.log(`  Assertions: ${testResults.assertions.passed} passed, ${testResults.assertions.failed} failed`);
    
    if (testResults.assertions.failed === 0) {
      console.log('✅ All tests PASSED');
      return true;
    } else {
      console.log('❌ Some tests FAILED');
      return false;
    }
    
  } catch (error) {
    console.error('❌ Test failed with error:', error);
    return false;
  }
}

/**
 * Run test assertions
 */
async function runAssertions(testResults, ledgerStore) {
  const assertions = testResults.assertions;
  
  // Assertion 1: At least one cycle processed
  assert(assertions, 'At least one cycle processed', 
    testResults.cyclesProcessed > 0, 
    `Expected cycles > 0, got ${testResults.cyclesProcessed}`);
  
  // Assertion 2: Evidence files exist for each cycle
  for (let i = 1; i <= testResults.cyclesProcessed; i++) {
    const cyclePath = path.join(TEST_CONFIG.evidencePath, `cycle_${i}`);
    
    const stateExists = await fileExists(path.join(cyclePath, 'ledger_state.json'));
    const eventsExists = await fileExists(path.join(cyclePath, 'ledger_events.json'));
    const stubExists = await fileExists(path.join(cyclePath, 'reconciliation_stub.json'));
    
    assert(assertions, `Cycle ${i} evidence files exist`,
      stateExists && eventsExists && stubExists,
      `Missing evidence files in ${cyclePath}`);
    
    if (stateExists) {
      // Assertion 3: ledger_state.json has valid schema
      const stateContent = await fs.readFile(path.join(cyclePath, 'ledger_state.json'), 'utf8');
      const state = JSON.parse(stateContent);
      
      assert(assertions, `Cycle ${i} ledger_state.json has timestamp`,
        state.timestamp && typeof state.timestamp === 'string',
        `Missing timestamp in ledger_state.json`);
      
      assert(assertions, `Cycle ${i} ledger_state.json has cycleId`,
        state.cycleId && state.cycleId === `cycle_${i}`,
        `Invalid cycleId in ledger_state.json: ${state.cycleId}`);
      
      assert(assertions, `Cycle ${i} ledger_state.json has positions array`,
        Array.isArray(state.positions),
        `positions is not an array in ledger_state.json`);
      
      assert(assertions, `Cycle ${i} ledger_state.json has totals object`,
        state.totals && typeof state.totals === 'object',
        `Missing totals in ledger_state.json`);
    }
    
    if (eventsExists) {
      // Assertion 4: ledger_events.json has valid schema
      const eventsContent = await fs.readFile(path.join(cyclePath, 'ledger_events.json'), 'utf8');
      const events = JSON.parse(eventsContent);
      
      assert(assertions, `Cycle ${i} ledger_events.json has eventCount`,
        typeof events.eventCount === 'number',
        `Missing eventCount in ledger_events.json`);
      
      assert(assertions, `Cycle ${i} ledger_events.json has events array`,
        Array.isArray(events.events),
        `events is not an array in ledger_events.json`);
    }
    
    if (stubExists) {
      // Assertion 5: reconciliation_stub.json has stub status
      const stubContent = await fs.readFile(path.join(cyclePath, 'reconciliation_stub.json'), 'utf8');
      const stub = JSON.parse(stubContent);
      
      assert(assertions, `Cycle ${i} reconciliation_stub.json has STUB status`,
        stub.status === 'STUB',
        `Invalid status in reconciliation_stub.json: ${stub.status}`);
    }
  }
  
  // Assertion 6: If fills were generated, ledger events should reflect them
  if (testResults.simFillsGenerated > 0) {
    let totalEvents = 0;
    for (let i = 1; i <= testResults.cyclesProcessed; i++) {
      const eventsPath = path.join(TEST_CONFIG.evidencePath, `cycle_${i}`, 'ledger_events.json');
      if (await fileExists(eventsPath)) {
        const eventsContent = await fs.readFile(eventsPath, 'utf8');
        const events = JSON.parse(eventsContent);
        totalEvents += events.eventCount;
      }
    }
    
    assert(assertions, 'Total ledger events match SIM fills generated',
      totalEvents >= testResults.simFillsGenerated,
      `Expected at least ${testResults.simFillsGenerated} events, got ${totalEvents}`);
  }
}

/**
 * Check if file exists
 */
async function fileExists(filePath) {
  try {
    await fs.access(filePath);
    return true;
  } catch {
    return false;
  }
}

/**
 * Assertion helper
 */
function assert(assertions, description, condition, failureMessage) {
  if (condition) {
    assertions.passed++;
    assertions.details.push({ description, status: 'PASS' });
    console.log(`  ✅ ${description}`);
  } else {
    assertions.failed++;
    assertions.details.push({ description, status: 'FAIL', message: failureMessage });
    console.log(`  ❌ ${description}: ${failureMessage}`);
  }
}

/**
 * Main test runner
 */
async function main() {
  console.log('🚀 Starting Module 9 Ledger Coherence Test');
  console.log('===========================================\n');
  
  const startTime = Date.now();
  const passed = await runLedgerCoherenceTest();
  const duration = Date.now() - startTime;
  
  console.log(`\n⏱️  Test duration: ${duration}ms`);
  
  if (passed) {
    console.log('\n🎉 All coherence tests PASSED!');
    process.exit(0);
  } else {
    console.log('\n💥 Some coherence tests FAILED!');
    process.exit(1);
  }
}

// Run tests if called directly
if (require.main === module) {
  main().catch(error => {
    console.error('Unhandled error in test:', error);
    process.exit(1);
  });
}

module.exports = { runLedgerCoherenceTest };
