/**
 * FIFO Lot Engine
 * 
 * Per PDF Module 9.3.2 - Position lot (for FIFO realized PnL)
 * Handles deterministic lot updates with FIFO matching on sells
 * 
 * Lot schema:
 * - lot_id: unique identifier
 * - market_id: the market
 * - token_id: the outcome token (YES/NO)
 * - shares_remaining: shares still held
 * - cost_basis_usdc_total: total USDC paid (includes fees)
 * - avg_cost: cost_basis / shares_original
 * - opened_ts: timestamp when lot was opened
 * - source: parity-set, rollback, manual
 */

// Simple ID generator (no uuid dependency)
function generateId(prefix) {
  return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
}

/**
 * Create a new buy lot from a fill
 * @param {Object} fill - The fill object
 * @returns {Object} New lot
 */
function createLot(fill) {
  const sharesAfterFees = fill.side === 'BUY' 
    ? fill.shares - (fill.fee_shares || 0) 
    : fill.shares;
  
  return {
    lot_id: generateId('lot'),
    market_id: fill.market_id,
    token_id: fill.token_id,
    shares_remaining: sharesAfterFees,
    shares_original: sharesAfterFees,
    cost_basis_usdc_total: fill.notional_usdc,
    avg_cost: fill.notional_usdc / sharesAfterFees,
    opened_ts: fill.ts,
    source: fill.source || 'parity-set'
  };
}

/**
 * Match sells against buy lots using FIFO
 * @param {Array} buyLots - Array of buy lots (sorted by opened_ts)
 * @param {Object} sellFill - The sell fill to match
 * @returns {Object} Match result with realized PnL
 */
function matchFIFO(buyLots, sellFill) {
  let sharesToSell = sellFill.shares;
  let totalCostBasis = 0;
  let matchedLots = [];
  
  // Sort by opened_ts for FIFO (oldest first)
  const sortedLots = [...buyLots].sort((a, b) => a.opened_ts - b.opened_ts);
  
  for (const lot of sortedLots) {
    if (sharesToSell <= 0) break;
    if (lot.shares_remaining <= 0) continue;
    
    const sharesFromThisLot = Math.min(lot.shares_remaining, sharesToSell);
    const costBasisForShares = lot.avg_cost * sharesFromThisLot;
    
    totalCostBasis += costBasisForShares;
    sharesToSell -= sharesFromThisLot;
    
    matchedLots.push({
      lot_id: lot.lot_id,
      shares_matched: sharesFromThisLot,
      cost_basis: costBasisForShares
    });
  }
  
  if (sharesToSell > 0) {
    // Warning: not enough buy lots to cover sell
    return {
      success: false,
      error: 'Insufficient buy lots to cover sell',
      sharesUnmatched: sharesToSell
    };
  }
  
  // Calculate realized PnL
  // proceeds = sell_price * shares - sell_fee
  const proceeds = (sellFill.price * sellFill.shares) - (sellFill.fee_usdc || 0);
  const realizedPnL = proceeds - totalCostBasis;
  
  return {
    success: true,
    realizedPnL,
    matchedLots,
    totalSharesMatched: sellFill.shares - sharesToSell
  };
}

/**
 * Update lots after a sell match
 * @param {Array} lots - Array of lots to update
 * @param {Array} matchedLots - The matched lots from FIFO matching
 * @returns {Array} Updated lots
 */
function updateLotsAfterSell(lots, matchedLots) {
  const lotMap = new Map(lots.map(l => [l.lot_id, l]));
  
  for (const matched of matchedLots) {
    const lot = lotMap.get(matched.lot_id);
    if (lot) {
      lot.shares_remaining -= matched.shares_matched;
      // Recalculate avg_cost if partially used
      if (lot.shares_remaining > 0 && matched.shares_matched < lot.shares_original) {
        lot.cost_basis_usdc_total = lot.avg_cost * lot.shares_remaining;
      }
    }
  }
  
  // Filter out empty lots
  return Array.from(lotMap.values()).filter(l => l.shares_remaining > 0.0001);
}

/**
 * Calculate unrealized PnL for a position
 * @param {Object} position - The position object
 * @param {number} markPrice - Current market price (bid for conservative)
 * @returns {number} Unrealized PnL
 */
function calculateUnrealizedPnL(position, markPrice) {
  const markValue = markPrice * position.shares_total;
  return markValue - position.cost_basis_total_usdc;
}

/**
 * Aggregate lots into a position
 * @param {Array} lots - Array of lots for a (market_id, token_id)
 * @param {number} lastMarkPrice - Last known market price
 * @returns {Object} Position object
 */
function aggregateLotsToPosition(lots, lastMarkPrice = 0) {
  if (!lots || lots.length === 0) {
    return {
      market_id: null,
      token_id: null,
      shares_total: 0,
      avg_cost: 0,
      cost_basis_total_usdc: 0,
      last_mark_price: lastMarkPrice,
      unrealized_pnl_usdc: 0,
      realized_pnl_usdc: 0,
      last_updated_ts: Date.now()
    };
  }
  
  const marketId = lots[0].market_id;
  const tokenId = lots[0].token_id;
  
  let totalShares = 0;
  let totalCostBasis = 0;
  let realizedPnl = 0;
  
  for (const lot of lots) {
    totalShares += lot.shares_remaining;
    totalCostBasis += lot.cost_basis_usdc_total;
    // Realized PnL is tracked separately in position
  }
  
  const avgCost = totalShares > 0 ? totalCostBasis / totalShares : 0;
  const unrealizedPnl = totalShares > 0 
    ? (lastMarkPrice * totalShares) - totalCostBasis 
    : 0;
  
  return {
    market_id: marketId,
    token_id: tokenId,
    shares_total: totalShares,
    avg_cost: avgCost,
    cost_basis_total_usdc: totalCostBasis,
    last_mark_price: lastMarkPrice,
    unrealized_pnl_usdc: unrealizedPnl,
    realized_pnl_usdc: realizedPnl, // Updated separately when sells occur
    last_updated_ts: Date.now()
  };
}

module.exports = {
  createLot,
  matchFIFO,
  updateLotsAfterSell,
  calculateUnrealizedPnL,
  aggregateLotsToPosition
};
