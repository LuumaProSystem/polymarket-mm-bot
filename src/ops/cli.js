/**
 * cli.js - Operator CLI for bot control
 */

const { getBotState, transitionMode, clearCircuitBreaker, setBotState } = require('./botStateStore');
const { validateCommand } = require('./botStateModels');

// Get command from args
const args = process.argv.slice(2);
const command = args[0];

// Parse additional arguments
const parsedArgs = {};
for (let i = 1; i < args.length; i++) {
  const arg = args[i];
  if (arg.startsWith('--')) {
    const [key, value] = arg.substring(2).split('=');
    parsedArgs[key] = value || true;
  }
}

/**
 * Print current status
 */
async function cmdStatus() {
  const state = getBotState();
  
  console.log('=== Bot Status ===');
  console.log(`Mode: ${state.mode}`);
  console.log(`Paused Reason: ${state.paused_reason || 'N/A'}`);
  console.log(`Kill Reason: ${state.kill_reason || 'N/A'}`);
  console.log('');
  console.log('Circuit Breaker:');
  console.log(`  State: ${state.circuit_breaker.state}`);
  console.log(`  Trip Count: ${state.circuit_breaker.trip_count}`);
  console.log(`  Trip Reason: ${state.circuit_breaker.trip_reason || 'N/A'}`);
  console.log(`  Last Trip: ${state.circuit_breaker.last_trip_ts ? new Date(state.circuit_breaker.last_trip_ts).toISOString() : 'N/A'}`);
  console.log('');
  console.log(`Last Updated: ${new Date(state.last_updated_ts).toISOString()}`);
  console.log(`Commit Hash: ${state.commit_hash_at_write || 'N/A'}`);
}

/**
 * Pause the bot
 */
async function cmdPause() {
  const reason = parsedArgs.reason || 'operator_pause';
  const result = transitionMode('PAUSED', { reason });
  
  console.log(`=== Paused ===`);
  console.log(`Old Mode: ${result.oldMode}`);
  console.log(`New Mode: ${result.newMode}`);
  console.log(`Reason: ${reason}`);
}

/**
 * Resume the bot
 */
async function cmdResume() {
  const state = getBotState();
  
  if (state.mode === 'KILLED') {
    console.log('ERROR: Cannot resume from KILLED state. Use "reset --force" first.');
    process.exit(1);
  }
  
  if (state.mode === 'TRIPPED') {
    console.log('ERROR: Cannot resume from TRIPPED state. Use "clear-cb" first.');
    process.exit(1);
  }
  
  const result = transitionMode('RUNNING', {});
  
  console.log(`=== Resumed ===`);
  console.log(`Old Mode: ${result.oldMode}`);
  console.log(`New Mode: ${result.newMode}`);
}

/**
 * Kill the bot
 */
async function cmdKill() {
  const reason = parsedArgs.reason || 'manual_kill';
  const result = transitionMode('KILLED', { reason });
  
  console.log(`=== Killed ===`);
  console.log(`Old Mode: ${result.oldMode}`);
  console.log(`New Mode: ${result.newMode}`);
  console.log(`Reason: ${reason}`);
  console.log('');
  console.log('WARNING: Bot is now in terminal KILLED state.');
  console.log('Use "reset --force" to clear KILLED state.');
}

/**
 * Clear circuit breaker
 */
async function cmdClearCB() {
  const state = getBotState();
  
  if (state.mode !== 'TRIPPED') {
    console.log(`Note: Circuit breaker is not TRIPPED (current: ${state.mode}). Clearing anyway.`);
  }
  
  const newState = clearCircuitBreaker();
  
  console.log(`=== Circuit Breaker Cleared ===`);
  console.log(`Old CB State: ${state.circuit_breaker.state}`);
  console.log(`New CB State: ${newState.circuit_breaker.state}`);
  console.log(`Trip Count: ${newState.circuit_breaker.trip_count}`);
}

/**
 * Reset bot (clear KILLED state)
 */
async function cmdReset() {
  const state = getBotState();
  
  if (state.mode !== 'KILLED') {
    console.log(`Note: Bot is not KILLED (current: ${state.mode}). Nothing to reset.`);
    return;
  }
  
  const updates = {
    mode: 'RUNNING',
    kill_reason: null
  };
  
  const newState = setBotState(updates);
  
  console.log(`=== Reset ===`);
  console.log(`Old Mode: ${state.mode}`);
  console.log(`New Mode: ${newState.mode}`);
  console.log('KILLED state cleared.');
}

/**
 * Main CLI handler
 */
async function main() {
  if (!command) {
    console.log('Usage: node src/ops/cli.js <command> [options]');
    console.log('');
    console.log('Commands:');
    console.log('  status              Show current bot status');
    console.log('  pause --reason="..."  Pause the bot');
    console.log('  resume              Resume from PAUSED');
    console.log('  kill --reason="..."   Kill the bot (terminal)');
    console.log('  clear-cb            Clear circuit breaker');
    console.log('  reset --force       Reset from KILLED state');
    console.log('');
    console.log('Examples:');
    console.log('  node src/ops/cli.js status');
    console.log('  node src/ops/cli.js pause --reason="operator_pause"');
    console.log('  node src/ops/cli.js resume');
    console.log('  node src/ops/cli.js kill --reason="manual_kill"');
    console.log('  node src/ops/cli.js clear-cb');
    console.log('  node src/ops/cli.js reset --force');
    process.exit(1);
  }
  
  const validation = validateCommand(command, parsedArgs);
  if (!validation.valid) {
    console.error(`ERROR: ${validation.error}`);
    process.exit(1);
  }
  
  try {
    switch (command) {
      case 'status':
        await cmdStatus();
        break;
      case 'pause':
        await cmdPause();
        break;
      case 'resume':
        await cmdResume();
        break;
      case 'kill':
        await cmdKill();
        break;
      case 'clear-cb':
        await cmdClearCB();
        break;
      case 'reset':
        await cmdReset();
        break;
      default:
        console.error(`Unknown command: ${command}`);
        process.exit(1);
    }
  } catch (error) {
    console.error(`ERROR: ${error.message}`);
    process.exit(1);
  }
}

main();
