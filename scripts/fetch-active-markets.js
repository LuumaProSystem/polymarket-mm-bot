// fetch-active-markets.js - Get active Polymarket token IDs
const https = require('https');

async function fetchJSON(url) {
  return new Promise((resolve, reject) => {
    https.get(url, (res) => {
      let data = '';
      res.on('data', chunk => data += chunk);
      res.on('end', () => {
        try { resolve(JSON.parse(data)); }
        catch(e) { reject(e); }
      });
    }).on('error', reject);
  });
}

async function main() {
  console.log('Fetching active events...\n');
  
  const events = await fetchJSON(
    'https://gamma-api.polymarket.com/events?active=true&closed=false&limit=20'
  );
  
  const activeMarkets = [];
  
  for (const event of events) {
    for (const market of event.markets || []) {
      if (market.acceptingOrders && market.clobTokenIds) {
        activeMarkets.push({
          question: market.question,
          tokenIds: JSON.parse(market.clobTokenIds),
          bestBid: market.bestBid,
          bestAsk: market.bestAsk,
          liquidity: market.liquidity
        });
      }
    }
  }
  
  // Sort by liquidity descending
  activeMarkets.sort((a, b) => (b.liquidity || 0) - (a.liquidity || 0));
  
  console.log('=== ACTIVE MARKETS WITH TOKEN IDs ===\n');
  console.log(`Found ${activeMarkets.length} active markets.\n`);
  
  for (let i = 0; i < Math.min(10, activeMarkets.length); i++) {
    const m = activeMarkets[i];
    const spread = m.bestAsk && m.bestBid ? (m.bestAsk - m.bestBid).toFixed(3) : 'N/A';
    console.log(`[${i + 1}] ${m.question.slice(0, 60)}...`);
    console.log(`    Bid: ${m.bestBid}, Ask: ${m.bestAsk}, Spread: ${spread}`);
    console.log(`    Liquidity: $${(m.liquidity || 0).toLocaleString()}`);
    console.log(`    YES token: ${m.tokenIds[0]}`);
    console.log(`    NO token:  ${m.tokenIds[1]}`);
    console.log('');
  }
  
  // Export for config
  console.log('\n=== SEED TOKEN IDs (for config) ===\n');
  const tokenIds = activeMarkets.slice(0, 6).flatMap(m => m.tokenIds);
  console.log('ACTIVE_TOKEN_IDS=' + tokenIds.join(','));
}

main().catch(console.error);
