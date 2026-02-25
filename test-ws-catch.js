/**
 * WS L2 Stream Test - CATCH ALL
 */

const WebSocket = require('ws');
const fs = require('fs');
const path = require('path');

const EVIDENCE_DIR = path.join(__dirname, 'evidence');
const RUN_ID = `run_${Date.now()}_ws_catch`;
const EVIDENCE_PATH = path.join(EVIDENCE_DIR, RUN_ID);

const WS_URL = 'wss://ws-subscriptions-clob.polymarket.com/ws/market';

const ASSET = '50744062494974182952526687590683382745232589512597858234884016728099566518207';

if (!fs.existsSync(EVIDENCE_DIR)) fs.mkdirSync(EVIDENCE_DIR, { recursive: true });
fs.mkdirSync(EVIDENCE_PATH, { recursive: true });

let ws;
let msgLog = [];
let bookState = {};

console.log('🔌 WS Catch All\n');

ws = new WebSocket(WS_URL);

ws.on('open', () => {
  console.log('✅ Connected, subscribing...');
  ws.send(JSON.stringify({ 
    assets_ids: [ASSET], 
    type: 'market',
    custom_feature_enabled: true 
  }));
});

ws.on('message', (data) => {
  const str = data.toString();
  let msg;
  try { msg = JSON.parse(str); } catch(e) { return; }
  
  // Handle array response (orderbook snapshots)
  if (Array.isArray(msg)) {
    console.log(`📩 Array[${msg.length}]`);
    for (const item of msg) {
      if (item.asset_id) {
        bookState[item.asset_id] = {
          bids: item.bids || [],
          asks: item.asks || [],
          bestBid: item.bids?.[0]?.price ? parseFloat(item.bids[0].price) : null,
          bestAsk: item.asks?.[0]?.price ? parseFloat(item.asks[0].price) : null
        };
      }
    }
  }
  
  // Handle object with price_changes
  if (msg.price_changes && Array.isArray(msg.price_changes)) {
    console.log(`📩 price_changes[${msg.price_changes.length}]`);
    for (const pc of msg.price_changes) {
      if (pc.asset_id && pc.best_bid && pc.best_ask) {
        bookState[pc.asset_id] = {
          bestBid: parseFloat(pc.best_bid),
          bestAsk: parseFloat(pc.best_ask)
        };
      }
    }
  }
  
  // Handle new_market events
  if (msg.event_type === 'new_market') {
    console.log(`📩 new_market: ${msg.question?.slice(0,30)}`);
  }
  
  msgLog.push({ keys: Object.keys(msg).slice(0,5), isArray: Array.isArray(msg) });
  
  if (msgLog.length >= 10) ws.close();
});

ws.on('close', () => finish());

function finish() {
  const assets = Object.values(bookState).filter(a => a.bestBid && a.bestAsk);
  console.log(`\n📊 Assets with B/A: ${assets.length}`);
  
  fs.writeFileSync(path.join(EVIDENCE_PATH, 'ws_catch.json'), JSON.stringify(msgLog, null, 2));
  fs.writeFileSync(path.join(EVIDENCE_PATH, 'book_state.json'), JSON.stringify(bookState, null, 2));
  
  const passed = assets.length > 0;
  fs.writeFileSync(path.join(EVIDENCE_PATH, 'test_result.json'), JSON.stringify({
    passed, assetsWithBA: assets.length
  }, null, 2));
  
  console.log(passed ? '✅ PASSED' : '⚠️ No data yet');
  process.exit(passed ? 0 : 1);
}

setTimeout(() => { if (ws?.readyState === WebSocket.OPEN) ws.close(); }, 20000);
