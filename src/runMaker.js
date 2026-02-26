/**
 * Canonical MakerLane Runner
 * 
 * This is the ONLY allowed entrypoint for running the Polymarket MM bot.
 * 
 * Usage:
 *   node src/runMaker.js              # Run indefinitely (or until --minutes)
 *   node src/runMaker.js --minutes 10 # Run for 10 minutes
 *   node src/runMaker.js --once       # Run single cycle (debug mode)
 * 
 * Or via npm:
 *   npm run maker        # Run for 10 minutes
 *   npm run maker:once   # Run single cycle
 *   npm run test:maker   # Run integration test
 * 
 * WARNING: This runs in SIMULATION mode by default.
 *          Set ARMED=true in .env for live trading.
 */

// Load environment FIRST
require('dotenv').config();

const { MakerLane } = require('./maker/makerLane');
const fs = require('fs');
const path = require('path');

// Parse CLI arguments
const args = process.argv.slice(2);
let runtimeMinutes = null;
let runOnce = false;

for (let i = 0; i < args.length; i++) {
  if (args[i] === '--minutes' && args[i + 1]) {
    runtimeMinutes = parseInt(args[i + 1], 10);
    i++;
  } else if (args[i] === '--once') {
    runOnce = true;
  }
}

// Banner function
function printBanner() {
  const banner = `
╔══════════════════════════════════════════════════════════════╗
║           POLYMARKET MAKER LANE v2.0 — CANONICAL              ║
╠══════════════════════════════════════════════════════════════╣
║  Entry Point: src/runMaker.js                                ║
║  Engine:      src/maker/makerLane.js                         ║
╚══════════════════════════════════════════════════════════════╝
`;
  console.log(banner);
}

// Print environment diagnostics
function printEnvDiagnostics() {
  console.log('\n📋 ENVIRONMENT DIAGNOSTICS');
  console.log('═'.repeat(60));
  
  const envVars = {
    'SIM_MODE': process.env.SIM_MODE,
    'SIM_FILL_MODE': process.env.SIM_FILL_MODE,
    'SIM_FILL_MAX_MS': process.env.SIM_FILL_MAX_MS,
    'ARMED': process.env.ARMED,
    'MAKER_ARMED': process.env.MAKER_ARMED,
    'QUOTE_USD': process.env.QUOTE_USD,
    'QUOTE_STYLE': process.env.QUOTE_STYLE,
    'TICK': process.env.TICK,
    'MAX_ORDERS_PER_CYCLE': process.env.MAX_ORDERS_PER_CYCLE,
    'MAX_TOKEN_INV_USD': process.env.MAX_TOKEN_INV_USD,
    'MAX_MARKET_INV_USD': process.env.MAX_MARKET_INV_USD,
    'MAX_GLOBAL_INV_USD': process.env.MAX_GLOBAL_INV_USD,
    'SKEW_BPS': process.env.SKEW_BPS,
    'LOOP_INTERVAL_MS': process.env.LOOP_INTERVAL_MS,
    'EVIDENCE_MODE': process.env.EVIDENCE_MODE
  };
  
  // Resolve evidence dir
  const evidenceDir = path.join(__dirname, '..', 'evidence');
  
  console.log(`\n📁 Working Directory: ${process.cwd()}`);
  console.log(`📁 Repo Root:        ${path.join(__dirname, '..')}`);
  console.log(`📁 Evidence Dir:     ${evidenceDir}`);
  
  // Check if evidence dir exists
  if (fs.existsSync(evidenceDir)) {
    console.log(`   ✅ Evidence directory exists`);
  } else {
    console.log(`   ⚠️  Evidence directory does NOT exist - will be created`);
  }
  
  console.log('\n🔧 Configuration:');
  for (const [key, value] of Object.entries(envVars)) {
    const display = value !== undefined ? value : '(not set)';
    const indicator = value !== undefined ? '✓' : '○';
    console.log(`   ${indicator} ${key}: ${display}`);
  }
  
  console.log('\n🛡️  Safety Status:');
  if (process.env.SIM_MODE === 'true') {
    console.log('   ✅ SIM_MODE = true (SAFE - no real trades)');
  } else {
    console.log('   ⚠️  SIM_MODE not true - LIVE TRADING POSSIBLE');
  }
  
  if (process.env.ARMED === 'true' || process.env.MAKER_ARMED === 'true') {
    console.log('   ⚠️  ARMED = true - orders will be submitted to CLOB');
  } else {
    console.log('   ✅ ARMED not true - orders will be SIMULATED only');
  }
  
  console.log('\n' + '═'.repeat(60));
  
  // Save startup_env.json
  const startupEnvPath = path.join(evidenceDir, 'startup_env.json');
  try {
    if (!fs.existsSync(evidenceDir)) {
      fs.mkdirSync(evidenceDir, { recursive: true });
    }
    fs.writeFileSync(startupEnvPath, JSON.stringify({
      timestamp: new Date().toISOString(),
      cwd: process.cwd(),
      repoRoot: path.join(__dirname, '..'),
      evidenceDir: evidenceDir,
      env: envVars,
      safety: {
        simMode: process.env.SIM_MODE === 'true',
        armed: process.env.ARMED === 'true' || process.env.MAKER_ARMED === 'true'
      }
    }, null, 2));
    console.log(`📝 Saved startup_env.json`);
  } catch (err) {
    console.log(`⚠️  Could not save startup_env.json: ${err.message}`);
  }
  
  return { evidenceDir, envVars };
}

