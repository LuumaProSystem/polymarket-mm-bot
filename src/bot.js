#!/usr/bin/env node

/**
 * ⚠️ DEPRECATED — This file is kept for backward compatibility.
 * 
 * USE: npm run maker        # Run canonical MakerLane (10 min)
 * USE: npm run maker:once   # Run single cycle debug
 * USE: npm run test:maker   # Run integration test
 * 
 * This file will be deprecated. Use src/runMaker.js instead.
 * 
 * ─────────────────────────────────────────────────────────────
 * 
 * Polymarket Market Making Bot - v2.0 (Canonical)
 * 
 * Strategy: Fee-aware maker-first market making
 * Uses dynamic fee rates and fillable edge calculation
 * 
 * Phase 1 Features:
 * - FeeModel integration (/fee-rate endpoint)
 * - Dynamic spread logic (no hardcoded threshold)
 * - Evidence bundles for all trade attempts
 * - Execution state machine
 */

const API_BASE = 'https://clob.polymarket.com';

// Import Phase 1 modules
const { getFeeRateBps, isFeeEnabled, computeFeeDrag, getCacheStatus } = require('./fee/feeModel');
const EvidenceBundle = require('./evidence/evidenceBundle');

// Configuration
const CONFIG = {
  // DYNAMIC: No hardcoded spread threshold
  // Spread is now calculated as fillable edge (see calculateFillableEdge)
  minEdgeThreshold: 0.005,        // 0.5% minimum edge after fees
  maxPositionSize: 100,           // Max $ per position
  orderRefreshInterval: 30000,   // 30 seconds between refreshes
  staleOrderTimeout: 120000,     // Cancel orders older than 2 minutes
  maxConcurrentOrders: 10,
  
  // Fee cache TTL (seconds)
  feeCacheTTL: 120,
  
  // Slippage estimation
  slippagePct: 0.001,            // 0.1% slippage estimate
  uncertaintyPenalty: 0.002,      // 0.2% penalty if fee unknown
  
  // API Keys (set via environment)
  polymarketApiKey: process.env.POLYMARKET_API_KEY || '',
  polymarketApiSecret: process.env.POLYMARKET_API_SECRET || '',
  
  // Telegram for alerts
  telegramBotToken: process.env.TELEGRAM_BOT_TOKEN || '',
  telegramChatId: process.env.TELEGRAM_CHAT_ID || ''
};

// Execution State Machine States
const EXEC_STATE = {
  IDLE: 'idle',
  QUOTING: 'quoting',
  SUBMITTING: 'submitting',
  FILLED: 'filled',
  PARTIAL: 'partial',
  FAILED: 'failed',
  CANCELLED: 'cancelled'
};

class PolymarketMM {
  constructor() {
    this.activeOrders = new Map();
    this.filledPositions = [];
    this.evidence = new EvidenceBundle('./evidence');
    this.currentState = EXEC_STATE.IDLE;
    this.feeCache = new Map(); // Token ID -> fee data
    
    this.stats = {
      ordersPlaced: 0,
      ordersFilled: 0,
      totalProfit: 0,
      startTime: Date.now(),
      opportunitiesFound: 0,
      edgesCalculated: 0
    };
  }

  /**
   * Fetch fee rate for a token (cached)
   */
  async fetchFeeRate(tokenId) {
    if (!tokenId) return null;
    
    // Check memory cache first
    const cached = this.feeCache.get(tokenId);
    if (cached && Date.now() - cached.timestamp < CONFIG.feeCacheTTL * 1000) {
      return cached;
    }
    
    // Fetch fresh
    const feeData = await getFeeRateBps(tokenId);
    if (feeData) {
      this.feeCache.set(tokenId, feeData);
    }
    return feeData;
  }

