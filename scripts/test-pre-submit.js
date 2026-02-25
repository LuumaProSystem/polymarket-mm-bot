/**
 * Test Pre-Submit dontCross Check
 * 
 * Tests:
 * 1. BUY order at price >= bestAsk → should be DROPPED with WOULD_CROSS_AT_SUBMIT
 * 2. SELL order at price <= bestBid → should be DROPPED with WOULD_CROSS_AT_SUBMIT
 * 3. BUY order at price < bestAsk → should be ACCEPTED
 * 4. SELL order at price > bestBid → should be ACCEPTED
 */

const ClobAdapter = require('../src/exec/clobAdapter');
const fs = require('fs');
const path = require('path');

// Mock evidence bundle
class MockEvidenceBundle {
  constructor(basePath) {
    this.basePath = basePath;
    this.folders = [];
  }
  createTradeFolder(prefix) {
    const folder = path.join(this.basePath, `${prefix}_${Date.now()}`);
    if (!fs.existsSync(folder)) {
      fs.mkdirSync(folder, { recursive: true });
    }
    this.folders.push(folder);
    return folder;
  }
  writeJson(folder, filename, data) {
    fs.writeFileSync(path.join(folder, filename), JSON.stringify(data, null, 2));
  }
  writeExecRequest(folder, data) { this.writeJson(folder, 'exec_request.json', data); }
  writeExecResponse(folder, data) { this.writeJson(folder, 'exec_response.json', data); }
  writeTiming(folder, data) { this.writeJson(folder, 'timing.json', data); }
  writeReconReport(folder, data) { this.writeJson(folder, 'recon.json', data); }
}

async function runTest() {
  console.log('🧪 Testing Pre-Submit dontCross Check...\n');
  
  const testDir = path.join(__dirname, '..', 'evidence', 'test_pre_submit');
  if (!fs.existsSync(testDir)) {
    fs.mkdirSync(testDir, { recursive: true });
  }
  
  const mockEvidence = new MockEvidenceBundle(testDir);
  const adapter = new ClobAdapter({
    simMode: true,
    evidence: mockEvidence
  });
  
  // Mock book state
  const bookState = {
    'token_123': {
      bestBid: 0.45,
      bestAsk: 0.55
    }
  };
  
  const results = [];
  
  // Test 1: BUY order at price >= bestAsk (should CROSS)
  console.log('Test 1: BUY order at price >= bestAsk');
  const result1 = await adapter.placeOrder({
    tokenId: 'token_123',
    side: 'BUY',
    price: 0.60,  // >= 0.55 bestAsk → should DROP
    size: 10
  }, { bookState });
  console.log(`  Result: ${result1.blocked ? '❌ BLOCKED' : '✅ ACCEPTED'}`);
  console.log(`  Reason: ${result1.reason || 'N/A'}`);
  results.push({ test: 'BUY_price_ge_bestAsk', expected: 'blocked', actual: result1.blocked ? 'blocked' : 'accepted', reason: result1.reason });
  
  // Test 2: SELL order at price <= bestBid (should CROSS)
  console.log('\nTest 2: SELL order at price <= bestBid');
  const result2 = await adapter.placeOrder({
    tokenId: 'token_123',
    side: 'SELL',
    price: 0.40,  // <= 0.45 bestBid → should DROP
    size: 10
  }, { bookState });
  console.log(`  Result: ${result2.blocked ? '❌ BLOCKED' : '✅ ACCEPTED'}`);
  console.log(`  Reason: ${result2.reason || 'N/A'}`);
  results.push({ test: 'SELL_price_le_bestBid', expected: 'blocked', actual: result2.blocked ? 'blocked' : 'accepted', reason: result2.reason });
  
  // Test 3: BUY order at price < bestAsk (should PASS)
  console.log('\nTest 3: BUY order at price < bestAsk');
  const result3 = await adapter.placeOrder({
    tokenId: 'token_123',
    side: 'BUY',
    price: 0.50,  // < 0.55 bestAsk → should ACCEPT
    size: 10
  }, { bookState });
  console.log(`  Result: ${result3.blocked ? '❌ BLOCKED' : '✅ ACCEPTED'}`);
  console.log(`  Reason: ${result3.reason || 'N/A'}`);
  results.push({ test: 'BUY_price_lt_bestAsk', expected: 'accepted', actual: result3.blocked ? 'blocked' : 'accepted', reason: result3.reason });
  
  // Test 4: SELL order at price > bestBid (should PASS)
  console.log('\nTest 4: SELL order at price > bestBid');
  const result4 = await adapter.placeOrder({
    tokenId: 'token_123',
    side: 'SELL',
    price: 0.50,  // > 0.45 bestBid → should ACCEPT
    size: 10
  }, { bookState });
  console.log(`  Result: ${result4.blocked ? '❌ BLOCKED' : '✅ ACCEPTED'}`);
  console.log(`  Reason: ${result4.reason || 'N/A'}`);
  results.push({ test: 'SELL_price_gt_bestBid', expected: 'accepted', actual: result4.blocked ? 'blocked' : 'accepted', reason: result4.reason });
  
  // Test 5: Order for unknown token (should DROP with BOOK_STATE_MISSING)
  console.log('\nTest 5: Order for unknown token');
  const result5 = await adapter.placeOrder({
    tokenId: 'unknown_token',
    side: 'BUY',
    price: 0.50,
    size: 10
  }, { bookState });
  console.log(`  Result: ${result5.blocked ? '❌ BLOCKED' : '✅ ACCEPTED'}`);
  console.log(`  Reason: ${result5.reason || 'N/A'}`);
  results.push({ test: 'unknown_token', expected: 'blocked', actual: result5.blocked ? 'blocked' : 'accepted', reason: result5.reason });
  
  // Summary
  console.log('\n📊 Test Summary:');
  console.log('='.repeat(60));
  let passed = 0;
  let failed = 0;
  
  for (const r of results) {
    const status = r.expected === r.actual ? '✅ PASS' : '❌ FAIL';
    if (r.expected === r.actual) passed++; else failed++;
    console.log(`${status} | ${r.test}`);
    console.log(`       Expected: ${r.expected}, Actual: ${r.actual}`);
    if (r.reason) console.log(`       Reason: ${r.reason}`);
  }
  
  console.log('='.repeat(60));
  console.log(`Total: ${passed} passed, ${failed} failed`);
  
  // Write summary
  const summary = {
    timestamp: new Date().toISOString(),
    results,
    summary: { passed, failed, total: results.length }
  };
  fs.writeFileSync(path.join(testDir, 'test_summary.json'), JSON.stringify(summary, null, 2));
  
  // Find and display pre_submit_check.json files
  console.log('\n📁 Evidence Files:');
  for (const folder of mockEvidence.folders) {
    const preSubmitFile = path.join(folder, 'pre_submit_check.json');
    if (fs.existsSync(preSubmitFile)) {
      const content = JSON.parse(fs.readFileSync(preSubmitFile, 'utf8'));
      console.log(`\n  ${path.basename(folder)}/pre_submit_check.json:`);
      console.log(`    Intent: ${content.intent.side} @ ${content.intent.price}`);
      console.log(`    Outcome: ${content.outcome}`);
      if (content.dropReason) console.log(`    Drop Reason: ${content.dropReason}`);
      console.log(`    Book State: bid=${content.bookState?.bestBid}, ask=${content.bookState?.bestAsk}`);
    }
  }
  
  console.log('\n✅ Test complete!');
  process.exit(failed > 0 ? 1 : 0);
}

runTest().catch(err => {
  console.error('Test failed:', err);
  process.exit(1);
});
