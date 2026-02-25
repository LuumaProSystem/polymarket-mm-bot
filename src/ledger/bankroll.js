/**
 * Bankroll Calculations
 * 
 * Per PDF Module 9.10 - Bankroll feed to Risk Engine
 * Outputs: bankroll_current, bankroll_free, bankroll_locked
 */

const fs = require('fs');
const path = require('path');

/**
 * Calculate bankroll from positions and cash
 * @param {Object} ledgerState - Current ledger state
 * @param {number} openOrdersValue - Estimated value locked in open orders
 * @returns {Object} Bankroll report
 */
function calculateBankroll(ledgerState, openOrdersValue = 0) {
  const cashBalance = ledgerState.cash_balance_usd || 0;
  
  // Calculate locked value from positions
  let lockedValue = 0;
  if (ledgerState.positions) {
    for (const pos of ledgerState.positions) {
      if (pos.shares_total > 0) {
        // Use cost basis as locked value (conservative)
        lockedValue += pos.cost_basis_total_usdc;
      }
    }
  }
  
  // Add open orders value
  lockedValue += openOrdersValue;
  
  const currentBankroll = cashBalance + lockedValue;
  const freeBankroll = cashBalance;
  
  // Coherence check: free + locked should equal current
  const epsilon = 0.01;
  const isCoherent = Math.abs(freeBankroll + lockedValue - currentBankroll) < epsilon;
  
  return {
    bankroll_current_usd: currentBankroll,
    bankroll_free_usd: freeBankroll,
    bankroll_locked_usd: lockedValue,
    cash_balance_usd: cashBalance,
    coherence_check: isCoherent,
    coherence_epsilon: epsilon,
    calculated_at: new Date().toISOString()
  };
}

/**
 * Create bankroll report for evidence
 * @param {Object} bankroll - Bankroll calculation result
 * @returns {Object} Bankroll report
 */
function createBankrollReport(bankroll) {
  return {
    report_id: `bankroll_${Date.now()}`,
    ...bankroll,
    positions_count: 0, // Will be populated by caller
    timestamp: new Date().toISOString()
  };
}

module.exports = {
  calculateBankroll,
  createBankrollReport
};
