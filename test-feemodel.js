#!/usr/bin/env node

/**
 * FeeModel Test & Proof Generator
 * Tests the FeeModel module with live API and generates proof bundle
 */

const { getFeeRateBps, isFeeEnabled, computeFeeDrag, getCacheStatus, clearCache } = require('./src/fee/feeModel');
const EvidenceBundle = require('./src/evidence/evidenceBundle');

async function runTest() {
  console.log('🧪 FeeModel Test Started\n');
  
  const evidence = new EvidenceBundle('./evidence');
  
  // Test token ID (example - Polymarket US Presidential Election)
  const testTokenId = '86490604-7f67-4d3e-8b7a-7c8f5a3b2c1d'; // Example token
  
  console.log(`📋 Testing with token: ${testTokenId}`);
  
  // Create proof bundle folder
  const folder = evidence.createTradeFolder('fee_test');
  
  // Test 1: Fetch fee rate
  console.log('\n--- Test 1: Fetch Fee Rate ---');
  const feeData = await getFeeRateBps(testTokenId);
  
  evidence.writeJson(folder, 'test_1_fetch_fee.json', {
    test: 'fetch_fee_rate',
    tokenId: testTokenId,
    result: feeData,
    timestamp: new Date().toISOString()
  });
  
  console.log('Result:', feeData);
  
  // Test 2: Check if fee enabled
  console.log('\n--- Test 2: Is Fee Enabled ---');
  const feeEnabled = await isFeeEnabled(testTokenId);
  
  evidence.writeJson(folder, 'test_2_fee_enabled.json', {
    test: 'is_fee_enabled',
    tokenId: testTokenId,
    result: feeEnabled,
    timestamp: new Date().toISOString()
  });
  
  console.log('Fee enabled:', feeEnabled);
  
  // Test 3: Compute fee drag
  console.log('\n--- Test 3: Compute Fee Drag ---');
  const testPrice = 0.55;
  const testSize = 100;
  const testFeeRate = feeData?.feeRateBps || 250; // Default 2.5% if unknown
  
  const feeDrag = computeFeeDrag(testPrice, testSize, testFeeRate);
  
  evidence.writeJson(folder, 'test_3_fee_drag.json', {
    test: 'compute_fee_drag',
    inputs: { price: testPrice, size: testSize, feeRateBps: testFeeRate },
    result: feeDrag,
    timestamp: new Date().toISOString()
  });
  
  console.log(`Fee drag on $${testSize} at $${testPrice} with ${testFeeRate}bps: $${feeDrag.toFixed(4)}`);
  
  // Test 4: Cache status
  console.log('\n--- Test 4: Cache Status ---');
  const cacheStatus = getCacheStatus();
  
  evidence.writeJson(folder, 'test_4_cache_status.json', {
    test: 'cache_status',
    result: cacheStatus,
    timestamp: new Date().toISOString()
  });
  
  console.log('Cache status:', cacheStatus);
  
  // Write final proof summary
  evidence.writeJson(folder, 'proof_summary.json', {
    phase: 'Phase 1 - FeeModel & Evidence Bundle',
    tests_passed: feeData !== null,
    fee_rate_fetched: feeData?.feeRateBps !== undefined,
    fee_enabled_check: typeof feeEnabled === 'boolean',
    fee_drag_computed: typeof feeDrag === 'number',
    evidence_folder: folder,
    timestamp: new Date().toISOString()
  });
  
  console.log('\n✅ FeeModel Test Complete');
  console.log(`📁 Evidence folder: ${folder}`);
  
  // List evidence files
  const fs = require('fs');
  const files = fs.readdirSync(folder);
  console.log('\n📄 Evidence files:');
  files.forEach(f => console.log(`   - ${f}`));
}

runTest().catch(console.error);