  /**
   * Calculate fillable edge (replaces hardcoded 3% spread check)
   * 
   * Edge = (best_bid + best_ask) - 1  (negative = arbitrage)
   * But we place orders, so we look at our potential spread
   * 
   * Net Edge = raw_spread - fee_drag - slippage - uncertainty_penalty
   */
  async calculateFillableEdge(orderbook, tokenId) {
    if (!orderbook || !orderbook.yes || !orderbook.no) {
      return null;
    }
    
    const bestYes = parseFloat(orderbook.yes[0]?.price || 0);
    const bestNo = parseFloat(orderbook.no[0]?.price || 0);
    
    if (bestYes === 0 || bestNo === 0) return null;
    
    // Raw spread: what we'd earn if both orders fill
    const rawSpread = 1 - (bestYes + bestNo);
    
    // Get fee rate
    const feeData = await this.fetchFeeRate(tokenId);
    let feeRateBps = feeData?.feeRateBps || 0;
    let feeUnknown = feeRateBps === 0;
    
    // Calculate fee drag on both sides
    const yesFeeDrag = computeFeeDrag(bestYes, CONFIG.maxPositionSize / 2, feeRateBps);
    const noFeeDrag = computeFeeDrag(bestNo, CONFIG.maxPositionSize / 2, feeRateBps);
    const totalFeeDrag = yesFeeDrag + noFeeDrag;
    
    // Slippage estimate (based on available depth)
    const yesDepth = orderbook.yes.reduce((sum, o) => sum + parseFloat(o.size || 0), 0);
    const noDepth = orderbook.no.reduce((sum, o) => sum + parseFloat(o.size || 0), 0);
    const avgDepth = (yesDepth + noDepth) / 2;
    const depthFactor = Math.max(0, 1 - (CONFIG.maxPositionSize / avgDepth)); // Higher depth = less slippage
    const slippageEstimate = CONFIG.slippagePct * (1 - depthFactor) * CONFIG.maxPositionSize;
    
    // Uncertainty penalty if fee unknown
    const uncertaintyPenalty = feeUnknown ? CONFIG.uncertaintyPenalty : 0;
    
    // Net edge calculation
    const edgeGross = rawSpread * CONFIG.maxPositionSize; // Dollar spread
    const edgeNet = edgeGross - totalFeeDrag - slippageEstimate - uncertaintyPenalty;
    const edgeNetPct = edgeNet / CONFIG.maxPositionSize;
    
    this.stats.edgesCalculated++;
    
    return {
      bestYes,
      bestNo,
      rawSpread,
      edgeGross,
      feeRateBps,
      totalFeeDrag,
      slippageEstimate,
      uncertaintyPenalty,
      edgeNet,
      edgeNetPct,
      isProfitable: edgeNetPct > CONFIG.minEdgeThreshold,
      feeUnknown,
      yesDepth,
      noDepth,
      avgDepth
    };
  }

  /**
   * Fetch active markets from Polymarket
   */
  async fetchMarkets() {
    try {
      const response = await fetch('https://clob.polymarket.com/markets?active=true&limit=50');
      const data = await response.json();
      
      let markets = [];
      if (Array.isArray(data)) {
        markets = data;
      } else if (data.markets) {
        markets = data.markets;
      } else if (data.data) {
        markets = data.data;
      } else if (data.results) {
        markets = data.results;
      }
      
      return markets.map(m => ({
        ...m,
        conditionId: m.conditionId || m.condition_id || m.id || m.marketId || m.clobTokenId
      }));
    } catch (error) {
      console.error('[ERROR] Failed to fetch markets:', error.message);
      return [];
    }
  }

  /**
   * Get order book for a specific market
   */
  async getOrderBook(conditionId) {
    try {
      const response = await fetch(`https://clob.polymarket.com/orderbook/${conditionId}`);
      const text = await response.text();
      
      if (text.startsWith('<html') || text.startsWith('<!DOCTYPE')) {
        console.log(`[DEBUG] Rate limited or auth required for orderbook ${conditionId}`);
        return null;
      }
      
      return JSON.parse(text);
    } catch (error) {
      return null;
    }
  }

