/**
 * Book State Manager
 * 
 * Maintains current state of orderbooks with:
 * - Best bid/ask
 * - Depth snapshot
 * - Timestamp tracking
 * - Tick size changes
 * 
 * Used by maker lane for quote decisions.
 */

class BookState {
  constructor() {
    this.markets = new Map(); // conditionId -> MarketState
  }

  /**
   * Update market from L2 data
   * @param {string} conditionId - Market condition ID
   * @param {Object} bookData - Orderbook data from WS
   */
  update(conditionId, bookData) {
    let market = this.markets.get(conditionId);
    
    if (!market) {
      market = {
        conditionId,
        bids: [],
        asks: [],
        bestBid: null,
        bestAsk: null,
        spread: null,
        mid: null,
        depth: { bids: 0, asks: 0, total: 0 },
        tickSize: 0.01,
        lastUpdate: null,
        history: []
      };
      this.markets.set(conditionId, market);
    }
    
    // Update bids
    if (bookData.bids) {
      market.bids = bookData.bids.map(b => ({
        price: parseFloat(b.price),
        size: parseFloat(b.size)
      }));
    }
    
    // Update asks
    if (bookData.asks) {
      market.asks = bookData.asks.map(a => ({
        price: parseFloat(a.price),
        size: parseFloat(a.size)
      }));
    }
    
    // Calculate best bid/ask
    // Bids are sorted ascending, so best bid is last
    market.bestBid = market.bids.length > 0 ? 
      market.bids[market.bids.length - 1].price : null;
    
    // Asks are sorted descending, so best ask is last  
    market.bestAsk = market.asks.length > 0 ? 
      market.asks[market.asks.length - 1].price : null;
    
    // Calculate spread
    if (market.bestBid && market.bestAsk) {
      market.spread = market.bestAsk - market.bestBid;
      market.mid = (market.bestBid + market.bestAsk) / 2;
    }
    
    // Calculate depth
    market.depth.bids = market.bids.reduce((sum, b) => sum + b.size, 0);
    market.depth.asks = market.asks.reduce((sum, a) => sum + a.size, 0);
    market.depth.total = market.depth.bids + market.depth.asks;
    
    // Update tick size
    if (bookData.tickSize) {
      market.tickSize = parseFloat(bookData.tickSize);
    }
    
    // Update timestamp
    market.lastUpdate = bookData.timestamp || Date.now();
    
    // Add to history (last 10)
    market.history.push({
      bestBid: market.bestBid,
      bestAsk: market.bestAsk,
      spread: market.spread,
      timestamp: market.lastUpdate
    });
    
    if (market.history.length > 10) {
      market.history.shift();
    }
  }

  /**
   * Get market state
   * @param {string} conditionId - Market condition ID
   * @returns {Object|null} Market state
   */
  getMarket(conditionId) {
    return this.markets.get(conditionId) || null;
  }

  /**
   * Get all markets
   */
  getAllMarkets() {
    return Array.from(this.markets.keys());
  }

  /**
   * Get best bid/ask for a market
   * @param {string} conditionId - Market condition ID
   * @returns {Object|null} { bestBid, bestAsk, spread, mid }
   */
  getBBA(conditionId) {
    const market = this.markets.get(conditionId);
    if (!market) return null;
    
    return {
      bestBid: market.bestBid,
      bestAsk: market.bestAsk,
      spread: market.spread,
      mid: market.mid,
      timestamp: market.lastUpdate
    };
  }

  /**
   * Calculate fillable edge with fees
   * @param {string} conditionId - Market condition ID
   * @param {Object} feeModel - FeeModel instance
   * @param {Object} config - Trading config
   * @returns {Object|null} Edge calculation
   */
  calculateEdge(conditionId, feeModel, config = {}) {
    const market = this.markets.get(conditionId);
    if (!market || !market.bestBid || !market.bestAsk) {
      return null;
    }
    
    const { bestBid, bestAsk, spread, mid, depth } = market;
    const size = config.size || 100;
    const slippagePct = config.slippagePct || 0.001;
    const uncertaintyPenalty = config.uncertaintyPenalty || 0.002;
    const minEdgeThreshold = config.minEdgeThreshold || 0.005;
    
    // Raw spread in dollars
    const rawSpread = spread * size;
    
    // Get fee rate (sync or async - handle both)
    let feeRateBps = 0;
    let feeUnknown = false;
    
    if (feeModel) {
      const feeData = feeModel.getCacheStatus?.()[conditionId];
      if (feeData) {
        feeRateBps = feeData.feeRateBps || 0;
      } else {
        feeUnknown = true;
      }
    }
    
    // Calculate fee drag
    const yesFeeDrag = (bestBid * size / 2) * (feeRateBps / 10000);
    const noFeeDrag = (bestAsk * size / 2) * (feeRateBps / 10000);
    const totalFeeDrag = yesFeeDrag + noFeeDrag;
    
    // Slippage estimate
    const depthFactor = Math.max(0, 1 - (size / (depth.total || 1)));
    const slippageEstimate = slippagePct * (1 - depthFactor) * size;
    
    // Uncertainty penalty
    const uncertainty = feeUnknown ? uncertaintyPenalty : 0;
    
    // Net edge
    const edgeNet = rawSpread - totalFeeDrag - slippageEstimate - (uncertainty * size);
    const edgeNetPct = edgeNet / size;
    
    return {
      conditionId,
      bestBid,
      bestAsk,
      rawSpread,
      feeRateBps,
      totalFeeDrag,
      slippageEstimate,
      uncertaintyPenalty: uncertainty * size,
      edgeNet,
      edgeNetPct,
      isProfitable: edgeNetPct > minEdgeThreshold,
      feeUnknown,
      depth,
      tickSize: market.tickSize,
      timestamp: market.lastUpdate
    };
  }

  /**
   * Check if market is stale
   * @param {string} conditionId - Market condition ID
   * @param {number} maxAgeMs - Max age in ms (default 30s)
   * @returns {boolean} True if stale
   */
  isStale(conditionId, maxAgeMs = 30000) {
    const market = this.markets.get(conditionId);
    if (!market || !market.lastUpdate) return true;
    
    return (Date.now() - market.lastUpdate) > maxAgeMs;
  }

  /**
   * Remove market
   * @param {string} conditionId - Market condition ID
   */
  removeMarket(conditionId) {
    this.markets.delete(conditionId);
  }

  /**
   * Clear all markets
   */
  clear() {
    this.markets.clear();
  }

  /**
   * Get state snapshot
   */
  snapshot() {
    const snapshot = {};
    for (const [conditionId, market] of this.markets) {
      snapshot[conditionId] = {
        bestBid: market.bestBid,
        bestAsk: market.bestAsk,
        spread: market.spread,
        mid: market.mid,
        depth: market.depth,
        tickSize: market.tickSize,
        lastUpdate: market.lastUpdate
      };
    }
    return snapshot;
  }
}

module.exports = BookState;
