/**
 * ledgerStore.js - Module 9 Ledger Store (In-Memory + Persistence)
 * 
 * Based on PDF Module 9
 * References: Polymarket Trading Bot.pdf - Module 9 PnL Ledger
 * 
 * @module ledger/store
 */

const fs = require('fs');
const path = require('path');
const { createEmptyLedgerState, createEmptyLedgerEvents, createReconciliationStub } = require('./ledgerModels');
const { calculateUnrealizedPnL, calculateGrossExposure, calculateNetPnL } = require('./ledgerMath');
const { loadState, saveState, getPersistEvidence, deleteState } = require('./persistence');
const { reconcileIncremental, reconcilePeriodic, createReconciliationEvidence } = require('./reconciliation');
const { calculateBankroll, createBankrollReport } = require('./bankroll');
const { createLot, matchFIFO, updateLotsAfterSell } = require('./lots');

/**
 * LedgerStore - maintains positions and handles persistence
 */
class LedgerStore {
  constructor(options = {}) {
    this.evidenceDir = options.evidenceDir || './evidence';
    this.positions = new Map(); // key: token_id -> Position
    this.events = []; // Array of fill events
    this.currentCycleId = 'cycle_1';
    this.reconciliationPaused = false; // Per Module 9.7 - fail-closed
    
    // Lots tracking (per Module 9.3.2)
    this.lots = new Map(); // key: token_id -> Array of lots
    
    // Per PDF Section 9.3: keyed by (market_id, token_id)
    this.positionsByMarket = new Map(); // key: market_id -> token_id -> Position
    
    // Persistence path
    this.persistencePath = options.persistencePath || null;
  }

  setCycleId(cycleId) {
    this.currentCycleId = cycleId;
  }

  getPosition(tokenId) {
    return this.positions.get(tokenId) || null;
  }

  getAllPositions() {
    return Array.from(this.positions.values());
  }

  setPosition(tokenId, position) {
    this.positions.set(tokenId, position);
  }

  addEvent(fill) {
    this.events.push(fill);
  }

  getEvents() {
    return [...this.events];
  }

  clearEvents() {
    this.events = [];
  }

  generateLedgerState(markPrices = {}) {
    const positions = this.getAllPositions().map(pos => {
      const markPrice = markPrices[pos.token_id] || pos.last_mark_price || 0;
      
      // Calculate unrealized PnL
      let unrealizedPnl = 0;
      if (pos.shares_total > 0 && markPrice > 0) {
        const currentValue = pos.shares_total * markPrice;
        unrealizedPnl = currentValue - pos.cost_basis_total_usdc;
      }

      return {
        token_id: pos.token_id,
        market_id: pos.market_id,
        qty: pos.shares_total,
        avg_entry: pos.avg_cost,
        cost_usd: pos.cost_basis_total_usdc,
        realized_pnl_usd: pos.realized_pnl_usdc || 0,
        unrealized_pnl_usd: unrealizedPnl,
        mark_price: markPrice
      };
    });

    // Calculate totals
    const markPricesMap = {};
    for (const pos of positions) {
      markPricesMap[pos.token_id] = pos.mark_price || 0;
    }
    const grossExposure = calculateGrossExposure(positions, markPricesMap);
    const netPnl = calculateNetPnL(positions);

    return {
      timestamp: new Date().toISOString(),
      cycleId: this.currentCycleId,
      positions,
      totals: {
        gross_exposure_usd: grossExposure,
        net_pnl_usd: netPnl
      }
    };
  }

  generateLedgerEvents() {
    return {
      timestamp: new Date().toISOString(),
      cycleId: this.currentCycleId,
      events: this.events.map(e => ({
        type: 'FILL_INGESTED',
        token_id: e.token_id,
        side: e.side,
        price: e.price,
        size: e.shares,
        usd_notional: e.notional_usdc,
        mode: e.mode || 'SIM',
        source: e.source || 'SIM_FILL'
      })),
      eventCount: this.events.length
    };
  }

  generateReconciliationStub() {
    return createReconciliationStub(this.currentCycleId);
  }

  writeEvidence(cycleDir) {
    // Ensure directory exists
    if (!fs.existsSync(cycleDir)) {
      fs.mkdirSync(cycleDir, { recursive: true });
    }

    // Write ledger_state.json
    const statePath = path.join(cycleDir, 'ledger_state.json');
    const state = this.generateLedgerState();
    fs.writeFileSync(statePath, JSON.stringify(state, null, 2));
    console.log(`[Ledger] Written: ${statePath}`);

    // Write ledger_events.json
    const eventsPath = path.join(cycleDir, 'ledger_events.json');
    const events = this.generateLedgerEvents();
    fs.writeFileSync(eventsPath, JSON.stringify(events, null, 2));
    console.log(`[Ledger] Written: ${eventsPath}`);

    // Write reconciliation_stub.json
    const reconPath = path.join(cycleDir, 'reconciliation_stub.json');
    const recon = this.generateReconciliationStub();
    fs.writeFileSync(reconPath, JSON.stringify(recon, null, 2));
    console.log(`[Ledger] Written: ${reconPath}`);

    // Clear events after writing
    this.clearEvents();

    return { statePath, eventsPath, reconPath };
  }

  /**
   * Save state to persistence layer (per Module 9.6)
   */
  persist() {
    if (!this.persistencePath) {
      this.persistencePath = require('./persistence').STATE_FILE;
    }
    
    const state = {
      timestamp: new Date().toISOString(),
      cycleId: this.currentCycleId,
      positions: Array.from(this.positions.values()),
      lots: Array.from(this.lots.entries()),
      reconciliationPaused: this.reconciliationPaused
    };
    
    return saveState(state);
  }

