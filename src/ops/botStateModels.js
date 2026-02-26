/**
 * botStateModels.js - Schema and validation for bot state
 */

const VALID_MODES = ['RUNNING', 'PAUSED', 'TRIPPED', 'KILLED'];
const VALID_CB_STATES = ['CLOSED', 'OPEN', 'HALF_OPEN'];

/**
 * Create initial bot state
 */
function createInitialState(commitHash = null) {
  return {
    mode: 'RUNNING',
    paused_reason: null,
    kill_reason: null,
    circuit_breaker: {
      state: 'CLOSED',
      trip_reason: null,
      trip_count: 0,
      last_trip_ts: null
    },
    last_updated_ts: Date.now(),
    commit_hash_at_write: commitHash || ''
  };
}

/**
 * Validate bot state schema
 */
function validateBotState(state) {
  const errors = [];
  
  if (!state) {
    return { valid: false, errors: ['State is null or undefined'] };
  }
  
  if (!VALID_MODES.includes(state.mode)) {
    errors.push(`Invalid mode: ${state.mode}. Must be one of: ${VALID_MODES.join(', ')}`);
  }
  
  if (state.mode === 'PAUSED' && !state.paused_reason) {
    errors.push('PAUSED state requires paused_reason');
  }
  
  if (state.mode === 'KILLED' && !state.kill_reason) {
    errors.push('KILLED state requires kill_reason');
  }
  
  if (state.circuit_breaker) {
    if (!VALID_CB_STATES.includes(state.circuit_breaker.state)) {
      errors.push(`Invalid CB state: ${state.circuit_breaker.state}`);
    }
    if (typeof state.circuit_breaker.trip_count !== 'number') {
      errors.push('circuit_breaker.trip_count must be a number');
    }
  }
  
  if (typeof state.last_updated_ts !== 'number') {
    errors.push('last_updated_ts must be a number');
  }
  
  return {
    valid: errors.length === 0,
    errors
  };
}

/**
 * Validate CLI command input
 */
function validateCommand(command, args) {
  const validCommands = ['status', 'pause', 'resume', 'kill', 'clear-cb', 'reset'];
  
  if (!validCommands.includes(command)) {
    return { valid: false, error: `Invalid command: ${command}. Valid: ${validCommands.join(', ')}` };
  }
  
  if (command === 'pause' && !args.reason) {
    return { valid: false, error: 'pause requires --reason="..."' };
  }
  
  if (command === 'kill' && !args.reason) {
    return { valid: false, error: 'kill requires --reason="..."' };
  }
  
  if (command === 'reset' && !args.force) {
    return { valid: false, error: 'reset requires --force flag' };
  }
  
  return { valid: true };
}

module.exports = {
  VALID_MODES,
  VALID_CB_STATES,
  createInitialState,
  validateBotState,
  validateCommand
};
