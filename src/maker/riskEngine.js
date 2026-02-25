/**
 * Risk Engine - Phase 3.1
 * Gear-0 risk gates for $100 bankroll with decision reasons
 */

const fs = require('fs');
const path = require('path');

class RiskEngine {
  constructor(config = {}) {
    // Gear-0 limits ($100 bankroll)
    this.maxOpenOrdersTotal = config.maxOpenOrdersTotal || 10;
    this.maxOpenOrdersPerToken = config.maxOpenOrdersPerToken || 2;
    this.maxExposurePerToken = config.maxExposurePerToken || 20; // $20
    this.maxExposurePerMarket = config.maxExposurePerMarket || 30; // $30
    this.globalMaxReserved = config.globalMaxReserved || 60; // $60
    this.maxCancelRate = config.maxCancelRate || 10; // 10/min
    this.maxWsDisconnects = config.maxWsDisconnects || 3;
    
    // Edge thresholds
    this.minEdgeBps = config.minEdgeBps || 5; // 0.5% minimum edge
    this.feeBps = config.feeBps || 0; // Fee in bps (0 for now, fetched dynamically)
    this.slippageBps = config.slippageBps || 8; // Estimated slippage
    this.uncertaintyBps = config.uncertaintyBps || 10; // Uncertainty buffer
    
    // USD-based sizing (Phase 3.2)
    this.quoteUsd = config.quoteUsd || 5; // $5 per quote
    
    // SIM calibration override
    this.simAllowAll = process.env.SIM_ALLOW_ALL === 'true';
    this.armed = process.env.MAKER_ARMED === 'true';
    
    this.openOrders = [];
    this.cancelHistory = []; // timestamps
    this.wsDisconnectHistory = [];
    this.paused = false;
    this.pauseReason = null;
    
    // Decision reason codes
    this.REASON_CODES = {
      PAUSED: 'PAUSED',
      MAX_ORDERS_TOTAL: 'MAX_ORDERS_TOTAL',
      MAX_ORDERS_TOKEN: 'MAX_ORDERS_TOKEN',
      MAX_EXPOSURE_TOKEN: 'MAX_EXPOSURE_TOKEN',
      MAX_EXPOSURE_GLOBAL: 'MAX_EXPOSURE_GLOBAL',
      HIGH_CANCEL_RATE: 'HIGH_CANCEL_RATE',
      WS_DEGRADED: 'WS_DEGRADED',
      EDGE_NET_BELOW_MIN: 'EDGE_NET_BELOW_MIN',
      DONT_CROSS_RISK: 'DONT_CROSS_RISK',
      INVENTORY_CAP: 'INVENTORY_CAP',
      NO_FEED: 'NO_FEED',
      L2_SANITY_FAIL: 'L2_SANITY_FAIL',
      SPREAD_TOO_WIDE: 'SPREAD_TOO_WIDE',
      ALLOWED: 'ALLOWED'
    };
    
    // L2 Sanity thresholds
    this.minBidPrice = parseFloat(process.env.MIN_BID_PRICE) || 0.01; // Allow low-priced markets
    this.maxAskPrice = 0.95;
    this.maxSpread = 0.05;
  }
  
  /**
   * Calculate edge breakdown for a quote
   * Canonical definitions:
   * - edge_usd = spread * shares (expected $ capture)
   * - edge_bps_notional = edge_usd / (shares * mid) * 10000 (% of notional at mid)
   * - gross_bps = (spread / mid) * 10000 (legacy, same as edge_bps_notional)
   */
  calculateEdge(intent, bookState) {
    const tokenBook = bookState[intent.token_id];
    if (!tokenBook || !tokenBook.bestBid || !tokenBook.bestAsk) {
      return null; // No feed
    }
    
    const shares = intent.size || 0;
    const mid = (tokenBook.bestBid + tokenBook.bestAsk) / 2;
    const spread = tokenBook.bestAsk - tokenBook.bestBid;
    
    // Edge in USD: spread * shares (if you capture full spread)
    const edgeUsd = spread * shares;
    
    // Edge in bps of notional (notional = shares * mid)
    const notional = shares * mid;
    const edgeBpsNotional = notional > 0 ? (edgeUsd / notional) * 10000 : 0;
    
    // Legacy gross_bps (same formula as edge_bps_notional)
    const grossBps = (spread / mid) * 10000;
    
    // Net edge: gross - fees - slippage - uncertainty
    const netBps = grossBps - this.feeBps - this.slippageBps - this.uncertaintyBps;
    
    // Net edge in USD
    const netEdgeUsd = notional * (netBps / 10000);
    
    return {
      // Legacy fields (kept for compatibility)
      gross_bps: Math.round(grossBps * 100) / 100,
      fee_bps: this.feeBps,
      slippage_bps: this.slippageBps,
      uncertainty_bps: this.uncertaintyBps,
      net_bps: Math.round(netBps * 100) / 100,
      // New canonical fields
      spread_abs: Math.round(spread * 10000) / 10000, // Actual spread in cents
      edge_usd: Math.round(edgeUsd * 100) / 100, // Expected $ capture
      edge_bps_notional: Math.round(edgeBpsNotional * 100) / 100, // % of notional at mid
      net_edge_usd: Math.round(netEdgeUsd * 100) / 100, // Net $ after fees/slippage
      // Book state refs
      spread: spread,
      mid: mid,
      best_bid: tokenBook.bestBid,
      best_ask: tokenBook.bestAsk
    };
  }
  
