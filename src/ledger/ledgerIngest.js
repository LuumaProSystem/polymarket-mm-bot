/**
 * ledgerIngest.js - Module 9 Fill Ingestion
 * 
 * Based on PDF Module 9 Section 9.6 (Ledger write path)
 * References: Polymarket Trading Bot.pdf - Module 9 PnL Ledger
 * 
 * @module ledger/ingest
 */

/**
 * LedgerIngest - handles fill ingestion and position updates
 */
class LedgerIngest {
  constructor(ledgerStore) {
    this.store = ledgerStore;
    this.simConfig = {
      enabled: false,
      probability: 0.5,
      minShares: 1,
      maxShares: 100,
      priceRange: { min: 0.01, max: 0.99 }
    };
  }

  configureSimFills(config) {
    this.simConfig = { ...this.simConfig, ...config };
  }

  /**
   * Validate fill structure
   */
  validateFill(fill) {
    const errors = [];
    if (!fill.fill_id) errors.push('Missing fill_id');
    if (!fill.token_id) errors.push('Missing token_id');
    if (!fill.side || !['BUY', 'SELL'].includes(fill.side)) errors.push('Invalid side');
    if (!fill.price || fill.price <= 0) errors.push('Invalid price');
    if (!fill.shares || fill.shares <= 0) errors.push('Invalid shares');
    
    return { valid: errors.length === 0, errors };
  }

  /**
   * Ingest a single fill
   */
  ingestFill(fill) {
    const validation = this.validateFill(fill);
    if (!validation.valid) {
      return { success: false, errors: validation.errors };
    }

    // Add event to store
    this.store.addEvent(fill);

    // Get current position and update it
    const currentPosition = this.store.getPosition(fill.token_id) || {
      token_id: fill.token_id,
      market_id: fill.market_id,
      shares_total: 0,
      avg_cost: 0,
      cost_basis_total_usdc: 0,
      realized_pnl_usdc: 0,
      unrealized_pnl_usdc: 0,
      last_mark_price: 0,
      last_updated_ts: Date.now()
    };

    // Update position based on fill
    const updatedPosition = this.updatePositionFromFill(currentPosition, fill);
    this.store.setPosition(fill.token_id, updatedPosition);

    return { success: true, errors: [] };
  }

  /**
   * Update position from fill
   */
  updatePositionFromFill(position, fill) {
    const newPosition = { ...position };
    
    if (fill.side === 'BUY') {
      // Add to position
      const costBasis = (fill.price * fill.shares) + (fill.fee_usdc || 0);
      newPosition.shares_total = (position.shares_total || 0) + fill.shares;
      newPosition.cost_basis_total_usdc = (position.cost_basis_total_usdc || 0) + costBasis;
      newPosition.avg_cost = newPosition.cost_basis_total_usdc / newPosition.shares_total;
    } else if (fill.side === 'SELL') {
      // Reduce position
      const sharesSold = Math.min(position.shares_total || 0, fill.shares);
      const proceeds = (fill.price * sharesSold) - (fill.fee_usdc || 0);
      const costBasis = (position.avg_cost || 0) * sharesSold;
      const realizedPnl = proceeds - costBasis;
      
      newPosition.shares_total = Math.max(0, (position.shares_total || 0) - fill.shares);
      newPosition.cost_basis_total_usdc = position.avg_cost * newPosition.shares_total;
      newPosition.realized_pnl_usdc = (position.realized_pnl_usdc || 0) + realizedPnl;
    }
    
    newPosition.last_updated_ts = Date.now();
    return newPosition;
  }

  /**
   * Ingest multiple fills
   */
  ingestBatch(fills) {
    const errors = [];
    let count = 0;

    for (const fill of fills) {
      const result = this.ingestFill(fill);
      if (result.success) {
        count++;
      } else {
        errors.push(...result.errors);
      }
    }

    return { success: errors.length === 0, count, errors };
  }

  /**
   * Process a cycle - generate SIM fills if enabled
   * @param {string} cycleId - Current cycle ID
   * @returns {Object} Results with sim_fills_generated count
   */
  processCycle(cycleId) {
    // SIM fills are generated elsewhere in the cycle
    // This is a placeholder for cycle-level processing
    return { sim_fills_generated: 0 };
  }
}

// Singleton instance
const ledgerIngest = new LedgerIngest(null);
module.exports = ledgerIngest;
module.exports.LedgerIngest = LedgerIngest;