  /**
   * Load state from persistence layer (per Module 9.6)
   */
  loadFromPersistence() {
    const state = loadState();
    if (!state) return false;
    
    // Restore positions
    if (state.positions) {
      this.positions.clear();
      for (const pos of state.positions) {
        this.positions.set(pos.token_id, pos);
      }
    }
    
    // Restore lots
    if (state.lots) {
      this.lots = new Map(state.lots);
    }
    
    // Restore reconciliation state
    if (state.reconciliationPaused !== undefined) {
      this.reconciliationPaused = state.reconciliationPaused;
    }
    
    return true;
  }

  /**
   * Run reconciliation check (per Module 9.7 + Module 9C)
   * @param {Object} externalState - External state from Polymarket
   * @param {string} type - 'INCREMENTAL' or 'PERIODIC'
   * @returns {Object} Reconciliation result
   */
  reconcile(externalState, type = 'INCREMENTAL') {
    const ledgerState = {
      positions: Array.from(this.positions.values()),
      cash_balance_usd: externalState.cashBalance || 100 // Default $100 bankroll
    };
    
    const liveMode = process.env.LIVE_MODE === 'true';
    const options = { liveMode };
    
    let result;
    if (type === 'PERIODIC') {
      result = reconcilePeriodic(ledgerState, externalState, options);
    } else {
      result = reconcileIncremental(ledgerState, externalState, options);
    }
    
    // Fail-closed: pause trading on mismatch
    if (result.action === 'PAUSE_TRADING') {
      this.reconciliationPaused = true;
      console.warn(`[Ledger] ⚠️ RECONCILIATION MISMATCH - TRADING PAUSED: ${result.mismatch_reasons.join(', ')}`);
    }
    
    return result;
  }

  /**
   * Check if trading is allowed (per Module 9.7)
   * @returns {boolean} True if trading allowed
   */
  isTradingAllowed() {
    return !this.reconciliationPaused;
  }

  /**
   * Resume trading after successful reconciliation
   */
  resumeTrading() {
    this.reconciliationPaused = false;
    console.log('[Ledger] ✅ Trading resumed after successful reconciliation');
  }

  /**
   * Calculate bankroll (per Module 9.10)
   * @param {number} openOrdersValue - Value locked in open orders
   * @returns {Object} Bankroll report
   */
  getBankroll(openOrdersValue = 0) {
    const ledgerState = {
      positions: Array.from(this.positions.values()),
      cash_balance_usd: 100 // Default or load from state
    };
    
    return calculateBankroll(ledgerState, openOrdersValue);
  }

  /**
   * Ingest a fill and update lots (per Module 9.3, 9.4)
   * @param {Object} fill - Fill object
   */
  ingestFill(fill) {
    const tokenKey = `${fill.market_id}:${fill.token_id}`;
    
    // Get existing lots for this token
    if (!this.lots.has(tokenKey)) {
      this.lots.set(tokenKey, []);
    }
    const tokenLots = this.lots.get(tokenKey);
    
    if (fill.side === 'BUY') {
      // Create new lot
      const newLot = createLot(fill);
      tokenLots.push(newLot);
    } else if (fill.side === 'SELL') {
      // Match against buy lots (FIFO)
      const buyLots = tokenLots.filter(l => l.shares_remaining > 0);
      const matchResult = matchFIFO(buyLots, fill);
      
      if (matchResult.success) {
        // Update lots
        const updatedLots = updateLotsAfterSell(tokenLots, matchResult.matchedLots);
        this.lots.set(tokenKey, updatedLots);
        
        // Update position with realized PnL
        const pos = this.positions.get(fill.token_id);
        if (pos) {
          pos.realized_pnl_usdc = (pos.realized_pnl_usdc || 0) + matchResult.realizedPnL;
        }
      } else {
        console.warn(`[Ledger] ⚠️ FIFO match failed: ${matchResult.error}`);
      }
    }
  }

  loadFromState(statePath) {
    if (!fs.existsSync(statePath)) {
      console.log(`[Ledger] No previous state found at ${statePath}`);
      return;
    }

    try {
      const state = JSON.parse(fs.readFileSync(statePath, 'utf8'));
      
      if (state.positions && Array.isArray(state.positions)) {
        for (const pos of state.positions) {
          this.positions.set(pos.token_id, {
            market_id: pos.market_id,
            token_id: pos.token_id,
            shares_total: pos.qty,
            avg_cost: pos.avg_entry,
            cost_basis_total_usdc: pos.cost_usd,
            realized_pnl_usdc: pos.realized_pnl_usd,
            unrealized_pnl_usdc: pos.unrealized_pnl_usd,
            last_mark_price: pos.mark_price,
            last_updated_ts: Date.now()
          });
        }
      }
      console.log(`[Ledger] Loaded ${this.positions.size} positions from previous state`);
    } catch (err) {
      console.error(`[Ledger] Error loading state: ${err.message}`);
    }
  }

  getSummary() {
    const posCount = this.positions.size;
    const eventCount = this.events.length;
    return `[Ledger] Positions: ${posCount}, Pending Events: ${eventCount}, Cycle: ${this.currentCycleId}`;
  }

  initialize(evidencePath, cycleId) {
    this.evidenceDir = evidencePath;
    this.currentCycleId = cycleId;
    this.positions.clear();
    this.events = [];
    console.log(`[Ledger] Initialized at ${evidencePath}, cycle ${cycleId}`);
  }
}

// Export both class and singleton
const ledgerStore = new LedgerStore();
module.exports = ledgerStore;
module.exports.LedgerStore = LedgerStore;
