/**
 * CLOB Adapter - Polymarket Official SDK Wrapper
 * 
 * Wraps @polymarket/clob-client with:
 * - Evidence bundle writes (request/response)
 * - Timing measurements
 * - Correlation IDs for tracing
 * 
 * Decision: Switch to official SDK per locked directive.
 */

const { ClobClient, OrderBuilder, signOrder } = require('@polymarket/clob-client');
const EvidenceBundle = require('../evidence/evidenceBundle');

// Configuration
const CONFIG = {
  host: 'https://clob.polymarket.com',
  timeout: 30000,
};

class ClobAdapter {
  constructor(options = {}) {
    this.host = options.host || CONFIG.host;
    this.apiKey = options.apiKey || process.env.POLYMARKET_API_KEY || '';
    this.apiSecret = options.apiSecret || process.env.POLYMARKET_API_SECRET || '';
    this.evidence = options.evidence || new EvidenceBundle('./evidence');
    
    // SIM_MODE: Never sign/broadcast when enabled
    this.simMode = options.simMode !== undefined ? options.simMode : (process.env.SIM_MODE === 'true');
    
    // Rate limiting
    this.submitHistory = []; // timestamps
    this.maxSubmitsPerMin = options.maxSubmitsPerMin || 2;
    
    // Initialize SDK client
    this.client = new ClobClient(this.host, this.apiKey);
    
    this.orderHistory = [];
    this.traceId = 0;
    
    if (this.simMode) {
      console.log('[CLOB] 🚫 SIM_MODE ENABLED - No orders will be signed or broadcast');
    }
  }

  /**
   * Generate trace ID for correlation
   */
  _generateTraceId() {
    return `trace_${Date.now()}_${++this.traceId}`;
  }

  /**
   * Create evidence folder for this operation
   */
  _createOpFolder(prefix = 'clob_op') {
    return this.evidence.createTradeFolder(prefix);
  }

  /**
   * Check rate limit before submission
   */
  _checkRateLimit() {
    const now = Date.now();
    this.submitHistory = this.submitHistory.filter(t => now - t < 60000);

    if (this.submitHistory.length >= this.maxSubmitsPerMin) {
      return {
        allowed: false,
        reason: 'rate_limit_exceeded',
        submits_last_min: this.submitHistory.length,
        max_per_min: this.maxSubmitsPerMin
      };
    }
    return { allowed: true };
  }

  /**
   * Build standardized submit result
   * @param {string} tokenId - Token ID
   * @param {boolean} attempted - Whether submission was attempted
   * @param {boolean} blocked - Whether submission was blocked
   * @param {string|null} blockedReason - Reason for blocking
   * @returns {Object} Standardized result
   */
  _buildSubmitResult(tokenId, attempted, blocked, blockedReason = null) {
    return {
      tokenId,
      attempted,
      blocked,
      blocked_reason: blockedReason
    };
  }

  /**
   * Format submit result with new schema
   * @param {Object} options
   * @returns {Object} Formatted result
   */
  _formatSubmitResult({ tokenId, attempted = false, blocked = false, blockedReason = null }) {
    return {
      tokenId,
      attempted,
      blocked,
      blocked_reason: blockedReason
    };
  }