  /**
   * Check if quote intent passes risk gates
   */
  checkQuoteIntent(intent, inventory, bookState) {
    const reasons = [];
    let allowed = true;
    let edgeBreakdown = null;
    
    // Calculate edge first
    edgeBreakdown = this.calculateEdge(intent, bookState);
    
    // SIM_ARBITRATION_OVERRIDE: bypass edge check in SIM mode when enabled
    if (this.simAllowAll && !this.armed) {
      // Skip edge check, but still do risk gates
    } else {
      // Gate 0a: L2 Sanity Check
      if (!edgeBreakdown) {
        reasons.push(this.REASON_CODES.NO_FEED);
        allowed = false;
      } else {
        // Check: best_bid >= minBidPrice
        if (edgeBreakdown.best_bid < this.minBidPrice) {
          reasons.push(`${this.REASON_CODES.L2_SANITY_FAIL}: bid_too_low`);
          allowed = false;
        }
        // Check: best_ask <= maxAskPrice
        if (edgeBreakdown.best_ask > this.maxAskPrice) {
          reasons.push(`${this.REASON_CODES.L2_SANITY_FAIL}: ask_too_high`);
          allowed = false;
        }
        // Check: spread <= maxSpread
        if (edgeBreakdown.spread > this.maxSpread) {
          reasons.push(`${this.REASON_CODES.SPREAD_TOO_WIDE}: ${edgeBreakdown.spread.toFixed(3)}`);
          allowed = false;
        }
      }
      
      // Gate 0b: Edge check
      if (edgeBreakdown && edgeBreakdown.net_bps < this.minEdgeBps) {
        reasons.push(this.REASON_CODES.EDGE_NET_BELOW_MIN);
        allowed = false;
      }
    }
    
    if (this.paused) {
      reasons.push(`${this.REASON_CODES.PAUSED}: ${this.pauseReason}`);
      allowed = false;
    }
    
    // Gate 1: Total open orders
    if (this.openOrders.length >= this.maxOpenOrdersTotal) {
      reasons.push(this.REASON_CODES.MAX_ORDERS_TOTAL);
      allowed = false;
    }
    
    // Gate 2: Per-token open orders
    const tokenOrders = this.openOrders.filter(o => o.token_id === intent.token_id);
    if (tokenOrders.length >= this.maxOpenOrdersPerToken) {
      reasons.push(this.REASON_CODES.MAX_ORDERS_TOKEN);
      allowed = false;
    }
    
    // Gate 3: Per-token exposure
    const tokenExposure = inventory.getExposure(intent.token_id);
    const netExposure = Math.abs(tokenExposure.YES - tokenExposure.NO);
    const potentialExposure = netExposure + intent.size * intent.price;
    
    if (potentialExposure > this.maxExposurePerToken) {
      reasons.push(this.REASON_CODES.MAX_EXPOSURE_TOKEN);
      allowed = false;
    }
    
    // Gate 4: Global reserved capital
    const totalReserved = inventory.getTotalReserved();
    if (totalReserved + intent.size * intent.price > this.globalMaxReserved) {
      reasons.push(this.REASON_CODES.MAX_EXPOSURE_GLOBAL);
      allowed = false;
    }
    
    // Gate 5: Cancel rate
    const now = Date.now();
    this.cancelHistory = this.cancelHistory.filter(t => now - t < 60000);
    if (this.cancelHistory.length >= this.maxCancelRate) {
      reasons.push(this.REASON_CODES.HIGH_CANCEL_RATE);
      allowed = false;
    }
    
    // Gate 6: WS health
    const recentDisconnects = this.wsDisconnectHistory.filter(t => now - t < 300000);
    if (recentDisconnects.length >= this.maxWsDisconnects) {
      reasons.push(this.REASON_CODES.WS_DEGRADED);
      allowed = false;
    }
    
    // Calculate USD exposure
    const usdExposure = (intent.size || 0) * (intent.price || 0);
    
    return {
      allowed,
      reasons,
      edge: edgeBreakdown,
      quote_id: intent.quote_id || `q_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`,
      token_id: intent.token_id,
      side: intent.side,
      price: intent.price,
      size: intent.size,
      usd_exposure: Math.round(usdExposure * 100) / 100,
      quote_usd_config: this.quoteUsd || 5
    };
  }
  
