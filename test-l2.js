/**
 * Step 1: WS-first L2 Ingestion Test (FIXED)
 * 
 * Requirements:
 * - Connect to Polymarket WebSocket market channel
 * - Subscribe to asset IDs
 * - Stream best bid/ask for 60 seconds
 * - Write evidence: ws_l2_stream_sample.json + book_state_summary.json
 */

const WebSocket = require('ws');
const fs = require('fs');
const path = require('path');

const EVIDENCE_DIR = path.join(__dirname, 'evidence');
const RUN_ID = `run_${Date.now()}_ws_l2_test`;
const EVIDENCE_PATH = path.join(EVIDENCE_DIR, RUN_ID);

// CORRECT WebSocket URL from docs
const WS_URL = 'wss://ws-subscriptions-clob.polymarket.com/ws/market';

// Test token IDs (from known Polymarket markets)
const TEST_TOKEN_IDS = [
  '21742633143463906290569050155826241533067272736897614950488156847949938836455', // Bitcoin >100k
  '48331043336612883890938759509493159234755048973500640148014422747788308965732'  // Trump 2024
];

// Ensure evidence directory
if (!fs.existsSync(EVIDENCE_DIR)) {
  fs.mkdirSync(EVIDENCE_DIR, { recursive: true });
}
fs.mkdirSync(EVIDENCE_PATH, { recursive: true });

// State
let ws;
let bookState = {
  assets: {},
  lastUpdate: null
};
let rawMessages = [];
let startTime = Date.now();
const RUN_DURATION_MS = 60000; // 60 seconds

console.log('🔌 Starting WS L2 Stream Test (FIXED)...');
console.log(`   WS URL: ${WS_URL}`);
console.log(`   Duration: ${RUN_DURATION_MS / 1000}s`);
console.log(`   Tokens: ${TEST_TOKEN_IDS.length}\n`);

// Connect to WebSocket
ws = new WebSocket(WS_URL);

ws.on('open', () => {
  console.log('✅ WS Connected');
  
  // Subscribe to market channel with asset IDs
  const subscribeMsg = {
    assets_ids: TEST_TOKEN_IDS,
    type: 'market',
    custom_feature_enabled: true
  };
  
  ws.send(JSON.stringify(subscribeMsg));
  console.log('📡 Subscribed to market channel');
  console.log(`   Assets: ${TEST_TOKEN_IDS.join(', ').slice(0, 50)}...`);
});

ws.on('message', (data) => {
  try {
    const msg = JSON.parse(data.toString());
    rawMessages.push({
      timestamp: new Date().toISOString(),
      type: msg.type,
      data: msg
    });
    
    // Process based on message type
    if (msg.type === 'book' || msg.type === 'price_change' || msg.type === 'best_bid_ask') {
      processMarketUpdate(msg);
    }
    
    // Keep only last 1000 messages
    if (rawMessages.length > 1000) {
      rawMessages = rawMessages.slice(-500);
    }
  } catch (e) {
    console.error('❌ Parse error:', e.message);
  }
});

ws.on('error', (error) => {
  console.error('❌ WS Error:', error.message);
  writeError(error);
});

ws.on('close', () => {
  console.log('🔌 WS Closed');
  finish();
});

function processMarketUpdate(msg) {
  const assetId = msg.asset_id || msg.data?.asset_id;
  
  if (!assetId) return;
  
  if (!bookState.assets[assetId]) {
    bookState.assets[assetId] = {
      bids: [],
      asks: [],
      lastPrice: null,
      lastUpdate: null
    };
  }
  
  const asset = bookState.assets[assetId];
  
  // Update based on message type
  if (msg.type === 'book') {
    asset.bids = (msg.bids || []).slice(0, 10);
    asset.asks = (msg.asks || []).slice(0, 10);
  } else if (msg.type === 'price_change') {
    // Price level updates
    asset.priceChanges = msg.priceChanges || [];
  } else if (msg.type === 'best_bid_ask') {
    asset.bestBid = msg.best_bid_price;
    asset.bestAsk = msg.best_ask_price;
    asset.lastPrice = msg.price || msg.last_trade_price;
  }
  
  asset.lastUpdate = new Date().toISOString();
  bookState.lastUpdate = new Date().toISOString();
}