// Main runner
async function main() {
  printBanner();
  
  const { evidenceDir, envVars } = printEnvDiagnostics();
  
  console.log('\n🚀 Creating MakerLane instance...');
  const makerLane = new MakerLane();
  
  console.log('✅ MakerLane instantiated');
  console.log(`   Evidence Path: ${makerLane.evidencePath}`);
  
  // Determine runtime
  const runtimeMs = runtimeMinutes ? runtimeMinutes * 60 * 1000 : null;
  
  if (runOnce) {
    console.log('\n🔄 Running single cycle (--once mode)...');
    // Fix: Initialize evidence folder and set running for --once mode
    const fs = require('fs');
    const path = require('path');
    if (!fs.existsSync(makerLane.evidencePath)) {
      fs.mkdirSync(makerLane.evidencePath, { recursive: true });
    }
    
    // Day 3: Run Configuration Capture (for --once mode)
    // Get actual git commit hash
    let gitCommitHash = 'unknown';
    try {
      const { execSync } = require('child_process');
      gitCommitHash = execSync('git rev-parse HEAD', { cwd: __dirname + '/..', encoding: 'utf8' }).trim();
    } catch (e) {
      console.log('[Day3] Warning: Could not get git commit hash:', e.message);
    }
    
    const runConfig = {
      SIM_MODE: process.env.SIM_MODE === 'true',
      LIVE_MODE: process.env.LIVE_MODE === 'true',
      DRY_SIGN: process.env.DRY_SIGN === 'true',
      TEST_MISMATCH: process.env.TEST_MISMATCH === 'true',
      // Module 13: Safety controls
      KILL_SWITCH: process.env.KILL_SWITCH === 'true',
      KILL_SWITCH_REASON: process.env.KILL_SWITCH_REASON || null,
      CIRCUIT_BREAKER_THRESHOLD: parseInt(process.env.CIRCUIT_BREAKER_THRESHOLD) || 3,
      CIRCUIT_BREAKER_RECON_WEIGHT: parseInt(process.env.CIRCUIT_BREAKER_RECON_WEIGHT) || 2,
      CIRCUIT_BREAKER_SUBMIT_WEIGHT: parseInt(process.env.CIRCUIT_BREAKER_SUBMIT_WEIGHT) || 1,
      commit_hash: gitCommitHash,
      timestamp: new Date().toISOString(),
      strategy_name: 'MakerLane_v2',
      truth_source_selected: process.env.LIVE_MODE === 'true' ? 'LIVE' : 'SIM'
    };
    fs.writeFileSync(
      path.join(makerLane.evidencePath, 'run_config.json'),
      JSON.stringify(runConfig, null, 2)
    );
    console.log('[Day3] Run config saved');
    
    makerLane.running = true;
    makerLane.loopCount = 0;
    try {
      await makerLane.loop();
      console.log('\n✅ Single cycle completed');
    } catch (err) {
      console.error('\n❌ Error in cycle:', err.message);
    }
  } else {
    console.log('\n▶️  Starting MakerLane...');
    makerLane.start();
    
    if (runtimeMs) {
      console.log(`⏱️  Will run for ${runtimeMinutes} minutes...`);
      
      // Setup graceful shutdown
      let shuttingDown = false;
      const shutdown = async () => {
        if (shuttingDown) return;
        shuttingDown = true;
        console.log('\n🛑 Shutting down...');
        makerLane.stop();
        
        // Find latest evidence folder
        if (fs.existsSync(evidenceDir)) {
          const folders = fs.readdirSync(evidenceDir)
            .filter(f => f.startsWith('cycle_') || f.startsWith('run_'))
            .sort()
            .reverse();
          if (folders.length > 0) {
            console.log(`📁 Latest evidence: ${folders[0]}`);
          }
        }
        
        process.exit(0);
      };
      
      // Handle signals
      process.on('SIGINT', shutdown);
      process.on('SIGTERM', shutdown);
      
      // Wait for runtime
      await new Promise(resolve => setTimeout(resolve, runtimeMs));
      await shutdown();
    } else {
      console.log('⏱️  Running indefinitely. Press Ctrl+C to stop.');
    }
  }
}

main().catch(err => {
  console.error('Fatal error:', err);
  process.exit(1);
});
