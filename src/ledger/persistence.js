/**
 * Ledger Persistence Layer
 * 
 * Per PDF Module 9.6 - Ledger write path
 * Atomic writes (tmp → rename) for crash safety
 * Path: state/ledger_state.json
 */

const fs = require('fs');
const path = require('path');

const STATE_DIR = path.join(__dirname, '../../state');
const STATE_FILE = path.join(STATE_DIR, 'ledger_state.json');

/**
 * Ensure state directory exists
 */
function ensureStateDir() {
  if (!fs.existsSync(STATE_DIR)) {
    fs.mkdirSync(STATE_DIR, { recursive: true });
  }
}

/**
 * Atomic write: write to temp file then rename
 * @param {Object} data - Data to write
 * @param {string} filePath - Target file path
 * @returns {boolean} Success
 */
function atomicWrite(data, filePath) {
  ensureStateDir();
  
  const tmpPath = `${filePath}.tmp.${Date.now()}`;
  
  try {
    fs.writeFileSync(tmpPath, JSON.stringify(data, null, 2), 'utf8');
    fs.renameSync(tmpPath, filePath);
    return true;
  } catch (err) {
    // Clean up temp file on error
    if (fs.existsSync(tmpPath)) {
      fs.unlinkSync(tmpPath);
    }
    throw err;
  }
}

/**
 * Load ledger state from disk
 * @returns {Object|null} Ledger state or null if not found
 */
function loadState() {
  try {
    if (fs.existsSync(STATE_FILE)) {
      const data = fs.readFileSync(STATE_FILE, 'utf8');
      return JSON.parse(data);
    }
    return null;
  } catch (err) {
    console.error('[Ledger Persistence] Error loading state:', err.message);
    return null;
  }
}

/**
 * Save ledger state to disk (atomic write)
 * @param {Object} state - Ledger state
 * @returns {boolean} Success
 */
function saveState(state) {
  try {
    atomicWrite(state, STATE_FILE);
    return true;
  } catch (err) {
    console.error('[Ledger Persistence] Error saving state:', err.message);
    return false;
  }
}

/**
 * Get persistence evidence (for per-cycle artifact)
 * @returns {Object} Persistence evidence
 */
function getPersistEvidence() {
  const stateExists = fs.existsSync(STATE_FILE);
  let stateHash = null;
  
  if (stateExists) {
    const data = fs.readFileSync(STATE_FILE, 'utf8');
    // Simple hash for evidence
    stateHash = `sha256:${require('crypto').createHash('sha256').update(data).digest('hex').slice(0, 16)}`;
  }
  
  return {
    path: STATE_FILE,
    state_exists: stateExists,
    state_hash: stateHash,
    written_at: new Date().toISOString()
  };
}

/**
 * Delete state file (for testing)
 * @returns {boolean} Success
 */
function deleteState() {
  try {
    if (fs.existsSync(STATE_FILE)) {
      fs.unlinkSync(STATE_FILE);
    }
    return true;
  } catch (err) {
    console.error('[Ledger Persistence] Error deleting state:', err.message);
    return false;
  }
}

module.exports = {
  STATE_DIR,
  STATE_FILE,
  ensureStateDir,
  atomicWrite,
  loadState,
  saveState,
  getPersistEvidence,
  deleteState
};
