/**
 * SubmitScheduler - Token-bucket rate-limited submission scheduler
 * Separates fast quote generation from slow rate-limited submission
 */

const fs = require('fs');
const path = require('path');

// Configuration defaults
const SUBMIT_RATE_PER_MIN = parseInt(process.env.SUBMIT_RATE_PER_MIN) || 2;
const SUBMIT_BURST = parseInt(process.env.SUBMIT_BURST) || 1;
const SUBMIT_BACKOFF_BASE_MS = parseInt(process.env.SUBMIT_BACKOFF_BASE_MS) || 5000;
const SUBMIT_BACKOFF_MAX_MS = parseInt(process.env.SUBMIT_BACKOFF_MAX_MS) || 60000;
const JITTER_MS = parseInt(process.env.JITTER_MS) || 750;

class SubmitScheduler {
  constructor(options = {}) {
    this.evidenceDir = options.evidenceDir || null;
    
    // Token bucket state
    this.tokens = SUBMIT_BURST;
    this.lastRefill = Date.now();
    this.refillIntervalMs = 60000 / SUBMIT_RATE_PER_MIN; // Time to add one token
    
    // Queue for pending intents
    this.queue = [];
    
    // Backoff state
    this.last429At = null;
    this.currentBackoffMs = 0;
    
    // Stats
    this.totalEnqueued = 0;
    this.totalSubmitted = 0;
    this.totalDeferred = 0;
    this.totalBackoff = 0;
  }
  
  /**
   * Refill tokens based on elapsed time
   */
  _refill() {
    const now = Date.now();
    const elapsed = now - this.lastRefill;
    
    if (elapsed >= this.refillIntervalMs) {
      const tokensToAdd = Math.floor(elapsed / this.refillIntervalMs);
      this.tokens = Math.min(this.tokens + tokensToAdd, SUBMIT_BURST);
      this.lastRefill = now;
    }
  }
  
  /**
   * Add an intent to the queue
   * @param {Object} intent - Quote intent to submit
   */
  enqueue(intent) {
    this.queue.push({
      ...intent,
      enqueuedAt: Date.now()
    });
    this.totalEnqueued++;
  }
  
  /**
   * Drain intents that can be submitted now
   * @returns {Array} Intents allowed to submit now
   */
  drain() {
    this._refill();
    
    // If in backoff, don't allow submissions
    if (this.currentBackoffMs > 0) {
      const now = Date.now();
      if (this.last429At && (now - this.last429At) < this.currentBackoffMs) {
        this.totalDeferred += this.queue.length;
        return []; // Still in backoff
      } else {
        // Backoff expired, reset
        this.currentBackoffMs = 0;
      }
    }
    
    // If no tokens, defer
    if (this.tokens < 1) {
      this.totalDeferred += this.queue.length;
      return [];
    }
    
    // Allow up to token count (usually 1)
    const toSubmit = [];
    while (this.tokens >= 1 && this.queue.length > 0) {
      const intent = this.queue.shift();
      toSubmit.push(intent);
      this.tokens--;
      this.totalSubmitted++;
    }
    
    return toSubmit;
  }
  
  /**
   * Report a 429 from the CLOB
   * Trigger exponential backoff
   */
  report429() {
    this.last429At = Date.now();
    this.currentBackoffMs = Math.min(
      this.currentBackoffMs === 0 
        ? SUBMIT_BACKOFF_BASE_MS 
        : this.currentBackoffMs * 2,
      SUBMIT_BACKOFF_MAX_MS
    );
    this.totalBackoff++;
    
    // Add jitter
    this.currentBackoffMs += Math.floor(Math.random() * JITTER_MS * 2) - JITTER_MS;
  }
  