  /**
   * Pre-submit dontCross recheck
   * Pulls latest bestBid/bestAsk from bookState and drops intents that would cross
   * @param {Object} orderIntent - Order parameters
   * @param {Object} bookState - Current orderbook state { tokenId: { bestBid, bestAsk } }
   * @returns {Object} { allowed: boolean, reason?: string, bestBid?: number, bestAsk?: number }
   */
  _preSubmitCheck(orderIntent, bookState) {
    // If no bookState provided, skip the check (backward compatibility)
    if (!bookState) {
      return { allowed: true, skipped: true, reason: 'no_book_state' };
    }

    const tokenBook = bookState[orderIntent.tokenId];
    if (!tokenBook) {
      return { allowed: false, reason: 'BOOK_STATE_MISSING', bestBid: null, bestAsk: null };
    }

    const bestBid = tokenBook.bestBid;
    const bestAsk = tokenBook.bestAsk;

    // BUY price >= bestAsk → would cross
    if (orderIntent.side === 'BUY' && bestAsk !== null && orderIntent.price >= bestAsk) {
      return { 
        allowed: false, 
        reason: 'WOULD_CROSS_AT_SUBMIT', 
        bestBid, 
        bestAsk,
        side: orderIntent.side,
        orderPrice: orderIntent.price
      };
    }

    // SELL price <= bestBid → would cross
    if (orderIntent.side === 'SELL' && bestBid !== null && orderIntent.price <= bestBid) {
      return { 
        allowed: false, 
        reason: 'WOULD_CROSS_AT_SUBMIT', 
        bestBid, 
        bestAsk,
        side: orderIntent.side,
        orderPrice: orderIntent.price
      };
    }

    return { 
      allowed: true, 
      bestBid, 
      bestAsk,
      side: orderIntent.side,
      orderPrice: orderIntent.price
    };
  }

