/**
 * Module 13: Monitoring + Kill Switch + Circuit Breaker
 * Per-cycle system health tracking with kill switch override and circuit breaker
 */

const fs = require('fs');
const path = require('path');

class Monitoring {
  constructor(config = {}) {
    // Circuit Breaker Configuration
    this.cbThreshold = parseInt(process.env.CIRCUIT_BREAKER_THRESHOLD) || 3;
    this.cbReconFailureWeight = parseInt(process.env.CIRCUIT_BREAKER_RECON_WEIGHT) || 2;
    this.cbSubmitFailureWeight = parseInt(process.env.CIRCUIT_BREAKER_SUBMIT_WEIGHT) || 1;
    
    // Kill Switch (from environment - cannot be changed at runtime)
    this.killSwitchActive = process.env.KILL_SWITCH === 'true';
    this.killSwitchReason = process.env.KILL_SWITCH_REASON || 'manual_trigger';
    
    // Monitoring State
    this.state = {
      // Counters
      error_count: 0,
      consecutive_failures: 0,
      reconciliation_failures: 0,
      order_submit_failures: 0,
      ws_disconnects: 0,
      
      // Latency
      latency_ms: 0,
      avg_latency_ms: 0,
      max_latency_ms: 0,
      
      // Circuit Breaker State
      circuit_breaker_state: 'CLOSED', // CLOSED | TRIPPED | HALF_OPEN
      circuit_breaker_trip_count: 0,
      circuit_breaker_trip_reason: null,
      circuit_breaker_trip_timestamp: null,
      
      // Kill Switch State
      kill_switch_state: this.killSwitchActive ? 'ACTIVE' : 'INACTIVE',
      kill_switch_count: this.killSwitchActive ? 1 : 0,
      
      // Bot Mode
      bot_mode: 'ARMED', // ARMED | PAUSED | KILLED
      
      // Mode flags
      sim_mode: process.env.SIM_MODE === 'true',
      live_mode: process.env.LIVE_MODE === 'true',
      dry_sign: process.env.DRY_SIGN === 'true',
      
      // Timestamps
      start_time: Date.now(),
      last_failure_time: null,
      last_check_time: Date.now()
    };
    
    // Latency history for averaging
    this.latencyHistory = [];
    this.maxLatencyHistory = 100;
    
    // Evidence path (set per-run)
    this.evidencePath = null;
    
    console.log(`[Monitoring] Initialized:`);
    console.log(`   KILL_SWITCH: ${this.state.kill_switch_state} (env: ${process.env.KILL_SWITCH})`);
    console.log(`   Circuit Breaker threshold: ${this.cbThreshold}`);
  }
  
  /**
   * Set evidence path for this run
   */
  setEvidencePath(evidencePath) {
    this.evidencePath = evidencePath;
  }
  
  /**
   * Record latency measurement
   */
  recordLatency(latencyMs) {
    this.state.latency_ms = latencyMs;
    this.latencyHistory.push(latencyMs);
    if (this.latencyHistory.length > this.maxLatencyHistory) {
      this.latencyHistory.shift();
    }
    this.state.avg_latency_ms = Math.round(
      this.latencyHistory.reduce((a, b) => a + b, 0) / this.latencyHistory.length
    );
    this.state.max_latency_ms = Math.max(...this.latencyHistory);
  }
  
  /**
   * Record an error
   */
  recordError(errorType, details = {}) {
    this.state.error_count++;
    this.state.consecutive_failures++;
    this.state.last_failure_time = Date.now();
    
    console.log(`[Monitoring] Error recorded: ${errorType}`, details);
  }
  
  /**
   * Record reconciliation failure
   */
  recordReconciliationFailure(reason) {
    this.state.reconciliation_failures++;
    this.state.consecutive_failures++;
    this.state.last_failure_time = Date.now();
    
    // Weight the failure for circuit breaker
    const weightedFailures = 
      (this.state.reconciliation_failures * this.cbReconFailureWeight) +
      this.state.order_submit_failures;
    
    this._checkCircuitBreaker(reason, weightedFailures);
    
    console.log(`[Monitoring] Reconciliation failure: ${reason}, weighted: ${weightedFailures}/${this.cbThreshold}`);
  }
  
  /**
   * Record order submit failure
   */
  recordSubmitFailure(reason) {
    this.state.order_submit_failures++;
    this.state.consecutive_failures++;
    this.state.last_failure_time = Date.now();
    
    // Weight the failure for circuit breaker
    const weightedFailures = 
      this.state.reconciliation_failures +
      (this.state.order_submit_failures * this.cbSubmitFailureWeight);
    
    this._checkCircuitBreaker(reason, weightedFailures);
    
    console.log(`[Monitoring] Submit failure: ${reason}, weighted: ${weightedFailures}/${this.cbThreshold}`);
  }
  
  /**
   * Record success (resets consecutive failures)
   */
  recordSuccess() {
    this.state.consecutive_failures = 0;
  }
  
  /**
   * Record WS disconnect
   */
  recordWsDisconnect() {
    this.state.ws_disconnects++;
    this.state.consecutive_failures++;
    this.state.last_failure_time = Date.now();
    
    const weightedFailures = this.state.ws_disconnects;
    this._checkCircuitBreaker('WS_DISCONNECT', weightedFailures);
  }
  
  /**
   * Check if circuit breaker should trip
   */
  _checkCircuitBreaker(reason, weightedFailures) {
    if (this.state.circuit_breaker_state === 'TRIPPED') {
      // Already tripped, don't count
      return;
    }
    
    if (weightedFailures >= this.cbThreshold) {
      this._tripCircuitBreaker(reason);
    }
  }
  
