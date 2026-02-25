/**
 * Step 1: WS-first L2 Ingestion Test (v3 - FIXED PARSER)
 */

const WebSocket = require('ws');
const fs = require('fs');
const path = require('path');

const EVIDENCE_DIR = path.join(__dirname, 'evidence');
const RUN_ID = `run_${Date.now()}_ws_l2_v3`;
const EVIDENCE_PATH = path.join(EVIDENCE_DIR, RUN_ID);

const WS_URL = 'wss://ws-subscriptions-clob.polymarket.com/ws/market';

// Active assets from live markets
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
const RUN_DURATION_MS = 30000; // 30s for faster test

console.log('🔌 WS L2 Stream Test v3 (FIXED)...\n');

ws = new WebSocket(WS_URL);

ws.on('open', () => {
  console.log('✅ WS Connected');
  ws.send(JSON.stringify({ assets_ids: LIVE_ASSET_IDS, type: 'market', custom_feature_enabled: true }));
  console.log('📡 Subscribed\n');
});

ws.on('message', (data) => {
  try {
    const msg = JSON.parse(data.toString());
    rawMessages.push({ timestamp: new Date().toISOString(), type: msg.type, data: msg });
    
    if (msg.type === 'price_change' && msg.data?.price_changes) {
      for (const pc of msg.data.price_changes) {
        const assetId = pc.asset_id;
        if (!bookState.assets[assetId]) {
          bookState.assets[assetId] = { prices: [], lastUpdate: null };
        }
        bookState.assets[assetId].prices.push({
          price: parseFloat(pc.price),
          size: parseFloat(pc.size),
          side: pc.side,
          bestBid: parseFloat(pc.best_bid),
          bestAsk: parseFloat(pc.best_ask),
          timestamp: pc.timestamp
        });
        bookState.assets[assetId].lastUpdate = new Date().toISOString();
        
        // Track market
        if (msg.data?.market) {
          bookState.markets[msg.data.market] = {
            bestBid: parseFloat(pc.best_bid),
            bestAsk: parseFloat(pc.best_ask),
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
  // Aggregate best bid/ask per asset
  const assetSummary = [];
  for (const [assetId, data] of Object.entries(bookState.assets)) {
    if (data.prices.length > 0) {
      const latest = data.prices[data.prices.length - 1];
      assetSummary.push({
        assetId,
        bestBid: latest.bestBid,
        bestAsk: latest.bestAsk,
        spread: latest.bestAsk - latest.bestBid,
        mid: (latest.bestBid + latest.bestAsk) / 2,
        trades: data.prices.length,
        lastUpdate: data.lastUpdate
      });
    }
  }
  
  console.log(`\n📊 RESULTS:`);
  console.log(`   Messages: ${rawMessages.length}`);
  console.log(`   Assets with data: ${assetSummary.length}`);
  
  // Write evidence
  fs.writeFileSync(path.join(EVIDENCE_PATH, 'ws_l2_stream_sample.json'), JSON.stringify({
    runId: RUN_ID, messages: rawMessages.slice(-30)
  }, null, 2));
  
  fs.writeFileSync(path.join(EVIDENCE_PATH, 'book_state_summary.json'), JSON.stringify({
    runId: RUN_ID,
    assets: assetSummary,
    markets: bookState.markets,
    count: assetSummary.length
  }, null, 2));
  
  const passed = assetSummary.length > 0;
  fs.writeFileSync(path.join(EVIDENCE_PATH, 'test_result.json'), JSON.stringify({
    test: 'WS L2 v3 (FIXED)',
    passed,
    assetsWithBA: assetSummary.length,
    sample: assetSummary.slice(0, 3)
  }, null, 2));
  
  console.log(`\n📁 ${EVIDENCE_PATH}`);
  console.log(passed ? '✅ WS L2 STREAM WORKS!' : '⚠️ No data');
  process.exit(passed ? 0 : 1);
}

setTimeout(() => { console.log('\n⏰ Done'); if (ws?.readyState === WebSocket.OPEN) ws.close(); }, RUN_DURATION_MS);