  /**
   * Place an order via SDK
   * @param {Object} orderIntent - Order parameters
   * @param {Object} options - Optional parameters
   * @param {Object} options.bookState - Current orderbook state for pre-submit check
   * @returns {Promise<Object>} Order result
   */
  async placeOrder(orderIntent, options = {}) {
    const traceId = this._generateTraceId();
    const folder = this._createOpFolder('place_order');
    const timing = { start: Date.now(), traceId };
    
    // PRE-SUBMIT CHECK: dontCross recheck with latest book state
    const preSubmitCheck = this._preSubmitCheck(orderIntent, options.bookState);
    
    // Write pre_submit_check.json
    this.evidence.writeJson(folder, 'pre_submit_check.json', {
      traceId,
      timestamp: new Date().toISOString(),
      intent: {
        tokenId: orderIntent.tokenId,
        side: orderIntent.side,
        price: orderIntent.price,
        size: orderIntent.size
      },
      bookState: options.bookState ? {
        bestBid: preSubmitCheck.bestBid,
        bestAsk: preSubmitCheck.bestAsk
      } : null,
      outcome: preSubmitCheck.allowed ? 'accepted' : 'dropped',
      dropReason: preSubmitCheck.allowed ? undefined : preSubmitCheck.reason,
      checkDetails: preSubmitCheck
    });
    
    // Drop if would cross
    if (!preSubmitCheck.allowed) {
      console.log(`[CLOB] Pre-submit check DROPPED: ${preSubmitCheck.reason} (${orderIntent.side} @ ${orderIntent.price}, book: ${preSubmitCheck.bestBid}/${preSubmitCheck.bestAsk})`);
      // Return new schema: attempted=false, blocked=true, blocked_reason from preSubmitCheck
      return this._formatSubmitResult({
        tokenId: orderIntent?.tokenId || null,
        attempted: false,
        blocked: true,
        blockedReason: preSubmitCheck.reason
      });
    }
    
    // GUARDRAIL: Rate limit check
    const rateLimitCheck = this._checkRateLimit();
    if (!rateLimitCheck.allowed) {
      console.log(`[CLOB] Rate limit blocked: ${rateLimitCheck.reason}`);
      // Write rate limit evidence
      this.evidence.writeJson(folder, 'rate_limit.json', {
        traceId,
        blocked: true,
        reason: rateLimitCheck.reason,
        submits_last_min: rateLimitCheck.submits_last_min,
        max_per_min: rateLimitCheck.max_per_min,
        timestamp: new Date().toISOString()
      });
      // Return new schema: attempted=false, blocked=true, blocked_reason="rate_limit_exceeded"
      return this._formatSubmitResult({
        tokenId: orderIntent?.tokenId || null,
        attempted: false,
        blocked: true,
        blockedReason: 'rate_limit_exceeded'
      });
    }
    
    try {
      // Write request (redacted)
      const requestPayload = {
        traceId,
        timestamp: new Date().toISOString(),
        intent: this._redactSensitive(orderIntent),
        host: this.host,
        simMode: this.simMode
      };
      this.evidence.writeExecRequest(folder, requestPayload);
      
      timing.beforeSign = Date.now();
      
      // GUARDRAIL 1: SIM_MODE - skip order building entirely
      if (this.simMode) {
        console.log(`[CLOB] 🚫 SIM_MODE: Would submit order (no broadcast)`);
        
        // Format result using new schema: attempted=true, blocked=false, blocked_reason=null
        const simResult = this._formatSubmitResult({
          tokenId: orderIntent?.tokenId || null,
          attempted: true,
          blocked: false,
          blockedReason: null
        });
        
        // Write simulated response with just the intent (no actual order built)
        const simResultFull = {
          traceId,
          simulated: true,
          would_submit: true,
          signing_skipped_reason: 'SIM_MODE',
          timestamp: new Date().toISOString(),
          intent_preview: this._redactSensitive(orderIntent),
          rate_limit: rateLimitCheck,
          ...simResult
        };
        
        this.evidence.writeJson(folder, 'submit_intent.json', requestPayload);
        this.evidence.writeJson(folder, 'submit_result.json', simResultFull);
        this.evidence.writeTiming(folder, {
          traceId,
          phases: {
            prepMs: Date.now() - timing.start,
            signMs: 0,
            submitMs: 0,
            totalMs: Date.now() - timing.start,
            mode: 'SIMULATED'
          }
        });
        
        // Record for rate limiting
        this.submitHistory.push(Date.now());
        
        return simResultFull;
      }
      
      // Build order using SDK OrderBuilder (only in production mode)
      const orderBuilder = new OrderBuilder();
      const order = orderBuilder.buildOrder({
        ...orderIntent,
        // Add fee rate if provided
        feeRateBps: orderIntent.feeRateBps || undefined,
      });
      
      timing.afterSign = Date.now();
      
      // Sign order (if credentials provided)
      let signedOrder = order;
      if (this.apiKey && this.apiSecret) {
        signedOrder = await signOrder(order, this.apiSecret);
      }
      
      timing.beforeSubmit = Date.now();
      
      // Submit via SDK
      const result = await this.client.postOrder(signedOrder);
      
      timing.afterSubmit = Date.now();
      
      // Record for rate limiting
      this.submitHistory.push(Date.now());
      
      // Write response
      const responsePayload = {
        traceId,
        timestamp: new Date().toISOString(),
        orderId: result?.orderID || result?.order_id || null,
        status: result?.status || 'submitted',
        result: this._redactSensitive(result)
      };
      this.evidence.writeExecResponse(folder, responsePayload);
      
      // Write timing
      this.evidence.writeTiming(folder, {
        traceId,
        phases: {
          prepMs: timing.beforeSign - timing.start,
          signMs: timing.afterSign - timing.beforeSign,
          submitMs: timing.afterSubmit - timing.beforeSubmit,
          totalMs: timing.afterSubmit - timing.start
        }
      });
      
      const orderRecord = {
        traceId,
        orderIntent,
        orderId: result?.orderID || result?.order_id,
        status: 'submitted',
        timestamp: Date.now()
      };
      this.orderHistory.push(orderRecord);
      
      console.log(`[CLOB] Order placed: ${traceId} -> ${result?.orderID || result?.order_id}`);
      
      // Return new schema format for successful submissions
      return this._formatSubmitResult({
        tokenId: orderIntent?.tokenId || null,
        attempted: true,
        blocked: false,
        blockedReason: null
      });
      
    } catch (error) {
      timing.error = Date.now();
      
      // Write error
      this.evidence.writeExecResponse(folder, {
        traceId,
        error: error.message,
        stack: error.stack
      });
      
      console.error(`[CLOB] Order failed: ${traceId}`, error.message);
      throw error;
    }
  }

