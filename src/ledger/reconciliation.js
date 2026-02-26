/**
 * Reconciliation Engine
 * 
 * Per PDF Module 9.7 - Reconciliation (the "truth alignment" engine)
 * Per Module 9C - Truth Lock Enforcement
 * Fail-closed: pauses trading on any P0 mismatch
 * 
 * Truth source behavior:
 * - SIM_MODE: Compare internal ledger vs simulated expectations
 * - LIVE_MODE: Compare internal ledger vs external Polymarket API
 */

const fs = require('fs');
const path = require('path');

/**
 * Determine truth source based on mode
 * @param {boolean} liveMode - Whether LIVE_MODE is enabled
 * @returns {string} 'SIM' or 'LIVE'
 */
function getTruthSource(liveMode) {
  return liveMode ? 'LIVE' : 'SIM';
}

/**
 * Run incremental reconciliation after each trade
 * @param {Object} ledgerState - Current ledger state
 * @param {Object} externalState - State from Polymarket (balances, positions)
 * @param {Object} options - Reconciliation options
 * @returns {Object} Reconciliation result
 */
function reconcileIncremental(ledgerState, externalState, options = {}) {
  const liveMode = options.liveMode || process.env.LIVE_MODE === 'true';
  const truthSource = getTruthSource(liveMode);
  
  const mismatches = [];
  let severity = 'INFO';
  
  // Check 1: Position consistency
  if (externalState.positions) {
    for (const extPos of externalState.positions) {
      const ledgerPos = ledgerState.positions?.find(
        p => p.market_id === extPos.market_id && p.token_id === extPos.token_id
      );
      
      if (!ledgerPos) {
        if (extPos.shares_total > 0) {
          mismatches.push(`Position missing in ledger: ${extPos.market_id}/${extPos.token_id}`);
          severity = 'P0';
        }
        continue;
      }
      
      const shareDiff = Math.abs(ledgerPos.shares_total - extPos.shares_total);
      if (shareDiff > 0.01) {
        mismatches.push(`Share mismatch ${extPos.market_id}/${extPos.token_id}: ledger=${ledgerPos.shares_total}, external=${extPos.shares_total}, diff=${shareDiff}`);
        severity = severity === 'INFO' ? 'WARN' : severity;
      }
    }
  }
  
  // Check 2: Cash balance consistency
  if (externalState.bankroll !== undefined) {
    const ledgerBankroll = ledgerState.cash_balance_usd || 0;
    const bankrollDiff = Math.abs(ledgerBankroll - externalState.bankroll);
    if (bankrollDiff > 1.0) {
      mismatches.push(`Bankroll mismatch: ledger=${ledgerBankroll}, external=${externalState.bankroll}, diff=${bankrollDiff}`);
      severity = severity === 'INFO' ? 'WARN' : severity;
    }
  }
  
  const reconciled = mismatches.length === 0;
  const action = reconciled ? 'CONTINUE' : 'PAUSE_TRADING';
  
  // Fail-closed: any P0 severity = PAUSE
  if (severity === 'P0') {
    return {
      reconciled: false,
      mismatch_reasons: mismatches,
      mismatch_severity: severity,
      action: 'PAUSE_TRADING',
      timestamp: new Date().toISOString(),
      truth_source: truthSource
    };
  }
  
  return {
    reconciled,
    mismatch_reasons: mismatches,
    mismatch_severity: severity,
    action,
    timestamp: new Date().toISOString(),
    truth_source: truthSource
  };
}

/**
 * Run periodic full reconciliation
 * @param {Object} ledgerState - Current ledger state
 * @param {Object} externalState - Full external state from Polymarket
 * @param {Object} options - Reconciliation options
 * @returns {Object} Reconciliation result
 */
function reconcilePeriodic(ledgerState, externalState, options = {}) {
  const liveMode = options.liveMode || process.env.LIVE_MODE === 'true';
  const truthSource = getTruthSource(liveMode);
  
  const mismatches = [];
  let severity = 'INFO';
  
  // Full balance check
  if (externalState.balances) {
    for (const [token, balance] of Object.entries(externalState.balances)) {
      // Compare with ledger's cash position
      const ledgerCash = ledgerState.cash_balance_usd || 0;
      if (token === 'USDC' && Math.abs(ledgerCash - balance) > 1.0) {
        mismatches.push(`USDC balance mismatch: ledger=${ledgerCash}, external=${balance}`);
        severity = 'WARN';
      }
    }
  }
  
  // Full position rebuild check
  if (externalState.rebuiltPositions) {
    for (const rebuilt of externalState.rebuiltPositions) {
      const ledgerPos = ledgerState.positions?.find(
        p => p.market_id === rebuilt.market_id && p.token_id === rebuilt.token_id
      );
      
      if (!ledgerPos) {
        if (rebuilt.shares_total > 0) {
          mismatches.push(`Rebuilt position not in ledger: ${rebuilt.market_id}/${rebuilt.token_id}`);
          severity = 'P0';
        }
        continue;
      }
      
      const shareDiff = Math.abs(ledgerPos.shares_total - rebuilt.shares_total);
      const costDiff = Math.abs(ledgerPos.cost_basis_total_usdc - rebuilt.cost_basis_total_usdc);
      
      if (shareDiff > 0.01) {
        mismatches.push(`Position share drift: ${rebuilt.market_id}/${rebuilt.token_id}, diff=${shareDiff}`);
        severity = severity === 'INFO' ? 'WARN' : severity;
      }
      if (costDiff > 1.0) {
        mismatches.push(`Position cost drift: ${rebuilt.market_id}/${rebuilt.token_id}, diff=${costDiff}`);
        severity = severity === 'INFO' ? 'WARN' : severity;
      }
    }
  }
  
  const reconciled = mismatches.length === 0;
  
  return {
    reconciled,
    mismatch_reasons: mismatches,
    mismatch_severity: severity,
    action: reconciled ? 'CONTINUE' : 'PAUSE_TRADING',
    timestamp: new Date().toISOString(),
    type: 'PERIODIC',
    truth_source: truthSource
  };
}

/**
 * Create reconciliation evidence
 * @param {Object} result - Reconciliation result
 * @returns {Object} Evidence object
 */
function createReconciliationEvidence(result) {
  return {
    recon_id: `recon_${Date.now()}`,
    timestamp: result.timestamp,
    reconciled: result.reconciled,
    mismatch_severity: result.mismatch_severity,
    mismatch_count: result.mismatch_reasons?.length || 0,
    mismatch_reasons: result.mismatch_reasons || [],
    action: result.action,
    type: result.type || 'INCREMENTAL'
  };
}

module.exports = {
  reconcileIncremental,
  reconcilePeriodic,
  createReconciliationEvidence
};
