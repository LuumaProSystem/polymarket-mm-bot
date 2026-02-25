/**
 * WS L2 Stream Test - DEBUG v2
 */

const WebSocket = require('ws');
const fs = require('fs');
const path = require('path');

const EVIDENCE_DIR = path.join(__dirname, 'evidence');
const RUN_ID = `run_${Date.now()}_ws_debug2`;
const EVIDENCE_PATH = path.join(EVIDENCE_DIR, RUN_ID);

const WS_URL = 'wss://ws-subscriptions-clob.polymarket.com/ws/market';

if (!fs.existsSync(EVIDENCE_DIR)) fs.mkdirSync(EVIDENCE_DIR, { recursive: true });
fs.mkdirSync(EVIDENCE_PATH, { recursive: true });

let ws;
let rawLog = [];

console.log('🔌 WS Debug v2\n');

ws = new WebSocket(WS_URL);

ws.on('open', () => {
  console.log('✅ Connected');
  // Subscribe to ALL assets (empty = all)
  ws.send(JSON.stringify({ type: 'market' }));
});

ws.on('message', (data) => {
  const str = data.toString();
  let msg;
  try { msg = JSON.parse(str); } catch(e) { 
    console.log('❌ Parse error'); 
    return; 
  }
  
  // Log structure
  rawLog.push({
    keys: Object.keys(msg),
    hasPriceChanges: !!msg.price_changes,
    hasData: !!msg.data,
    priceChangesType: typeof msg.price_changes,
    priceChangesLen: Array.isArray(msg.price_changes) ? msg.price_changes.length : 'N/A'
  });
  
  console.log(`📩 keys=${Object.keys(msg).join(',')}`);
  console.log(`   price_changes=${!!msg.price_changes}, data=${!!msg.data}`);
  
  if (msg.price_changes && Array.isArray(msg.price_changes) && msg.price_changes.length > 0) {
    console.log(`   ✅ price_changes[0]=${JSON.stringify(msg.price_changes[0]).slice(0,100)}`);
  }
  
  if (rawLog.length >= 10) ws.close();
});

ws.on('close', () => finish());

function finish() {
  fs.writeFileSync(path.join(EVIDENCE_PATH, 'ws_debug2.json'), JSON.stringify(rawLog, null, 2));
  console.log(`\n📁 ${EVIDENCE_PATH}`);
  process.exit(0);
}

setTimeout(() => { if (ws?.readyState === WebSocket.OPEN) ws.close(); }, 15000);
