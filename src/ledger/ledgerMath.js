/**
 * ledgerMath.js - Module 9 Ledger PnL Math Utilities
 * 
 * Based on PDF Module 9 (pages 2358-2425)
 * References: Polymarket Trading Bot.pdf - Module 9 PnL Ledger
 * 
 * @module ledger/math
 */

// ============================================
// PnL CALCULATION FUNCTIONS (PDF Section 9.4)
// ============================================

/**
 * Calculate realized PnL for a sell fill (PDF Section 9.4.1)
 * 
 * Realized PnL occurs when you sell shares.
 * For each sell fill:
 * - Determine which buy lots are being closed (FIFO by default)
 * - proceeds_usdc = sell_price * sell_shares - sell_fee_usdc
 * - cost_usdc = lot_avg_cost * sell_shares (includes buy fees and slippage)
 * - realized_pnl = proceeds_usdc - cost_usdc
 * 
 * @param {Object} sellFill - The sell fill object
 * @param {Array} buyLots - Array of buy lots to match against (FIFO)
 * @returns {Object} Realized PnL result
 */
function calculateRealizedPnL(sellFill, buyLots) {
  if (sellFill.side !== 'SELL') {
    throw new Error('calculateRealizedPnL only works for SELL fills');
  }

  let sharesToMatch = sellFill.shares;
  let totalCostUsdc = 0;
  let matchedLots = [];
  let remainingBuyLots = [...buyLots];

  // FIFO matching
  for (let i = 0; i < remainingBuyLots.length && sharesToMatch > 0; i++) {
    const lot = remainingBuyLots[i];
    const sharesFromLot = Math.min(lot.shares_remaining, sharesToMatch);
    
    if (sharesFromLot > 0) {
      const costFromLot = (lot.cost_basis_usdc_total / lot.shares_remaining) * sharesFromLot;
      totalCostUsdc += costFromLot;
      
      matchedLots.push({
        lot_id: lot.lot_id,
        shares_matched: sharesFromLot,
        cost_matched_usdc: costFromLot,
        avg_cost: lot.avg_cost
      });

      // Update lot
      lot.shares_remaining -= sharesFromLot;
      lot.cost_basis_usdc_total -= costFromLot;
      
      sharesToMatch -= sharesFromLot;
    }
  }

  // Calculate proceeds (PDF: proceeds_usdc = sell_price * sell_shares - sell_fee_usdc)
  const proceedsUsdc = (sellFill.price * sellFill.shares) - (sellFill.fee_usdc || 0);
  const realizedPnl = proceedsUsdc - totalCostUsdc;

  return {
    realized_pnl_usdc: realizedPnl,
    proceeds_usdc: proceedsUsdc,
    cost_usdc: totalCostUsdc,
    shares_matched: sellFill.shares - sharesToMatch,
    matched_lots: matchedLots,
    remaining_shares_to_match: sharesToMatch
  };
}

/**
 * Calculate unrealized PnL for a position (PDF Section 9.4.2)
 * 
 * Unrealized PnL is what you'd make/lose if you sold right now.
 * For each position:
 * - mark_price = best_bid (conservative: what you can actually sell for now)
 * - mark_value = mark_price * shares_total
 * - unrealized_pnl = mark_value - cost_basis_total_usdc
 * 
 * @param {Object} position - Position object
 * @param {number} markPrice - Current market price (bid for conservative marking)
 * @returns {Object} Unrealized PnL result
 */
function calculateUnrealizedPnL(position, markPrice) {
  const markValue = markPrice * position.shares_total;
  const unrealizedPnl = markValue - position.cost_basis_total_usdc;

  return {
    unrealized_pnl_usdc: unrealizedPnl,
    mark_price: markPrice,
    mark_value: markValue,
    cost_basis_total_usdc: position.cost_basis_total_usdc,
    shares_total: position.shares_total
  };
}

/**
 * Calculate average cost for a position (weighted average from lots)
 * 
 * @param {Array} lots - Array of position lots
 * @returns {number} Weighted average cost
 */
function calculateWeightedAverageCost(lots) {
  if (lots.length === 0) return 0;

  let totalShares = 0;
  let totalCost = 0;

  for (const lot of lots) {
    totalShares += lot.shares_remaining;
    totalCost += lot.cost_basis_usdc_total;
  }

  return totalShares > 0 ? totalCost / totalShares : 0;
}

/**
 * Calculate gross exposure (total value of all positions)
 * 
 * @param {Array} positions - Array of positions
 * @param {Object} markPrices - Map of token_id to mark price
 * @returns {number} Gross exposure in USDC
 */
function calculateGrossExposure(positions, markPrices) {
  let grossExposure = 0;

  for (const position of positions) {
    const markPrice = markPrices[position.token_id] || position.mark_price || 0;
    const shares = position.shares_total || position.qty || 0;
    grossExposure += markPrice * shares;
  }

  return grossExposure;
}

/**
 * Calculate net PnL (realized + unrealized)
 * 
 * @param {Array} positions - Array of positions
 * @returns {number} Net PnL in USDC
 */
function calculateNetPnL(positions) {
  let netPnl = 0;

  for (const position of positions) {
    netPnl += (position.realized_pnl_usdc || 0) + (position.unrealized_pnl_usdc || 0);
  }

  return netPnl;
}

/**
 * Calculate fill notional (price * shares)
 * 
 * @param {number} price - Price per share
 * @param {number} shares - Number of shares
 * @returns {number} Notional value in USDC
 */
function calculateNotional(price, shares) {
  return price * shares;
}

/**
 * Calculate effective price after fees
 * 
 * @param {number} price - Base price
 * @param {number} feeRateBps - Fee rate in basis points
 * @param {'BUY'|'SELL'} side - Trade side
 * @returns {number} Effective price after fees
 */
function calculateEffectivePrice(price, feeRateBps, side) {
  const feeMultiplier = feeRateBps / 10000;
  
  if (side === 'BUY') {
    // For buys: effective price = price * (1 + feeRate)
    return price * (1 + feeMultiplier);
  } else {
    // For sells: effective price = price * (1 - feeRate)
    return price * (1 - feeMultiplier);
  }
}

module.exports = {
  calculateRealizedPnL,
  calculateUnrealizedPnL,
  calculateWeightedAverageCost,
  calculateGrossExposure,
  calculateNetPnL,
  calculateNotional,
  calculateEffectivePrice
};