function getBestBidAsk(assetId) {
  const asset = bookState.assets[assetId];
  if (!asset) return null;
  
  const bestBid = asset.bestBid || asset.bids?.[0]?.price || null;
  const bestAsk = asset.bestAsk || asset.asks?.[0]?.price || null;
  
  if (bestBid === null || bestAsk === null) return null;
  
  return {
    bestBid: parseFloat(bestBid),
    bestAsk: parseFloat(bestAsk),
    spread: parseFloat(bestAsk) - parseFloat(bestBid),
    mid: (parseFloat(bestBid) + parseFloat(bestAsk)) / 2
  };
}

function writeError(error) {
  const errorData = {
    error: error.message,
    stack: error.stack,
    timestamp: new Date().toISOString()
  };
  
  fs.writeFileSync(
    path.join(EVIDENCE_PATH, 'ws_error.json'),
    JSON.stringify(errorData, null, 2)
  );
}

function finish() {
  const duration = Date.now() - startTime;
  
  console.log(`\n📊 Stream Summary (${duration}ms):`);
  console.log(`   Raw messages: ${rawMessages.length}`);
  console.log(`   Assets tracked: ${Object.keys(bookState.assets).length}`);
  
  // Find assets with liquidity
  const assetSummaries = [];
  for (const [assetId, asset] of Object.entries(bookState.assets)) {
    const ba = getBestBidAsk(assetId);
    if (ba) {
      assetSummaries.push({
        assetId,
        ...ba,
        lastUpdate: asset.lastUpdate
      });
    }
  }
  
  // Sort by spread (tightest first)
  assetSummaries.sort((a, b) => (a.spread || 999) - (b.spread || 999));
  
  console.log(`   Assets with B/A: ${assetSummaries.length}`);
  
  // Write evidence files
  
  // 1. Raw WS messages (limited)
  const sampleSize = Math.min(100, rawMessages.length);
  fs.writeFileSync(
    path.join(EVIDENCE_PATH, 'ws_l2_stream_sample.json'),
    JSON.stringify({
      runId: RUN_ID,
      duration_ms: duration,
      totalMessages: rawMessages.length,
      sampleMessages: rawMessages.slice(-sampleSize),
      timestamp: new Date().toISOString()
    }, null, 2)
  );
  console.log('✅ Written: ws_l2_stream_sample.json');
  
  // 2. Book state summary
  fs.writeFileSync(
    path.join(EVIDENCE_PATH, 'book_state_summary.json'),
    JSON.stringify({
      runId: RUN_ID,
      duration_ms: duration,
      totalAssets: Object.keys(bookState.assets).length,
      assetsWithLiquidity: assetSummaries.length,
      topAssetsByLiquidity: assetSummaries.slice(0, 10),
      allAssets: Object.keys(bookState.assets),
      timestamp: new Date().toISOString()
    }, null, 2)
  );
  console.log('✅ Written: book_state_summary.json');
  
  // 3. Test result
  const testPassed = assetSummaries.length > 0;
  fs.writeFileSync(
    path.join(EVIDENCE_PATH, 'test_result.json'),
    JSON.stringify({
      test: 'WS L2 Stream (FIXED)',
      passed: testPassed,
      duration_ms: duration,
      messagesReceived: rawMessages.length,
      assetsTracked: Object.keys(bookState.assets).length,
      assetsWithLiquidity: assetSummaries.length,
      evidenceFolder: EVIDENCE_PATH,
      wsUrl: WS_URL,
      timestamp: new Date().toISOString()
    }, null, 2)
  );
  console.log('✅ Written: test_result.json');
  
  console.log(`\n📁 Evidence: ${EVIDENCE_PATH}`);
  console.log(testPassed ? '\n✅ WS L2 STREAM TEST PASSED' : '\n⚠️ No liquidity data captured');
  
  process.exit(testPassed ? 0 : 1);
}

// Timeout handler
setTimeout(() => {
  console.log('\n⏰ Test duration complete');
  if (ws && ws.readyState === WebSocket.OPEN) {
    ws.close();
  }
}, RUN_DURATION_MS);

// Fallback finish if no data
setTimeout(() => {
  if (rawMessages.length === 0) {
    console.log('⚠️ No messages received, finishing anyway');
    finish();
  }
}, RUN_DURATION_MS + 5000);
