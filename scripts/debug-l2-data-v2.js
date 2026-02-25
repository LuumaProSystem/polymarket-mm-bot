// debug-l2-data-v2.js - Check actual best bid/ask for NO tokens
const WebSocket = require('ws');

const SEED_ASSET_IDS = [
  '42278252558046940014991595990628759801692726198478046188873057685686228021663',
  '31855172254398395022586050472162698729124802414870579979071243373446988334227',
  '61476326573463890939120700176570456436619008823217970387484180237661307640203',
  '6072714739533147140307902291188757966105333930587602693574106708760777759738',
  '65176388692130651396848427090788038285140833850265294793449655516920659740141',
  '88902058027062214140177978007942040532071439710160833384602336149457247354303'
];

const WS_URL = 'wss://ws-subscriptions-clob.polymarket.com/ws/market';

console.log('🔍 Checking actual best bid/ask for NO tokens...\n');

const ws = new WebSocket(WS_URL);
const l2Data = new Map();

ws.on('open', () => {
  console.log('✅ WS Connected');
  
  const subscribeMsg = {
    type: 'subscribe',
    channel: 'market',
    assets_ids: SEED_ASSET_IDS
  };
  
  ws.send(JSON.stringify(subscribeMsg));
  console.log(`📡 Subscribed to ${SEED_ASSET_IDS.length} NO tokens`);
  
  setTimeout(() => {
    console.log('\n📊 ACTUAL BEST BID/ASK:');
    console.log('======================');
    
    for (const [tokenId, data] of l2Data.entries()) {
      // Bids are sorted ascending, so best bid is last
      const bestBid = data.bids && data.bids.length > 0 ? 
        data.bids[data.bids.length - 1].price : 0;
      
      // Asks are sorted descending, so best ask is last  
      const bestAsk = data.asks && data.asks.length > 0 ? 
        data.asks[data.asks.length - 1].price : 1;
      
      const spread = bestAsk - bestBid;
      const spreadPct = (spread * 100).toFixed(2);
      
      console.log(`\nToken: ${tokenId.slice(0, 20)}...`);
      console.log(`  Best Bid: ${bestBid} (from ${data.bids?.length || 0} bids)`);
      console.log(`  Best Ask: ${bestAsk} (from ${data.asks?.length || 0} asks)`);
      console.log(`  Spread: ${spread} (${spreadPct}%)`);
      console.log(`  Passes L2? ${bestBid >= 0.95 && bestAsk <= 0.999 && spread <= 0.02 ? '✅' : '❌'}`);
    }
    
    console.log('\n⏰ Closing...');
    ws.close();
  }, 5000);
});

ws.on('message', (data) => {
  try {
    const msg = JSON.parse(data);
    
    if (Array.isArray(msg)) {
      for (const book of msg) {
        if (book.asset_id && SEED_ASSET_IDS.includes(book.asset_id)) {
          l2Data.set(book.asset_id, {
            bids: book.bids || [],
            asks: book.asks || [],
            timestamp: book.timestamp
          });
        }
      }
    }
  } catch (e) {
    // Ignore parse errors
  }
});

ws.on('close', () => {
  console.log('🛑 WS Closed');
});
