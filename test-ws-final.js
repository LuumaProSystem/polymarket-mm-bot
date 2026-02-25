/**
 * WS L2 Stream Test - FINAL VERSION
 * Extracts best bid/ask from price_changes
 */

const WebSocket = require('ws');
const fs = require('fs');
const path = require('path');

const EVIDENCE_DIR = path.join(__dirname, 'evidence');
const RUN_ID = `run_${Date.now()}_ws_final`;
const EVIDENCE_PATH = path.join(EVIDENCE_DIR, RUN_ID);

const WS_URL = 'wss://ws-subscriptions-clob.polymarket.com/ws/market';

const ASSETS = [
  '50744062494974182952526687590683382745232589512597858234884016728099566518207',
  '24842324106480256387937865750110713174910704030443345677682651299627622770016',
];

if (!fs.existsSync(EVIDENCE_DIR)) fs.mkdirSync(EVIDENCE_DIR, { recursive: true });
fs.mkdirSync(EVIDENCE_PATH, { recursive: true });

let ws;
let bookState = {};
let msgCount = 0;

console.log('🔌 WS L2 Final Test\n');

ws = new WebSocket(WS_URL);

ws.on('open', () => {
  console.log('✅ Connected');
  ws.send(JSON.stringify({ 
    assets_ids: ASSETS, 
    type: 'market', 
    custom_feature_enabled: true 
  }));
});

ws.on('message', (data) => {
  msgCount++;
  let msg;
  try { msg = JSON.parse(data.toString()); } catch(e) { return; }
  
  // Data is directly on msg, not msg.data
  // msg.price_changes contains best_bid and best_ask
  if (msg.price_changes && Array.isArray(msg.price_changes)) {
    for (const pc of msg.price_changes) {
      const assetId = pc.asset_id;
      if (!assetId) continue;
      
      // Extract best bid/ask from price_change
      const bestBid = parseFloat(pc.best_bid);
      const bestAsk = parseFloat(pc.best_ask);
      
      if (!bookState[assetId]) {
        bookState[assetId] = { updates: [], bestBid: null, bestAsk: null };
      }
      
      if (!isNaN(bestBid) && !isNaN(bestAsk)) {
        bookState[assetId].bestBid = bestBid;
        bookState[assetId].bestAsk = bestAsk;
        bookState[assetId].updates.push({
          price: parseFloat(pc.price),
          size: parseFloat(pc.size),
          side: pc.side,
          bestBid,
          bestAsk,
          ts: pc.timestamp
        });
      }
    }
  }
});

ws.on('close', () => finish());

function finish() {
  const assets = Object.entries(bookState)
    .filter(([_, d]) => d.bestBid && d.bestAsk)
    .map(([id, d]) => ({
      assetId: id,
      bestBid: d.bestBid,
      bestAsk: d.bestAsk,
      spread: d.bestAsk - d.bestBid,
      mid: (d.bestBid + d.bestAsk) / 2,
      updates: d.updates.length
    }));
  
  console.log(`\n📊 Messages: ${msgCount}`);
  console.log(`📊 Assets with B/A: ${assets.length}`);
  
  if (assets.length > 0) {
    console.log('\n✅ SAMPLE:');
    for (const a of assets.slice(0, 3)) {
      console.log(`   ${a.assetId.slice(0,16)}... B:${a.bestBid} A:${a.bestAsk} S:${a.spread.toFixed(3)}`);
    }
  }
  
  // Write evidence
  fs.writeFileSync(path.join(EVIDENCE_PATH, 'ws_l2_stream_sample.json'), JSON.stringify({
    runId: RUN_ID, msgCount, assets
  }, null, 2));
  
  fs.writeFileSync(path.join(EVIDENCE_PATH, 'book_state_summary.json'), JSON.stringify({
    runId: RUN_ID, assets
  }, null, 2));
  
  const passed = assets.length > 0;
  fs.writeFileSync(path.join(EVIDENCE_PATH, 'test_result.json'), JSON.stringify({
    test: 'WS L2 Final', passed, assetsWithBA: assets.length
  }, null, 2));
  
  console.log(`\n📁 ${EVIDENCE_PATH}`);
  process.exit(passed ? 0 : 1);
}

setTimeout(() => { console.log('\n⏰ Done'); if (ws?.readyState === WebSocket.OPEN) ws.close(); }, 25000);
