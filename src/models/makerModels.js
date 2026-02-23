/**
 * Maker Lane - Data Models
 * Phase 3.1
 */

class QuoteIntent {
  constructor({ tokenId, side, price, size, ttlMs = 5000, quoteStyle = 'MID_TOUCH', tickUsed = 0.001 }) {
    this.quote_id = `q_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
    this.token_id = tokenId;
    this.side = side; // 'BUY' or 'SELL'
    this.price = parseFloat(price);
    this.size = parseFloat(size);
    this.postOnly = true;
    this.tif = 'GTC';
    this.ttl_ms = ttlMs;
    this.dontCross = true;
    this.quote_style = quoteStyle;
    this.tick_used = tickUsed;
    this.created_at = new Date().toISOString();
  }
}

class LiveOrder {
  constructor({ orderId, quoteId, tokenId, side, price, size }) {
    this.order_id = orderId;
    this.quote_id = quoteId;
    this.token_id = tokenId;
    this.side = side;
    this.price = parseFloat(price);
    this.size = parseFloat(size);
    this.status = 'pending'; // pending, open, filled, cancelled
    this.created_at = new Date().toISOString();
    this.last_update_at = new Date().toISOString();
  }
  
  updateStatus(status) {
    this.status = status;
    this.last_update_at = new Date().toISOString();
  }
}

class MakerInventory {
  constructor() {
    this.perTokenNet = {}; // tokenId -> { YES: 0, NO: 0 }
    this.perMarketNet = {}; // conditionId -> net exposure
    this.globalNet = 0;
    this.reservedCapital = 0;
  }
  
  addPosition(tokenId, side, size, price) {
    if (!this.perTokenNet[tokenId]) {
      this.perTokenNet[tokenId] = { YES: 0, NO: 0 };
    }
    
    const sign = side === 'BUY' ? 1 : -1;
    this.perTokenNet[tokenId][side === 'BUY' ? 'YES' : 'NO'] += sign * size;
    this.globalNet += sign * size * price;
    this.reservedCapital += size * price;
  }
  
  removePosition(tokenId, side, size, price) {
    if (!this.perTokenNet[tokenId]) return;
    
    const sign = side === 'BUY' ? -1 : 1;
    this.perTokenNet[tokenId][side === 'BUY' ? 'YES' : 'NO'] += sign * size;
    this.globalNet -= sign * size * price;
    this.reservedCapital -= size * price;
  }
  
  getExposure(tokenId) {
    return this.perTokenNet[tokenId] || { YES: 0, NO: 0 };
  }
  
  getTotalReserved() {
    return this.reservedCapital;
  }
}

class MakerMetrics {
  constructor() {
    this.quoteAgeMs = [];
    this.cancelLatencyMs = [];
    this.replaceLatencyMs = [];
    this.wsToQuoteMs = [];
    this.fillSlippageBps = [];
    this.wsDisconnectCount = 0;
    this.cancelCount = 0;
    this.quoteCount = 0;
  }
  
  recordQuoteAge(ms) {
    this.quoteAgeMs.push(ms);
    this.quoteCount++;
  }
  
  recordCancelLatency(ms) {
    this.cancelLatencyMs.push(ms);
    this.cancelCount++;
  }
  
  recordReplaceLatency(ms) {
    this.replaceLatencyMs.push(ms);
  }
  
  recordWsToQuote(ms) {
    this.wsToQuoteMs.push(ms);
  }
  
  recordWsDisconnect() {
    this.wsDisconnectCount++;
  }
  
  getStats() {
    const sorted = arr => arr.sort((a, b) => a - b);
    const percentile = (arr, p) => {
      if (arr.length === 0) return 0;
      const idx = Math.floor(arr.length * p);
      return sorted(arr)[idx] || 0;
    };
    
    return {
      quoteAge: {
        p50: percentile(this.quoteAgeMs, 0.5),
        p95: percentile(this.quoteAgeMs, 0.95),
        count: this.quoteCount
      },
      cancelLatency: {
        p50: percentile(this.cancelLatencyMs, 0.5),
        p95: percentile(this.cancelLatencyMs, 0.95),
        count: this.cancelCount
      },
      replaceLatency: {
        p50: percentile(this.replaceLatencyMs, 0.5),
        p95: percentile(this.replaceLatencyMs, 0.95)
      },
      wsDisconnectCount: this.wsDisconnectCount,
      totalQuotes: this.quoteCount
    };
  }
}

module.exports = { QuoteIntent, LiveOrder, MakerInventory, MakerMetrics };