  /**
   * Cancel an order
   * @param {string} orderId - Order ID to cancel
   * @returns {Promise<Object>} Cancel result
   */
  async cancelOrder(orderId) {
    const traceId = this._generateTraceId();
    const folder = this._createOpFolder('cancel_order');
    const timing = { start: Date.now(), traceId };
    
    try {
      this.evidence.writeExecRequest(folder, { traceId, orderId, action: 'cancel' });
      
      const result = await this.client.cancelOrder(orderId);
      
      timing.end = Date.now();
      
      this.evidence.writeExecResponse(folder, { traceId, orderId, result });
      this.evidence.writeTiming(folder, {
        traceId,
        totalMs: timing.end - timing.start
      });
      
      console.log(`[CLOB] Order cancelled: ${traceId} -> ${orderId}`);
      
      return result;
      
    } catch (error) {
      this.evidence.writeExecResponse(folder, {
        traceId,
        orderId,
        error: error.message
      });
      throw error;
    }
  }

  /**
   * Replace an order (cancel + re-submit)
   * @param {string} oldOrderId - Order to replace
   * @param {Object} newOrderIntent - New order parameters
   * @param {Object} options - Optional parameters
   * @param {Object} options.bookState - Current orderbook state for pre-submit check
   * @returns {Promise<Object>} New order result
   */
  async replaceOrder(oldOrderId, newOrderIntent, options = {}) {
    const traceId = this._generateTraceId();
    const folder = this._createOpFolder('replace_order');
    
    try {
      // Cancel old
      await this.cancelOrder(oldOrderId);
      
      // Place new with bookState for pre-submit check
      const result = await this.placeOrder(newOrderIntent, options);
      
      this.evidence.writeReconReport(folder, {
        traceId,
        action: 'replace',
        oldOrderId,
        newOrderId: result?.orderID || result?.order_id,
        timestamp: new Date().toISOString()
      });
      
      return result;
      
    } catch (error) {
      this.evidence.writeReconReport(folder, {
        traceId,
        action: 'replace_failed',
        oldOrderId,
        error: error.message
      });
      throw error;
    }
  }

  /**
   * Get open orders
   * @returns {Promise<Array>} Open orders
   */
  async getOpenOrders() {
    const traceId = this._generateTraceId();
    const folder = this._createOpFolder('get_orders');
    
    try {
      const orders = await this.client.getOrders();
      
      this.evidence.writeJson(folder, 'open_orders.json', {
        traceId,
        count: orders.length,
        orders: orders.map(o => this._redactSensitive(o))
      });
      
      return orders;
      
    } catch (error) {
      console.error(`[CLOB] Failed to get orders:`, error.message);
      return [];
    }
  }

  /**
   * Get account balances
   * @returns {Promise<Object>} Balances
   */
  async getBalances() {
    const traceId = this._generateTraceId();
    const folder = this._createOpFolder('get_balances');
    
    try {
      const balances = await this.client.getBalances();
      
      this.evidence.writeJson(folder, 'balances.json', {
        traceId,
        balances: this._redactSensitive(balances)
      });
      
      return balances;
      
    } catch (error) {
      console.error(`[CLOB] Failed to get balances:`, error.message);
      return {};
    }
  }

  /**
   * Redact sensitive fields
   */
  _redactSensitive(obj) {
    if (!obj) return {};
    
    const redacted = JSON.parse(JSON.stringify(obj));
    const sensitiveFields = ['apiKey', 'apiSecret', 'secret', 'privateKey', 'token', 'auth', 'Authorization'];
    
    const redact = (o) => {
      if (!o || typeof o !== 'object') return;
      for (const key of Object.keys(o)) {
        if (sensitiveFields.some(f => key.toLowerCase().includes(f))) {
          o[key] = '[REDACTED]';
        }
        if (typeof o[key] === 'object') {
          redact(o[key]);
        }
      }
    };
    
    redact(redacted);
    return redacted;
  }

  /**
   * Get order history
   */
  getHistory() {
    return this.orderHistory;
  }
}

module.exports = ClobAdapter;
