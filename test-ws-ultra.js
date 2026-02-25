/**
 * WS L2 Stream Test - ULTRA DEBUG
 */

const WebSocket = require('ws');
const fs = require('fs');
const path = require('path');

const EVIDENCE_DIR = path.join(__dirname, 'evidence');
const RUN_ID = `run_${Date.now()}_ws_ultra`;
const EVIDENCE_PATH = path.join(EVIDENCE_DIR, RUN_ID);

const WS_URL = 'wss://ws-subscriptions-clob.polymarket.com/ws/market';

const ASSET = '50744062494974182952526687590683382745232589512597858234884016728099566518207';

if (!fs.existsSync(EVIDENCE_DIR)) fs.mkdirSync(EVIDENCE_DIR, { recursive: true });
fs.mkdirSync(EVIDENCE_PATH, { recursive: true });

let ws;
let msgLog = [];

console.log('🔌 WS Ultra Debug\n');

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
  try { 
    msg = JSON.parse(str); 
  } catch(e) { 
    console.log('❌ JSON parse error'); 
    return; 
  }
  
  msgLog.push({
    rawLength: str.length,
    parsedKeys: Object.keys(msg).slice(0,10),
    type: msg.type,
    hasPriceChanges: !!msg.price_changes,
    hasData: !!msg.data,
    dataIsArray: Array.isArray(msg.data),
    dataLen: Array.isArray(msg.data) ? msg.data.length : 'obj'
  });
  
  console.log(`📩 keys=${Object.keys(msg).slice(0,5).join(',')}`);
  
  // Try nested path: msg.data[0].price_changes
  if (Array.isArray(msg.data) && msg.data[0]?.price_changes) {
    console.log(`   ✅ Found in msg.data[0].price_changes`);
    const pc = msg.data[0].price_changes[0];
    console.log(`   Sample: ${JSON.stringify(pc).slice(0,80)}`);
  }
  
  // Try top level: msg.price_changes
  if (msg.price_changes && Array.isArray(msg.price_changes)) {
    console.log(`   ✅ Found in msg.price_changes`);
  }
  
  if (msgLog.length >= 5) ws.close();
});

ws.on('close', () => finish());
ws.on('error', e => console.log(`❌ ${e.message}`));

function finish() {
  fs.writeFileSync(path.join(EVIDENCE_PATH, 'ws_ultra.json'), JSON.stringify(msgLog, null, 2));
  console.log(`\n📁 ${EVIDENCE_PATH}`);
  process.exit(0);
}

setTimeout(() => { if (ws?.readyState === WebSocket.OPEN) ws.close(); }, 15000);
