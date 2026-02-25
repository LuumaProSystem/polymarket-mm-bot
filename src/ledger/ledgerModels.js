/**
 * ledgerModels.js - Module 9 Ledger Data Models
 * 
 * Based on PDF Module 9 (pages 2254-2362)
 * References: Polymarket Trading Bot.pdf - Module 9 PnL Ledger
 * 
 * @module ledger/models
 */

// ============================================
// SCHEMAS (typing comments per PDF Section 9.3)
// ============================================

/**
 * Fill - atomic input unit (PDF Section 9.3.1)
 * @typedef {Object} Fill
 * @property {string} fill_id - Unique fill identifier
 * @property {number} ts - Unix timestamp
 * @property {string} market_id - Market identifier
 * @property {string} token_id - YES or NO token identifier
 * @property {'BUY'|'SELL'} side - Trade side
 * @property {number} price - USDC per share
 * @property {number} shares - Number of shares
 * @property {number} notional_usdc - price * shares
 * @property {number} fee_usdc - Fee charged in USDC
 * @property {number} fee_shares - Fee collected in shares (for buys)
 * @property {string} order_id - Associated order ID
 * @property {string|null} batch_id - Batch ID if submitted in batch
 * @property {string} run_id - Evidence Bundle run segment
 * @property {'SIM'|'LIVE'} mode - Simulation or live
 * @property {'SIM_FILL'|'CLOB_FILL'} source - Fill source
 */

/**
 * Position lot - for FIFO realized PnL (PDF Section 9.3.2)
 * @typedef {Object} PositionLot
 * @property {string} market_id
 * @property {string} token_id
 * @property {string} lot_id
 * @property {number} shares_remaining
 * @property {number} cost_basis_usdc_total - Includes fees and slippage
 * @property {number} avg_cost - cost_basis / shares_original
 * @property {number} opened_ts
 * @property {string} source - parity-set, rollback, manual
 */

/**
 * Position - aggregate view (PDF Section 9.3.3)
 * @typedef {Object} Position
 * @property {string} market_id
 * @property {string} token_id
 * @property {number} shares_total
 * @property {number} avg_cost - Weighted from lots
 * @property {number} cost_basis_total_usdc
 * @property {number} last_mark_price
 * @property {number} unrealized_pnl_usdc
 * @property {number} realized_pnl_usdc
 * @property {number} last_updated_ts
 */

/**
 * MarketLedger - cross-token view (PDF Section 9.3.4)
 * @typedef {Object} MarketLedger
 * @property {string} market_id
 * @property {string} yes_token_id
 * @property {string} no_token_id
 * @property {number} position_yes
 * @property {number} position_no
 * @property {number} realized_pnl_total
 * @property {number} unrealized_pnl_total
 * @property {number} capital_locked_estimate
 * @property {'open'|'resolved'} settlement_status
 * @property {boolean} trade_blocked
 */

// ============================================
// EVIDENCE ARTIFACT SCHEMAS (per cycle)
// ============================================

/**
 * ledger_state.json schema
 * @typedef {Object} LedgerState
 * @property {string} timestamp - ISO timestamp
 * @property {string} cycleId - cycle_N format
 * @property {Position[]} positions - Array of positions
 * @property {Object} totals - Aggregated totals
 * @property {number} totals.gross_exposure_usd
 * @property {number} totals.net_pnl_usd
 */

/**
 * ledger_events.json schema
 * @typedef {Object} LedgerEvents
 * @property {string} timestamp - ISO timestamp
 * @property {string} cycleId - cycle_N format
 * @property {Fill[]} events - Array of fill events
 * @property {number} eventCount
 */

/**
 * reconciliation_stub.json schema (Day 1 stub)
 * @typedef {Object} ReconciliationStub
 * @property {string} timestamp - ISO timestamp
 * @property {string} cycleId - cycle_N format
 * @property {string} status - "STUB"
 * @property {string} notes
 * @property {Object[]} checks - Empty array for Day 1
 */

// ============================================
// FACTORY FUNCTIONS
// ============================================

/**
 * Create empty position
 * @returns {Position}
 */
function createEmptyPosition() {
  return {
    market_id: null,
    token_id: '',
    shares_total: 0,
    avg_cost: 0,
    cost_basis_total_usdc: 0,
    last_mark_price: 0,
    unrealized_pnl_usdc: 0,
    realized_pnl_usdc: 0,
    last_updated_ts: Date.now()
  };
}

/**
 * Create empty ledger state
 * @param {string} cycleId 
 * @returns {LedgerState}
 */
function createEmptyLedgerState(cycleId) {
  return {
    timestamp: new Date().toISOString(),
    cycleId: cycleId,
    positions: [],
    totals: {
      gross_exposure_usd: 0,
      net_pnl_usd: 0
    }
  };
}

/**
 * Create empty ledger events
 * @param {string} cycleId 
 * @returns {LedgerEvents}
 */
function createEmptyLedgerEvents(cycleId) {
  return {
    timestamp: new Date().toISOString(),
    cycleId: cycleId,
    events: [],
    eventCount: 0
  };
}

/**
 * Create reconciliation stub
 * @param {string} cycleId 
 * @returns {ReconciliationStub}
 */
function createReconciliationStub(cycleId) {
  return {
    timestamp: new Date().toISOString(),
    cycleId: cycleId,
    status: 'STUB',
    notes: 'Full reconciliation implemented Day 2',
    checks: []
  };
}

module.exports = {
  // Factory functions
  createEmptyPosition,
  createEmptyLedgerState,
  createEmptyLedgerEvents,
  createReconciliationStub
};
