/**
 * Step 1: WS-first L2 Ingestion Test (v2 - Live Markets)
 * 
 * Uses active asset IDs from WS "new_market" events
 */

const WebSocket = require('ws');
const fs = require('fs');
const path = require('path');

const EVIDENCE_DIR = path.join(__dirname, 'evidence');
const RUN_ID = `run_${Date.now()}_ws_l2_v2`;
const EVIDENCE_PATH = path.join(EVIDENCE_DIR, RUN_ID);

const WS_URL = 'wss://ws-subscriptions-clob.polymarket.com/ws/market';

// Live asset IDs from new markets (found via WS discovery)
const LIVE_ASSET_IDS = [
  '50744062494974182952526687590683382745232589512597858234884016728099566518207', // BTC Up
  '24842324106480256387937865750110713174910704030443345677682651299627622770016', // BTC Down
  '3846314532998523505476955044791215169574566463052863893033210918746353758632', // XRP Up
  '4128179564023114167226189921449371142019463755606229481637159397771053350161', // XRP Down
  '81475943014077525942678634999904365412790102130757708399274938625544598984199', // SOL Up
  '12528745034147690762740580417671571627201084622256031602301510591181387746016', // SOL Down
  '35713959366265153520181510195491198177316602282575503337682555087675717453678', // ETH Up
  '32309036196089082209299224675179155998593861766497280457728590466638900476241', // ETH Down
];

if (!fs.existsSync(EVIDENCE_DIR)) {
  fs.mkdirSync(EVIDENCE_DIR, { recursive: true });
}
fs.mkdirSync(EVIDENCE_PATH, { recursive: true });

let ws;
let bookState = { assets: {}, lastUpdate: null };
let rawMessages = [];
const RUN_DURATION_MS = 60000;

console.log('🔌 WS L2 Stream Test v2 (Live Markets)...');
console.log(`   Assets: ${LIVE_ASSET_IDS.length}\n`);

ws = new WebSocket(WS_URL);

ws.on('open', () => {
  console.log('✅ WS Connected');
  const subscribeMsg = {
    assets_ids: LIVE_ASSET_IDS,
    type: 'market',
    custom_feature_enabled: true
  };
  ws.send(JSON.stringify(subscribeMsg));
  console.log('📡 Subscribed to 8 live assets');
});

ws.on('message', (data) => {
  try {
    const msg = JSON.parse(data.toString());
    rawMessages.push({ timestamp: new Date().toISOString(), type: msg.type, data: msg });
    
    if (msg.type === 'book' || msg.type === 'best_bid_ask' || msg.type === 'price_change') {
      processUpdate(msg);
    }
    
    if (rawMessages.length > 1000) rawMessages = rawMessages.slice(-500);
  } catch (e) {
    console.error('❌ Parse:', e.message);
  }
});

ws.on('error', (e) => { console.error('❌ WS Error:', e.message); });
ws.on('close', () => { console.log('🔌 Closed'); finish(); });

function processUpdate(msg) {
  const assetId = msg.asset_id || msg.data?.asset_id;
  if (!assetId) return;
  
  if (!bookState.assets[assetId]) {
    bookState.assets[assetId] = { bids: [], asks: [], bestBid: null, bestAsk: null, lastUpdate: null };
  }
  
  const a = bookState.assets[assetId];
  if (msg.type === 'book') {
    a.bids = (msg.bids || []).slice(0, 10);
    a.asks = (msg.asks || []).slice(0, 10);
  }
  if (msg.type === 'best_bid_ask') {
    a.bestBid = msg.best_bid_price;
    a.bestAsk = msg.best_ask_price;
  }
  a.lastUpdate = new Date().toISOString();
  bookState.lastUpdate = new Date().toISOString();
}

function finish() {
  const dur = Date.now() - Date.now();
  const assets = Object.entries(bookState.assets).map(([id, a]) => ({
    assetId: id,
    bestBid: a.bestBid || a.bids?.[0]?.price,
    bestAsk: a.bestAsk || a.asks?.[0]?.price,
    bidDepth: a.bids.length,
    askDepth: a.asks.length,
    lastUpdate: a.lastUpdate
  })).filter(a => a.bestBid && a.bestAsk);
  
  console.log(`\n📊 Results: ${assets.length} assets with B/A`);
  
  fs.writeFileSync(path.join(EVIDENCE_PATH, 'ws_l2_stream_sample.json'), JSON.stringify({ runId: RUN_ID, messages: rawMessages.slice(-50) }, null, 2));
  fs.writeFileSync(path.join(EVIDENCE_PATH, 'book_state_summary.json'), JSON.stringify({ runId: RUN_ID, assets, count: assets.length }, null, 2));
  fs.writeFileSync(path.join(EVIDENCE_PATH, 'test_result.json'), JSON.stringify({ test: 'WS L2 v2', passed: assets.length > 0, assetsWithBA: assets.length }, null, 2));
  
  console.log(`\n📁 ${EVIDENCE_PATH}`);
  console.log(assets.length > 0 ? '✅ PASSED' : '⚠️ No B/A data');
  process.exit(assets.length > 0 ? 0 : 1);
}

setTimeout(() => { console.log('\n⏰ Done'); if (ws?.readyState === WebSocket.OPEN) ws.close(); }, RUN_DURATION_MS);
setTimeout(() => { if (!rawMessages.length) finish(); }, RUN_DURATION_MS + 5000);
