/**
 * Step 1: WS-first L2 Ingestion Test (v5 - DEBUG ALL)
 */

const WebSocket = require('ws');
const fs = require('fs');
const path = require('path');

const EVIDENCE_DIR = path.join(__dirname, 'evidence');
const RUN_ID = `run_${Date.now()}_ws_l2_v5`;
const EVIDENCE_PATH = path.join(EVIDENCE_DIR, RUN_ID);

const WS_URL = 'wss://ws-subscriptions-clob.polymarket.com/ws/market';

const LIVE_ASSET_IDS = [
  '50744062494974182952526687590683382745232589512597858234884016728099566518207',
  '24842324106480256387937865750110713174910704030443345677682651299627622770016',
  '3846314532998523505476955044791215169574566463052863893033210918746353758632',
];

if (!fs.existsSync(EVIDENCE_DIR)) fs.mkdirSync(EVIDENCE_DIR, { recursive: true });
fs.mkdirSync(EVIDENCE_PATH, { recursive: true });

let ws;
let bookState = { assets: {} };
let rawMessages = [];

console.log('🔌 WS L2 v5 DEBUG...\n');

ws = new WebSocket(WS_URL);

ws.on('open', () => {
  console.log('✅ Connected');
  ws.send(JSON.stringify({ assets_ids: LIVE_ASSET_IDS, type: 'market', custom_feature_enabled: true }));
});

ws.on('message', (data) => {
  const raw = data.toString();
  let msg;
  try { msg = JSON.parse(raw); } catch(e) { return; }
  
  // Log EVERYTHING for debugging
  rawMessages.push({
    timestamp: new Date().toISOString(),
    type: msg.type,
    keys: Object.keys(msg),
    hasData: !!msg.data,
    hasAssetId: !!(msg.asset_id || msg.data?.asset_id)
  });
  
  console.log(`📩 ${msg.type}: keys=${Object.keys(msg).join(',')}`);
  
  // Try all possible paths to find asset data
  const assetId = msg.asset_id || msg.data?.asset_id || msg.data?.[0]?.asset_id;
  if (assetId) {
    console.log(`   ✅ Found asset: ${assetId.slice(0,20)}...`);
    
    // Get bids/asks from multiple possible paths
    const bids = msg.bids || msg.data?.bids || msg.data?.[0]?.bids || [];
    const asks = msg.asks || msg.data?.asks || msg.data?.[0]?.asks || [];
    
    bookState.assets[assetId] = {
      bestBid: bids[0]?.price ? parseFloat(bids[0].price) : null,
      bestAsk: asks[0]?.price ? parseFloat(asks[0].price) : null,
      bidDepth: bids.length,
      askDepth: asks.length
    };
  }
  
  if (rawMessages.length > 500) rawMessages = rawMessages.slice(-100);
});

ws.on('close', () => finish());

function finish() {
  const assets = Object.values(bookState.assets).filter(a => a.bestBid && a.bestAsk);
  console.log(`\n📊 ${assets.length} assets with B/A`);
  
  fs.writeFileSync(path.join(EVIDENCE_PATH, 'ws_debug.json'), JSON.stringify(rawMessages.slice(0,30), null, 2));
  fs.writeFileSync(path.join(EVIDENCE_PATH, 'book_state.json'), JSON.stringify(bookState, null, 2));
  
  const passed = assets.length > 0;
  fs.writeFileSync(path.join(EVIDENCE_PATH, 'test_result.json'), JSON.stringify({ passed, assets: assets.length }));
  
  console.log(passed ? '✅ PASSED' : '⚠️ FAILED');
  process.exit(passed ? 0 : 1);
}

setTimeout(() => { if (ws?.readyState === WebSocket.OPEN) ws.close(); }, 20000);
