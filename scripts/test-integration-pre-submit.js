/**
 * Integration Test for Pre-Submit Check
 * Runs the maker lane for a few cycles to verify pre_submit_check.json is generated
 */

const { MakerLane } = require('../src/maker/makerLane');
const fs = require('fs');
const path = require('path');

async function runIntegrationTest() {
  console.log('🔧 Running Integration Test for Pre-Submit Check...\n');
  
  // Create a test maker lane
  const maker = new MakerLane();
  
  // Override some settings for testing
  maker.armed = true; // Enable order submission (SIM_MODE will still block)
  maker.clobAdapter.simMode = true; // Ensure SIM_MODE is on
  
  // Mock book state for testing
  const mockBookState = {
    '50744062494974182952526687590683382745232589512597858234884016728099566518207': { // YES token
      bestBid: 0.48,
      bestAsk: 0.52,
      bids: [{ price: 0.48, size: 100 }],
      asks: [{ price: 0.52, size: 100 }]
    },
    '24842324106480256387937865750110713174910704030443345677682651299627622770016': { // NO token
      bestBid: 0.48,
      bestAsk: 0.52,
      bids: [{ price: 0.48, size: 100 }],
      asks: [{ price: 0.52, size: 100 }]
    }
  };
  
  // Override the bookState for testing
  maker.bookState = mockBookState;
  
  // Run a few cycles manually
  const cyclesToRun = 3;
  console.log(`Running ${cyclesToRun} cycles...\n`);
  
  for (let i = 1; i <= cyclesToRun; i++) {
    console.log(`🔄 Cycle ${i}:`);
    
    // Manually call the loop logic
    const cyclePath = path.join(maker.evidencePath, `cycle_test_${i}`);
    fs.mkdirSync(cyclePath, { recursive: true });
    
    // Generate some test intents
    const testIntents = [
      {
        quote_id: `test_quote_${i}_1`,
        token_id: '50744062494974182952526687590683382745232589512597858234884016728099566518207',
        side: 'BUY',
        price: 0.51, // Should pass (0.51 < 0.52)
        size: 5,
        postOnly: true,
        tif: 'GTC',
        dontCross: true
      },
      {
        quote_id: `test_quote_${i}_2`,
        token_id: '50744062494974182952526687590683382745232589512597858234884016728099566518207',
        side: 'BUY',
        price: 0.53, // Should fail (0.53 >= 0.52)
        size: 5,
        postOnly: true,
        tif: 'GTC',
        dontCross: true
      },
      {
        quote_id: `test_quote_${i}_3`,
        token_id: '24842324106480256387937865750110713174910704030443345677682651299627622770016',
        side: 'SELL',
        price: 0.47, // Should fail (0.47 <= 0.48)
        size: 5,
        postOnly: true,
        tif: 'GTC',
        dontCross: true
      }
    ];
    
    // Submit each intent
    for (const intent of testIntents) {
      const orderPayload = {
        tokenId: intent.token_id,
        side: intent.side,
        price: intent.price,
        size: intent.size,
        postOnly: intent.postOnly,
        tif: intent.tif,
        dontCross: intent.dontCross
      };
      
      console.log(`  Submitting: ${intent.side} @ ${intent.price} (book: ${mockBookState[intent.token_id]?.bestBid}/${mockBookState[intent.token_id]?.bestAsk})`);
      
      const result = await maker.clobAdapter.placeOrder(orderPayload, { bookState: mockBookState });
      
      if (result.blocked) {
        console.log(`    ❌ Blocked: ${result.reason}`);
      } else {
        console.log(`    ✅ Accepted (SIM_MODE)`);
      }
    }
    
    console.log('');
  }
  
  // Check for pre_submit_check.json files
  console.log('📁 Checking for pre_submit_check.json files...');
  const evidenceBase = path.join(__dirname, '..', 'evidence');
  const latestRun = fs.readdirSync(evidenceBase)
    .filter(f => f.startsWith('maker_'))
    .sort()
    .reverse()[0];
  
  if (latestRun) {
    const runPath = path.join(evidenceBase, latestRun);
    const preSubmitFiles = [];
    
    function findPreSubmitFiles(dir) {
      const files = fs.readdirSync(dir);
      for (const file of files) {
        const fullPath = path.join(dir, file);
        const stat = fs.statSync(fullPath);
        if (stat.isDirectory()) {
          findPreSubmitFiles(fullPath);
        } else if (file === 'pre_submit_check.json') {
          preSubmitFiles.push(fullPath);
        }
      }
    }
    
    findPreSubmitFiles(runPath);
    
    console.log(`Found ${preSubmitFiles.length} pre_submit_check.json files`);
    
    // Show a sample
    if (preSubmitFiles.length > 0) {
      console.log('\n📄 Sample pre_submit_check.json:');
      const sample = JSON.parse(fs.readFileSync(preSubmitFiles[0], 'utf8'));
      console.log(JSON.stringify(sample, null, 2));
    }
  }
  
  console.log('\n✅ Integration test complete!');
}

runIntegrationTest().catch(err => {
  console.error('Integration test failed:', err);
  process.exit(1);
});