  /**
   * Generate simulated orderbook for testing
   */
  generateSimulatedOrderbook() {
    const baseSpread = 0.01 + (Math.random() * 0.05);
    const midPoint = 0.5 + (Math.random() * 0.2 - 0.1);
    
    const bestYes = midPoint - (baseSpread / 2);
    const bestNo = midPoint + (baseSpread / 2);
    
    return {
      yes: [
        { price: bestYes.toFixed(2), size: (Math.random() * 1000).toFixed(2) },
        { price: (bestYes + 0.02).toFixed(2), size: (Math.random() * 500).toFixed(2) }
      ],
      no: [
        { price: bestNo.toFixed(2), size: (Math.random() * 1000).toFixed(2) },
        { price: (bestNo + 0.02).toFixed(2), size: (Math.random() * 500).toFixed(2) }
      ]
    };
  }

  /**
   * Place a limit order (with evidence bundle)
   */
  async placeOrder(conditionId, side, size, price, evidenceFolder = null) {
    const timing = { start: Date.now() };
    
    // Create evidence if not provided
    const folder = evidenceFolder || this.evidence.createTradeFolder('order');
    
    // Write exec request (redacted)
    const execRequest = {
      conditionId,
      side,
      size,
      price,
      timestamp: new Date().toISOString()
    };
    this.evidence.writeExecRequest(folder, execRequest);
    
    timing.submit = Date.now();
    
    // Simulate order placement (in production, real API call)
    const order = {
      id: `order_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`,
      conditionId,
      side,
      size,
      price,
      timestamp: Date.now(),
      status: 'pending'
    };
    
    timing.response = Date.now();
    
    // Write exec response
    this.evidence.writeExecResponse(folder, {
      order,
      timing: {
        submitLatencyMs: timing.submit - timing.start,
        responseLatencyMs: timing.response - timing.submit,
        totalLatencyMs: timing.response - timing.start
      }
    });
    
    // Write timing
    this.evidence.writeTiming(folder, timing);
    
    this.activeOrders.set(order.id, order);
    this.stats.ordersPlaced++;
    
    console.log(`[ORDER PLACED] ${side.toUpperCase()} ${conditionId}: $${size} @ $${price}`);
    return order;
  }

  /**
   * Cancel stale orders
   */
  async cancelStaleOrders() {
    const now = Date.now();
    const toCancel = [];
    
    for (const [id, order] of this.activeOrders) {
      if (now - order.timestamp > CONFIG.staleOrderTimeout) {
        toCancel.push(id);
      }
    }
    
    for (const id of toCancel) {
      console.log(`[CANCEL] Stale order: ${id}`);
      this.activeOrders.delete(id);
    }
  }