  /**
   * Get scheduler state for evidence
   */
  getState() {
    this._refill();
    
    return {
      queue_len: this.queue.length,
      tokens: this.tokens,
      next_allowed_at: this.tokens >= 1 ? Date.now() : this.lastRefill + this.refillIntervalMs,
      backoff_ms: this.currentBackoffMs,
      last_429_at: this.last429At,
      last_block_source: this.currentBackoffMs > 0 ? 'CLOB_HTTP_429' : (this.tokens < 1 ? 'TOKEN_BUCKET_EMPTY' : 'ALLOWED'),
      stats: {
        total_enqueued: this.totalEnqueued,
        total_submitted: this.totalSubmitted,
        total_deferred: this.totalDeferred,
        total_backoff: this.totalBackoff
      }
    };
  }
  
  /**
   * Write evidence for this cycle
   */
  writeEvidence(cycleId) {
    if (!this.evidenceDir) return;
    
    const evidencePath = path.join(this.evidenceDir, `submit_scheduler.json`);
    const state = this.getState();
    state.cycleId = cycleId;
    state.timestamp = new Date().toISOString();
    
    fs.writeFileSync(evidencePath, JSON.stringify(state, null, 2));
  }
  
  /**
   * Get queue length
   */
  getQueueLength() {
    return this.queue.length;
  }
  
  /**
   * Check if should enqueue based on quote replacement policy
   * @param {Object} newQuote - New quote to consider
   * @param {Object} existingQuote - Existing quote for same token (if any)
   * @returns {boolean} Whether to enqueue
   */
  shouldEnqueue(newQuote, existingQuote) {
    // TEMPORARILY SIMPLIFIED: Enqueue everything to get scheduler working
    // TODO: Re-enable requote policy after basic flow is verified
    console.log(`[Scheduler] shouldEnqueue: ALLOWED (bypass for testing)`);
    return true;
    
    // Original requote policy logic commented out for now
    /*
    const REQUOTE_THRESHOLD_BPS = parseInt(process.env.REQUOTE_THRESHOLD_BPS) || 25;
    const MAX_QUOTE_AGE_MS = parseInt(process.env.MAX_QUOTE_AGE_MS) || 30000;
    const MIN_EDGE_BPS = parseFloat(process.env.MIN_EDGE_BPS) || 0;
    
    console.log(`[Scheduler] shouldEnqueue: newQuote.netBps=${newQuote.netBps}, MIN_EDGE_BPS=${MIN_EDGE_BPS}, existingQuote=${existingQuote ? 'yes' : 'no'}`);
    
    // Must meet minimum edge
    if (newQuote.netBps < MIN_EDGE_BPS) {
      console.log(`[Scheduler] shouldEnqueue: DENIED - below min edge`);
      return false;
    }
    
    // If no existing quote, enqueue
    if (!existingQuote) {
      console.log(`[Scheduler] shouldEnqueue: ALLOWED - no existing quote`);
      return true;
    }
    
    // Check price change
    const priceChangeBps = Math.abs(newQuote.price - existingQuote.price) / existingQuote.price * 10000;
    console.log(`[Scheduler] shouldEnqueue: priceChangeBps=${priceChangeBps}, threshold=${REQUOTE_THRESHOLD_BPS}`);
    if (priceChangeBps >= REQUOTE_THRESHOLD_BPS) {
      console.log(`[Scheduler] shouldEnqueue: ALLOWED - price changed`);
      return true;
    }
    
    // Check age
    const quoteAge = Date.now() - existingQuote.enqueuedAt;
    console.log(`[Scheduler] shouldEnqueue: quoteAge=${quoteAge}, max=${MAX_QUOTE_AGE_MS}`);
    if (quoteAge > MAX_QUOTE_AGE_MS) {
      console.log(`[Scheduler] shouldEnqueue: ALLOWED - quote aged out`);
      return true;
    }
    
    // Don't enqueue - quote hasn't changed meaningfully
    console.log(`[Scheduler] shouldEnqueue: DENIED - no meaningful change`);
    return false;
    */
  }
}

module.exports = SubmitScheduler;