  /**
   * Check multiple quotes and return decisions
   */
  checkQuotes(intents, inventory, bookState) {
    return intents.map(intent => this.checkQuoteIntent(intent, inventory, bookState));
  }
  
  /**
   * Record order submission
   */
  recordOrderSubmitted(order) {
    this.openOrders.push(order);
  }
  
  /**
   * Record order cancellation
   */
  recordOrderCancelled(orderId) {
    const idx = this.openOrders.findIndex(o => o.order_id === orderId);
    if (idx >= 0) {
      this.openOrders.splice(idx, 1);
      this.cancelHistory.push(Date.now());
    }
  }
  
  /**
   * Record order fill
   */
  recordOrderFilled(orderId) {
    const idx = this.openOrders.findIndex(o => o.order_id === orderId);
    if (idx >= 0) {
      this.openOrders.splice(idx, 1);
    }
  }
  
  /**
   * Record WS disconnect
   */
  recordWsDisconnect() {
    this.wsDisconnectHistory.push(Date.now());
    
    // Check if should pause
    const now = Date.now();
    const recent = this.wsDisconnectHistory.filter(t => now - t < 300000);
    if (recent.length >= this.maxWsDisconnects) {
      this.pause('WS disconnected too many times');
    }
  }
  
  /**
   * Pause maker lane
   */
  pause(reason) {
    this.paused = true;
    this.pauseReason = reason;
    console.log(`⚠️ Risk Engine PAUSED: ${reason}`);
  }
  
  /**
   * Resume maker lane
   */
  resume() {
    this.paused = false;
    this.pauseReason = null;
    console.log(`✅ Risk Engine RESUMED`);
  }
  
  /**
   * Force pause for reconciliation mismatch
   */
  pauseForRecon() {
    this.pause('Reconciliation mismatch');
  }
  
  /**
   * Get current state
   */
  getState() {
    return {
      paused: this.paused,
      pauseReason: this.pauseReason,
      openOrdersCount: this.openOrders.length,
      recentCancels: this.cancelHistory.length,
      recentDisconnects: this.wsDisconnectHistory.filter(t => Date.now() - t < 300000).length,
      simAllowAll: this.simAllowAll,
      armed: this.armed
    };
  }
  
  /**
   * Write risk decision to file
   */
  writeRiskDecision(cyclePath, decisions) {
    const riskDecision = {
      timestamp: new Date().toISOString(),
      cycleId: cyclePath.split('/').pop(),
      decisions,
      summary: {
        total: decisions.length,
        allowed: decisions.filter(d => d.allowed).length,
        denied: decisions.filter(d => !d.allowed).length,
        reasons: decisions.reduce((acc, d) => {
          d.reasons.forEach(r => {
            acc[r] = (acc[r] || 0) + 1;
          });
          return acc;
        }, {})
      },
      config: {
        minEdgeBps: this.minEdgeBps,
        feeBps: this.feeBps,
        slippageBps: this.slippageBps,
        uncertaintyBps: this.uncertaintyBps,
        simAllowAll: this.simAllowAll,
        armed: this.armed
      }
    };
    
    fs.writeFileSync(
      path.join(cyclePath, 'risk_decision.json'),
      JSON.stringify(riskDecision, null, 2)
    );
    
    return riskDecision;
  }
}

module.exports = { RiskEngine };