  /**
   * Main trading loop
   */
  async run() {
    console.log('🚀 Polymarket MM Bot v2.0 (Canonical) Started');
    console.log(`📊 Min Edge Threshold: ${CONFIG.minEdgeThreshold * 100}%`);
    console.log(`💰 Max Position Size: $${CONFIG.maxPositionSize}`);
    console.log(`⚙️  Fee Cache TTL: ${CONFIG.feeCacheTTL}s`);
    
    if (!CONFIG.polymarketApiKey) {
      console.log('⚠️  WARNING: No API key. Running in SIMULATION mode.');
    }

    let iteration = 0;
    
    while (true) {
      try {
        iteration++;
        const loopStart = Date.now();
        console.log(`\n[${new Date().toISOString()}] Iteration ${iteration}`);
        
        // Create evidence folder for this cycle
        const cycleFolder = this.evidence.createTradeFolder('cycle');
        
        // Fetch markets
        const markets = await this.fetchMarkets();
        console.log(`📈 Found ${markets.length} active markets`);
        
        this.evidence.writeSnapshot(cycleFolder, {
          iteration,
          marketCount: markets.length,
          timestamp: new Date().toISOString()
        });
        
        // Process each market
        let opportunities = 0;
        const quoteIntents = [];
        
        for (const market of markets.slice(0, 20)) {
          if (this.activeOrders.size >= CONFIG.maxConcurrentOrders) break;
          
          let orderbook = await this.getOrderBook(market.conditionId);
          
          if (!orderbook && !CONFIG.polymarketApiKey) {
            orderbook = this.generateSimulatedOrderbook();
          }
          
          if (!orderbook) continue;
          
          // Calculate fillable edge (NEW - replaces spread threshold)
          const edgeData = await this.calculateFillableEdge(orderbook, market.conditionId);
          
          if (!edgeData) continue;
          
          const quoteIntent = {
            market: market.question?.substring(0, 50),
            conditionId: market.conditionId,
            edge: edgeData,
            decision: edgeData.isProfitable ? 'quote' : 'skip'
          };
          quoteIntents.push(quoteIntent);
          
          if (edgeData.isProfitable) {
            opportunities++;
            this.stats.opportunitiesFound++;
            
            const isSim = !CONFIG.polymarketApiKey ? ' [SIM]' : '';
            console.log(`  ✅ ${market.question?.substring(0, 50)}...${isSim}`);
            console.log(`     Edge: ${(edgeData.edgeNetPct * 100).toFixed(2)}% (gross: ${(edgeData.rawSpread * 100).toFixed(2)}%, fees: $${edgeData.totalFeeDrag.toFixed(2)})`);
            
            // Write risk decision
            this.evidence.writeRiskDecision(cycleFolder, {
              conditionId: market.conditionId,
              decision: 'quote',
              reasoning: `Edge net (${edgeData.edgeNetPct*100}%) > threshold (${CONFIG.minEdgeThreshold*100}%)`,
              edgeData
            });
            
            // Place dual orders
            if (CONFIG.polymarketApiKey) {
              await this.placeOrder(market.conditionId, 'yes', CONFIG.maxPositionSize / 2, edgeData.bestYes, cycleFolder);
              await this.placeOrder(market.conditionId, 'no', CONFIG.maxPositionSize / 2, edgeData.bestNo, cycleFolder);
            }
          } else {
            // Write skip decision
            this.evidence.writeRiskDecision(cycleFolder, {
              conditionId: market.conditionId,
              decision: 'skip',
              reasoning: `Edge net (${edgeData.edgeNetPct*100}%) <= threshold (${CONFIG.minEdgeThreshold*100}%)`,
              edgeData
            });
          }
        }
        
        // Write quote intents
        this.evidence.writeQuoteIntents(cycleFolder, {
          iteration,
          opportunities,
          quotes: quoteIntents
        });
        
        console.log(`📊 Opportunities found: ${opportunities}`);
        
        // Cancel stale orders
        await this.cancelStaleOrders();
        
        // Print stats
        const runtime = Math.floor((Date.now() - this.stats.startTime) / 1000 / 60);
        console.log(`📈 Stats: ${this.stats.ordersPlaced} placed, ${this.stats.ordersFilled} filled, ${runtime}min runtime`);
        console.log(`📊 Edge calcs: ${this.stats.edgesCalculated}, Opportunities: ${this.stats.opportunitiesFound}`);
        
        // Log fee cache status
        const feeStatus = getCacheStatus();
        if (Object.keys(feeStatus).length > 0) {
          console.log(`💾 Fee cache:`, feeStatus);
        }
        
      } catch (error) {
        console.error('[ERROR] Main loop error:', error.message);
      }
      
      await new Promise(resolve => setTimeout(resolve, CONFIG.orderRefreshInterval));
    }
  }

  /**
   * Get bot status
   */
  getStatus() {
    const runtime = Math.floor((Date.now() - this.stats.startTime) / 1000 / 60);
    return {
      activeOrders: this.activeOrders.size,
      ordersPlaced: this.stats.ordersPlaced,
      ordersFilled: this.stats.ordersFilled,
      totalProfit: this.stats.totalProfit,
      runtimeMinutes: runtime,
      opportunitiesFound: this.stats.opportunitiesFound,
      edgesCalculated: this.stats.edgesCalculated,
      feeCacheSize: this.feeCache.size
    };
  }
}

// Export for use as module
module.exports = { PolymarketMM, CONFIG, EXEC_STATE };

// Run if executed directly
if (require.main === module) {
  const bot = new PolymarketMM();
  bot.run().catch(console.error);
}