  /**
   * Trip the circuit breaker
   */
  _tripCircuitBreaker(reason) {
    this.state.circuit_breaker_state = 'TRIPPED';
    this.state.circuit_breaker_trip_count++;
    this.state.circuit_breaker_trip_reason = reason;
    this.state.circuit_breaker_trip_timestamp = new Date().toISOString();
    this.state.bot_mode = 'PAUSED';
    
    console.log(`[Monitoring] ⚡ CIRCUIT BREAKER TRIPPED: ${reason}`);
  }
  
  /**
   * Attempt to reset circuit breaker (manual or auto)
   */
  resetCircuitBreaker() {
    this.state.circuit_breaker_state = 'CLOSED';
    this.state.consecutive_failures = 0;
    console.log(`[Monitoring] ✅ Circuit breaker reset to CLOSED`);
  }
  
  /**
   * Check if submission should be allowed
   * Returns: { allowed: boolean, blocked_source: string|null, reason: string }
   */
  checkSubmission() {
    // Kill Switch Check (highest priority)
    if (this.state.kill_switch_state === 'ACTIVE') {
      return {
        allowed: false,
        blocked_source: 'KILL_SWITCH',
        reason: this.killSwitchReason
      };
    }
    
    // Circuit Breaker Check (second priority)
    if (this.state.circuit_breaker_state === 'TRIPPED') {
      return {
        allowed: false,
        blocked_source: 'CIRCUIT_BREAKER',
        reason: `Tripped at ${this.state.circuit_breaker_trip_timestamp}: ${this.state.circuit_breaker_trip_reason}`
      };
    }
    
    // Bot Mode Check
    if (this.state.bot_mode === 'KILLED') {
      return {
        allowed: false,
        blocked_source: 'BOT_MODE_KILLED',
        reason: 'Bot mode is KILLED'
      };
    }
    
    if (this.state.bot_mode === 'PAUSED') {
      return {
        allowed: false,
        blocked_source: 'BOT_MODE_PAUSED',
        reason: 'Bot mode is PAUSED'
      };
    }
    
    // All checks passed
    return {
      allowed: true,
      blocked_source: null,
      reason: null
    };
  }
  
  /**
   * Get current monitoring status
   */
  getStatus() {
    return {
      // Counters
      error_count: this.state.error_count,
      consecutive_failures: this.state.consecutive_failures,
      reconciliation_failures: this.state.reconciliation_failures,
      order_submit_failures: this.state.order_submit_failures,
      ws_disconnects: this.state.ws_disconnects,
      
      // Latency
      latency_ms: this.state.latency_ms,
      avg_latency_ms: this.state.avg_latency_ms,
      max_latency_ms: this.state.max_latency_ms,
      
      // Circuit Breaker
      circuit_breaker_state: this.state.circuit_breaker_state,
      circuit_breaker_trip_count: this.state.circuit_breaker_trip_count,
      circuit_breaker_trip_reason: this.state.circuit_breaker_trip_reason,
      circuit_breaker_trip_timestamp: this.state.circuit_breaker_trip_timestamp,
      
      // Kill Switch
      kill_switch_state: this.state.kill_switch_state,
      kill_switch_count: this.state.kill_switch_count,
      
      // Bot Mode
      bot_mode: this.state.bot_mode,
      
      // Mode flags
      sim_mode: this.state.sim_mode,
      live_mode: this.state.live_mode,
      dry_sign: this.state.dry_sign,
      
      // Timestamps
      uptime_ms: Date.now() - this.state.start_time,
      last_failure_time: this.state.last_failure_time,
      last_check_time: Date.now()
    };
  }
  
  /**
   * Write monitoring status to file
   */
  writeMonitoringStatus(cycleId) {
    if (!this.evidencePath) {
      console.warn('[Monitoring] No evidence path set, skipping write');
      return;
    }
    
    const cyclePath = path.join(this.evidencePath, cycleId);
    
    // Ensure directory exists
    if (!fs.existsSync(cyclePath)) {
      fs.mkdirSync(cyclePath, { recursive: true });
    }
    
    const status = this.getStatus();
    
    fs.writeFileSync(
      path.join(cyclePath, 'monitoring_status.json'),
      JSON.stringify(status, null, 2)
    );
    
    // Also write kill switch status if active
    if (this.state.kill_switch_state === 'ACTIVE') {
      fs.writeFileSync(
        path.join(cyclePath, 'kill_switch_status.json'),
        JSON.stringify({
          active: true,
          reason: this.killSwitchReason,
          timestamp: new Date().toISOString(),
          env_var: process.env.KILL_SWITCH,
          env_reason: process.env.KILL_SWITCH_REASON
        }, null, 2)
      );
    }
    
    // Write circuit breaker status if tripped
    if (this.state.circuit_breaker_state === 'TRIPPED') {
      fs.writeFileSync(
        path.join(cyclePath, 'circuit_breaker.json'),
        JSON.stringify({
          state: 'TRIPPED',
          trip_reason: this.state.circuit_breaker_trip_reason,
          failure_count: this.state.consecutive_failures,
          threshold: this.cbThreshold,
          weighted_threshold: this.cbThreshold,
          trip_count: this.state.circuit_breaker_trip_count,
          trip_timestamp: this.state.circuit_breaker_trip_timestamp,
          recon_failures: this.state.reconciliation_failures,
          submit_failures: this.state.order_submit_failures
        }, null, 2)
      );
    }
    
    console.log(`[Monitoring] Written: ${cyclePath}/monitoring_status.json`);
  }
}

module.exports = { Monitoring };
