/**
 * botStateStore.js - Load/save/get/set for persistent bot state
 */

const fs = require('fs');
const path = require('path');
const { createInitialState, validateBotState } = require('./botStateModels');

// Determine data directory
const DATA_DIR = path.join(__dirname, '..', '..', 'data');
const STATE_FILE = path.join(DATA_DIR, 'bot_state.json');

/**
 * Ensure data directory exists
 */
function ensureDataDir() {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
}

/**
 * Load bot state from disk
 * Returns initial state if file doesn't exist
 */
function loadBotState(commitHash = null) {
  ensureDataDir();
  
  if (!fs.existsSync(STATE_FILE)) {
    const initialState = createInitialState(commitHash);
    saveBotState(initialState);
    return initialState;
  }
  
  try {
    const data = fs.readFileSync(STATE_FILE, 'utf8');
    const state = JSON.parse(data);
    
    // Validate loaded state
    const validation = validateBotState(state);
    if (!validation.valid) {
      console.error('[botStateStore] Invalid state loaded, creating fresh state:', validation.errors);
      const freshState = createInitialState(commitHash);
      saveBotState(freshState);
      return freshState;
    }
    
    return state;
  } catch (error) {
    console.error('[botStateStore] Error loading state:', error.message);
    const freshState = createInitialState(commitHash);
    saveBotState(freshState);
    return freshState;
  }
}

/**
 * Save bot state to disk
 */
function saveBotState(state) {
  ensureDataDir();
  
  state.last_updated_ts = Date.now();
  
  try {
    fs.writeFileSync(STATE_FILE, JSON.stringify(state, null, 2));
    return true;
  } catch (error) {
    console.error('[botStateStore] Error saving state:', error.message);
    return false;
  }
}

/**
 * Get current bot state
 */
function getBotState(commitHash = null) {
  return loadBotState(commitHash);
}

/**
 * Update bot state with partial updates
 */
function setBotState(updates, commitHash = null) {
  const currentState = loadBotState(commitHash);
  const newState = { ...currentState, ...updates };
  
  // Ensure circuit_breaker is merged properly
  if (updates.circuit_breaker) {
    newState.circuit_breaker = {
      ...currentState.circuit_breaker,
      ...updates.circuit_breaker
    };
  }
  
  const validation = validateBotState(newState);
  if (!validation.valid) {
    throw new Error(`Invalid state update: ${validation.errors.join(', ')}`);
  }
  
  saveBotState(newState);
  return newState;
}

/**
 * Transition to a new mode
 */
function transitionMode(newMode, options = {}, commitHash = null) {
  const state = getBotState(commitHash);
  const oldMode = state.mode;
  
  const updates = { mode: newMode };
  
  if (newMode === 'PAUSED') {
    updates.paused_reason = options.reason || 'operator_pause';
  } else if (newMode === 'KILLED') {
    updates.kill_reason = options.reason || 'manual_kill';
  } else if (newMode === 'RUNNING') {
    // Resume clears pause reason
    updates.paused_reason = null;
  }
  
  const newState = setBotState(updates, commitHash);
  
  return { oldMode, newMode: newState.mode, state: newState };
}

/**
 * Trip the circuit breaker
 */
function tripCircuitBreaker(reason, commitHash = null) {
  const state = getBotState(commitHash);
  
  const updates = {
    mode: 'TRIPPED',
    circuit_breaker: {
      state: 'OPEN',
      trip_reason: reason,
      trip_count: state.circuit_breaker.trip_count + 1,
      last_trip_ts: Date.now()
    }
  };
  
  return setBotState(updates, commitHash);
}

/**
 * Clear the circuit breaker
 */
function clearCircuitBreaker(commitHash = null) {
  const state = getBotState(commitHash);
  
  const updates = {
    mode: 'RUNNING',
    circuit_breaker: {
      state: 'CLOSED',
      trip_reason: null,
      trip_count: state.circuit_breaker.trip_count,
      last_trip_ts: state.circuit_breaker.last_trip_ts
    }
  };
  
  return setBotState(updates, commitHash);
}

/**
 * Get blocked source based on current state
 */
function getBlockedSource() {
  const state = getBotState();
  
  if (state.mode === 'KILLED') {
    return { blocked: true, source: 'KILL_SWITCH', underlying: state.kill_reason };
  }
  
  if (state.mode === 'TRIPPED') {
    return { blocked: true, source: 'CIRCUIT_BREAKER', underlying: state.circuit_breaker.trip_reason };
  }
  
  if (state.mode === 'PAUSED') {
    return { blocked: true, source: 'OPERATOR_PAUSE', underlying: state.paused_reason };
  }
  
  return { blocked: false, source: null, underlying: null };
}

module.exports = {
  loadBotState,
  saveBotState,
  getBotState,
  setBotState,
  transitionMode,
  tripCircuitBreaker,
  clearCircuitBreaker,
  getBlockedSource,
  STATE_FILE
};
