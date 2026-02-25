/**
 * Step 1: WS-first L2 Ingestion Test (v4 - CORRECT STRUCTURE)
 */

const WebSocket = require('ws');
const fs = require('fs');
const path = require('path');

const EVIDENCE_DIR = path.join(__dirname, 'evidence');
const RUN_ID = `run_${Date.now()}_ws_l2_v4`;
const EVIDENCE_PATH = path.join(EVIDENCE_DIR, RUN_ID);

const WS_URL = 'wss://ws-subscriptions-clob.polymarket.com/ws/market';

const LIVE_ASSET_IDS = [
  '50744062494974182952526687590683382745232589512597858234884016728099566518207',
  '24842324106480256387937865750110713174910704030443345677682651299627622770016',
  '3846314532998523505476955044791215169574566463052863893033210918746353758632',
  '4128179564023114167226189921449371142019463755606229481637159397771053350161',
  '81475943014077525942678634999904365412790102130757708399274938625544598984199',
  '12528745034147690762740580417671571627201084622256031602301510591181387746016',
  '35713959366265153520181510195491198177316602282575503337682555087675717453678',
  '32309036196089082209299224675179155998593861766497280457728590466638900476241',
];

if (!fs.existsSync(EVIDENCE_DIR)) fs.mkdirSync(EVIDENCE_DIR, { recursive: true });
fs.mkdirSync(EVIDENCE_PATH, { recursive: true });

let ws;
let bookState = { assets: {}, markets: {} };
let rawMessages = [];
const RUN_DURATION_MS = 30000;

console.log('🔌 WS L2 Stream Test v4...\n');

ws = new WebSocket(WS_URL);

ws.on('open', () => {
  console.log('✅ WS Connected');
  ws.send(JSON.stringify({ assets_ids: LIVE_ASSET_IDS, type: 'market', custom_feature_enabled: true }));
  console.log('📡 Subscribed\n');
});

ws.on('message', (data) => {
  try {
    const msg = JSON.parse(data.toString());
    rawMessages.push({ 
      timestamp: new Date().toISOString(), 
      type: msg.type, 
      hasData: !!msg.data,
      dataKeys: msg.data ? Object.keys(msg.data).slice(0,5) : null,
      data: msg.data 
    });
    
    // Handle book snapshots (msg.data is array)
    if (msg.type === 'book' && Array.isArray(msg.data)) {
      for (const item of msg.data) {
        const assetId = item.asset_id;
        if (!assetId) continue;
        
        bookState.assets[assetId] = {
          bids: item.bids || [],
          asks: item.asks || [],
          bestBid: item.bids?.[0]?.price ? parseFloat(item.bids[0].price) : null,
          bestAsk: item.asks?.[0]?.price ? parseFloat(item.asks[0].price) : null,
          lastUpdate: new Date().toISOString()
        };
        
        if (item.market) {
          bookState.markets[item.market] = {
            bestBid: bookState.assets[assetId].bestBid,
            bestAsk: bookState.assets[assetId].bestAsk,
            lastUpdate: new Date().toISOString()
          };
        }
      }
    }
    
    // Handle price_change events (msg.data is object with price_changes)
    if (msg.type === 'price_change' && msg.data?.price_changes) {
      for (const pc of msg.data.price_changes) {
        const assetId = pc.asset_id;
        if (!assetId) continue;
        
        if (!bookState.assets[assetId]) {
          bookState.assets[assetId] = { bids: [], asks: [], bestBid: null, bestAsk: null, lastUpdate: null };
        }
        
        bookState.assets[assetId].bestBid = parseFloat(pc.best_bid);
        bookState.assets[assetId].bestAsk = parseFloat(pc.best_ask);
        bookState.assets[assetId].lastUpdate = new Date().toISOString();
        
        if (msg.data?.market) {
          bookState.markets[msg.data.market] = {
            bestBid: bookState.assets[assetId].bestBid,
            bestAsk: bookState.assets[assetId].bestAsk,
            lastUpdate: new Date().toISOString()
          };
        }
      }
    }
    
    if (rawMessages.length > 1000) rawMessages = rawMessages.slice(-500);
  } catch (e) { console.error('❌ Parse:', e.message); }
});

ws.on('error', (e) => console.error('❌ WS Error:', e.message));
ws.on('close', () => { console.log('🔌 Closed'); finish(); });

function finish() {
  const assetSummary = [];
  for (const [assetId, data] of Object.entries(bookState.assets)) {
    if (data.bestBid && data.bestAsk) {
      assetSummary.push({
        assetId,
        bestBid: data.bestBid,
        bestAsk: data.bestAsk,
        spread: data.bestAsk - data.bestBid,
        mid: (data.bestBid + data.bestAsk) / 2,
        bidDepth: data.bids.length,
        askDepth: data.asks.length,
        lastUpdate: data.lastUpdate
      });
    }
  }
  
  console.log(`\n📊 RESULTS:`);
  console.log(`   Messages: ${rawMessages.length}`);
  console.log(`   Assets with B/A: ${assetSummary.length}`);
  if (assetSummary.length > 0) {
    console.log(`\n   Sample:`);
    for (const a of assetSummary.slice(0, 3)) {
      console.log(`   ${a.assetId.slice(0, 20)}... B:${a.bestBid} A:${a.bestAsk} S:${a.spread.toFixed(3)}`);
    }
  }
  
  fs.writeFileSync(path.join(EVIDENCE_PATH, 'ws_l2_stream_sample.json'), JSON.stringify({ runId: RUN_ID, messages: rawMessages.slice(-20) }, null, 2));
  fs.writeFileSync(path.join(EVIDENCE_PATH, 'book_state_summary.json'), JSON.stringify({ runId: RUN_ID, assets: assetSummary, markets: bookState.markets }, null, 2));
  
  const passed = assetSummary.length > 0;
  fs.writeFileSync(path.join(EVIDENCE_PATH, 'test_result.json'), JSON.stringify({ test: 'WS L2 v4', passed, assetsWithBA: assetSummary.length, sample: assetSummary.slice(0, 3) }, null, 2));
  
  console.log(`\n📁 ${EVIDENCE_PATH}`);
  console.log(passed ? '\n✅ WS L2 STREAM WORKS!' : '\n⚠️ No B/A data');
  process.exit(passed ? 0 : 1);
}

setTimeout(() => { console.log('\n⏰ Done'); if (ws?.readyState === WebSocket.OPEN) ws.close(); }, RUN_DURATION_MS);
