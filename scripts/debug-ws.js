// debug-ws.js - Debug WebSocket messages for token IDs
const WebSocket = require('ws');

const SEED_ASSET_IDS = [
  '108547978327958467449318042977006580876058560639743186491243488736783119648127', // YES
  '61476326573463890939120700176570456436619008823217970387484180237661307640203',  // NO
  '28946595841244317705636126646676849578876740730186646421280828201004700559420', // YES
  '42278252558046940014991595990628759801692726198478046188873057685686228021663',  // NO
  '74341056958547120660405490893413766202610642702385621904694146292080006615573', // YES
  '31855172254398395022586050472162698729124802414870579979071243373446988334227'   // NO
];

const WS_URL = 'wss://ws-subscriptions-clob.polymarket.com/ws/market';

console.log('🔍 WS Debug - Connecting...');
console.log(`Subscribing to ${SEED_ASSET_IDS.length} token IDs`);

const ws = new WebSocket(WS_URL);

ws.on('open', () => {
  console.log('✅ WS Connected');
  
  // Subscribe to token IDs
  const subscribeMsg = {
    type: 'subscribe',
    channel: 'market',
    assets_ids: SEED_ASSET_IDS
  };
  
  ws.send(JSON.stringify(subscribeMsg));
  console.log('📡 Sent subscription:', JSON.stringify(subscribeMsg, null, 2));
  
  // Set timeout to close
  setTimeout(() => {
    console.log('\n⏰ 30 seconds elapsed, closing...');
    ws.close();
  }, 30000);
});

ws.on('message', (data) => {
  try {
    const msg = JSON.parse(data);
    console.log('\n📨 Message received:', JSON.stringify(msg, null, 2));
    
    // Check for book data
    if (Array.isArray(msg)) {
      console.log('📊 Book snapshot array received');
    } else if (msg.price_changes) {
      console.log('📈 Price change event');
    } else if (msg.event_type === 'new_market') {
      console.log('🆕 New market event');
    }
  } catch (e) {
    console.log('📨 Raw message:', data.toString().slice(0, 200));
  }
});

ws.on('close', () => {
  console.log('🛑 WS Closed');
});

ws.on('error', (err) => {
  console.error('❌ WS Error:', err);
});
