// ARMED SIM test runner - with debug logging
require('dotenv').config();

process.env.SIM_MODE = 'true';
process.env.MAKER_ARMED = 'true';

const { MakerLane } = require('./src/maker/makerLane');

async function main() {
  console.log('🚀 Starting ARMED SIM with debug...');
  
  const lane = new MakerLane();
  
  console.log('SIM_MODE:', lane.clobAdapter?.simMode);
  console.log('Max submits per min:', lane.clobAdapter?.maxSubmitsPerMin);
  console.log('ARMED:', lane.armed);
  
  // Start the lane (this connects WS)
  lane.start();
  
  // Give it 45 seconds to collect data and run cycles
  console.log('\n⏳ Running for 45 seconds...');
  await new Promise(r => setTimeout(r, 45000));
  
  // Stop the lane
  lane.stop();
  
  // Find latest evidence
  const fs = require('fs');
  const path = require('path');
  const evidenceDir = './evidence';
  
  if (!fs.existsSync(evidenceDir)) {
    console.log('No evidence dir');
    process.exit(0);
  }
  
  const runs = fs.readdirSync(evidenceDir).filter(f => f.startsWith('maker_')).sort().reverse();
  if (runs.length === 0) {
    console.log('No runs found');
    process.exit(0);
  }
  
  const latestRun = runs[0];
  console.log('\n📁 Latest run:', latestRun);
  
  const cycles = fs.readdirSync(path.join(evidenceDir, latestRun))
    .filter(f => f.startsWith('cycle_'))
    .sort((a, b) => {
      const numA = parseInt(a.split('_')[1]);
      const numB = parseInt(b.split('_')[1]);
      return numB - numA;
    });
  
  if (cycles.length === 0) {
    console.log('No cycles found');
    process.exit(0);
  }
  
  // Find a cycle with allowed quotes
  let foundCycle = null;
  for (const cycleName of cycles.slice(0, 10)) {
    const cyclePath = path.join(evidenceDir, latestRun, cycleName);
    if (fs.existsSync(path.join(cyclePath, 'risk_decision.json'))) {
      const risk = JSON.parse(fs.readFileSync(path.join(cyclePath, 'risk_decision.json'), 'utf8'));
      if (risk.summary.allowed > 0) {
        foundCycle = cycleName;
        console.log(`\n✅ Found cycle with allowed quotes: ${cycleName}`);
        console.log(`   Allowed: ${risk.summary.allowed}, Denied: ${risk.summary.denied}`);
        break;
      }
    }
  }
  
  if (!foundCycle) {
    console.log('\n❌ No cycles with allowed quotes found in first 10 cycles');
    foundCycle = cycles[0];
  }
  
  const cyclePath = path.join(evidenceDir, latestRun, foundCycle);
  console.log('\n=== Cycle:', foundCycle, '===');
  
  // List all files in cycle
  const files = fs.readdirSync(cyclePath);
  console.log('\nFiles in cycle:');
  files.forEach(f => {
    const stat = fs.statSync(path.join(cyclePath, f));
    console.log(`  ${f}: ${(stat.size / 1024).toFixed(1)}KB`);
  });
  
  // Check for submit_intent
  if (fs.existsSync(path.join(cyclePath, 'submit_intent.json'))) {
    console.log('\n✅ submit_intent.json EXISTS');
    const si = JSON.parse(fs.readFileSync(path.join(cyclePath, 'submit_intent.json'), 'utf8'));
    console.log('  simMode:', si.simMode);
    console.log('  count:', si.count);
    if (si.intents?.[0]) {
      console.log('\n  First intent:');
      console.log('    tokenId:', si.intents[0].tokenId?.slice(0, 30) + '...');
      console.log('    side:', si.intents[0].side);
      console.log('    price:', si.intents[0].price);
      console.log('    size:', si.intents[0].size);
      console.log('    postOnly:', si.intents[0].postOnly);
      console.log('    tif:', si.intents[0].tif);
      console.log('    dontCross:', si.intents[0].dontCross);
    }
  } else {
    console.log('\n❌ submit_intent.json NOT FOUND');
  }
  
  // Check for submit_result
  if (fs.existsSync(path.join(cyclePath, 'submit_result.json'))) {
    console.log('\n✅ submit_result.json EXISTS');
    const sr = JSON.parse(fs.readFileSync(path.join(cyclePath, 'submit_result.json'), 'utf8'));
    console.log('  simMode:', sr.simMode);
    console.log('  results count:', sr.results?.length);
    if (sr.results?.[0]) {
      console.log('\n  First result:');
      console.log('    simulated:', sr.results[0].simulated);
      console.log('    would_submit:', sr.results[0].would_submit);
      console.log('    signing_skipped_reason:', sr.results[0].signing_skipped_reason);
    }
  } else {
    console.log('\n❌ submit_result.json NOT FOUND');
  }
  
  // Show risk decision sample
  if (fs.existsSync(path.join(cyclePath, 'risk_decision.json'))) {
    const risk = JSON.parse(fs.readFileSync(path.join(cyclePath, 'risk_decision.json'), 'utf8'));
    const allowed = risk.decisions.find(d => d.allowed);
    if (allowed) {
      console.log('\n=== Sample ALLOWED Risk Decision ===');
      console.log('  token_id:', allowed.token_id?.slice(0, 30) + '...');
      console.log('  side:', allowed.side);
      console.log('  price:', allowed.price);
      console.log('  size:', allowed.size);
      console.log('  edge_usd:', allowed.edge?.edge_usd);
      console.log('  edge_bps_notional:', allowed.edge?.edge_bps_notional);
      console.log('  net_bps:', allowed.edge?.net_bps);
      console.log('  spread_abs:', allowed.edge?.spread_abs);
    }
  }
  
  process.exit(0);
}

main().catch(e => {
  console.error(e);
  process.exit(1);
});
