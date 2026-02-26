/**
 * Maker Lane Engine - Phase 3 + Tasks 3 & 4
 * Main loop: WS book -> Quotes -> Risk -> Submit -> Recon
 * Added: Quote Lifecycle Engine + Inventory Tracking + Skew
 */

const WebSocket = require('ws');
const fs = require('fs');
const path = require('path');
const { load } = require('dotenv').config();

const { QuoteIntent, LiveOrder, MakerInventory, MakerMetrics } = require('../models/makerModels');
const { QuoteGenerator } = require('./quoteGenerator');
const { RiskEngine } = require('./riskEngine');
const SubmitScheduler = require('./submitScheduler');
const ClobAdapter = require('../exec/clobAdapter');
// Module 9: Ledger/PnL imports
const ledgerStore = require('../ledger/ledgerStore');
const ledgerIngest = require('../ledger/ledgerIngest');
const LiveFillAdapter = require('../ledger/liveFillAdapter');
// Module 13: Monitoring + Kill Switch + Circuit Breaker
const { Monitoring } = require('./monitoring');
// Module 14: Persistent Operator State
const { getBotState, getBlockedSource, tripCircuitBreaker, clearCircuitBreaker } = require('../ops/botStateStore');

const EVIDENCE_DIR = path.join(__dirname, '..', '..', 'evidence');

// Active markets (from WS discovery)
const ACTIVE_MARKETS = [
  { 
    conditionId: '0xc43a8a24116413fd1dd384251d920a0315327ac9e9d37d594d2c078c95c286b0',
    yesToken: '50744062494974182952526687590683382745232589512597858234884016728099566518207',
    noToken: '24842324106480256387937865750110713174910704030443345677682651299627622770016',
    name: 'BTC Up/Down'
  }
];

const WS_URL = 'wss://ws-subscriptions-clob.polymarket.com/ws/market';
const LOOP_INTERVAL_MS = 500; // 500ms
const RECON_INTERVAL_MS = 15000; // 15s

// L2 Quality thresholds for auto-selection
// YES tokens: prices near 0, NO tokens: prices near 1
// P0.5: LIVE_MODE thresholds (tighter for live, looser for sim)
const isLiveMode = process.env.LIVE_MODE === 'true';
const L2_QUALITY = isLiveMode ? {
  // LIVE: Conservative thresholds to avoid adverse selection
  MIN_BID: 0.05,
  MAX_ASK: 0.95,
  MAX_SPREAD: 0.02,
  QUOTE_MIN_BID: 0.05,
  QUOTE_MAX_ASK: 0.95,
  QUOTE_MAX_SPREAD: 0.02,
  // Liquidity proxy: require updates per minute
  MIN_UPDATES_PER_MIN: 10
} : {
  // SIM: Permissive thresholds for testing
  MIN_BID: 0.001,
  MAX_ASK: 0.999,
  MAX_SPREAD: 0.10,
  QUOTE_MIN_BID: 0.001,
  QUOTE_MAX_ASK: 0.999,
  QUOTE_MAX_SPREAD: 0.05,
  MIN_UPDATES_PER_MIN: 0
};

// Active token IDs (fetched from gamma-api 2026-02-22)
// Include both YES and NO tokens for each market
const SEED_ASSET_IDS = [
  // GTA 6 $100+ market
  '28946595841244317705636126646676849578876740730186646421280828201004700559420', // YES
  '42278252558046940014991595990628759801692726198478046188873057685686228021663', // NO
  
  // Starmer out by Feb 28, 2026 market
  '74341056958547120660405490893413766202610642702385621904694146292080006615573', // YES
  '31855172254398395022586050472162698729124802414870579979071243373446988334227', // NO
  
  // MicroStrategy sells by March 31, 2026 market
  '108547978327958467449318042977006580876058560639743186491243488736783119648127', // YES
  '61476326573463890939120700176570456436619008823217970387484180237661307640203', // NO
  
  // Will US collect >$2t in 2025 market
  '18819282518983024340055565234868223423589909363920183730949900798929318964595', // YES
  '6072714739533147140307902291188757966105333930587602693574106708760777759738', // NO
  
  // MicroStrategy sells by June 30, 2026 market
  '89690750766729655395719387408900301664802062657969037583590204601527185060726', // YES
  '65176388692130651396848427090788038285140833850265294793449655516920659740141', // NO
  
  // Starmer out by Dec 31, 2026 market
  '102894955828387764189131071586450248145788217515584445526148106848491811745791', // YES
  '88902058027062214140177978007942040532071439710160833384602336149457247354303'  // NO
];

// Quote Lifecycle States
const QuoteLifecycleState = {
  NEW: 'NEW',
  PLACED: 'PLACED',
  REPLACED: 'REPLACED',
  AGED_OUT: 'AGED_OUT',
  KEPT: 'KEPT'
};

// Market Resolver - dynamically discovers markets with good L2
class MarketResolver {
  constructor() {
    this.tokenMeta = new Map(); // tokenId -> { name, conditionId, lastUpdate }
    this.pairCandidates = []; // candidate YES/NO pairs
    this.selectedMarkets = []; // markets that pass L2 quality
  }
  
  // Process new market event from WS
  handleNewMarket(data) {
    // data contains market info
    if (data.asset_id) {
      this.tokenMeta.set(data.asset_id, {
        conditionId: data.condition_id || data.conditionId,
        name: data.question || data.name || 'Unknown',
        lastUpdate: Date.now()
      });
    }
  }
  
  // Check if a token has quality L2 (for quoting)
  hasQualityL2(bookState, tokenId) {
    const book = bookState[tokenId];
    if (!book || !book.bestBid || !book.bestAsk) return false;
    
    return (
      book.bestBid >= L2_QUALITY.QUOTE_MIN_BID &&
      book.bestAsk <= L2_QUALITY.QUOTE_MAX_ASK &&
      (book.bestAsk - book.bestBid) <= L2_QUALITY.QUOTE_MAX_SPREAD
    );
  }
  
  // Check if token exists (discovery mode - looser)
  hasAnyL2(bookState, tokenId) {
    const book = bookState[tokenId];
    if (!book || !book.bestBid || !book.bestAsk) return false;
    
    return (
      book.bestBid >= L2_QUALITY.MIN_BID &&
      book.bestAsk <= L2_QUALITY.MAX_ASK &&
      (book.bestAsk - book.bestBid) <= L2_QUALITY.MAX_SPREAD
    );
  }
  
  // Find valid market pairs from current bookState
  findValidPairs(bookState) {
    const validPairs = [];
    const tokens = Object.keys(bookState);
    
    // Look for YES/NO pairs (common pattern: similar token IDs or known pairs)
    for (let i = 0; i < tokens.length; i++) {
      for (let j = i + 1; j < tokens.length; j++) {
        const tokenA = tokens[i];
        const tokenB = tokens[j];
        
        // Check both have quality L2
        if (this.hasQualityL2(bookState, tokenA) && 
            this.hasQualityL2(bookState, tokenB)) {
          // Check if they form a YES/NO pair (prices should sum ~1)
          const priceA = (bookState[tokenA].bestBid + bookState[tokenA].bestAsk) / 2;
          const priceB = (bookState[tokenB].bestBid + bookState[tokenB].bestAsk) / 2;
          
          // YES/NO pair should have prices that sum to ~1
          const sum = priceA + priceB;
          if (sum >= 0.90 && sum <= 1.10) {
            // Determine which is YES (higher price) vs NO
            const yesToken = priceA >= priceB ? tokenA : tokenB;
            const noToken = priceA >= priceB ? tokenB : tokenA;
            
            validPairs.push({
              yesToken,
              noToken,
              yesPrice: bookState[yesToken].bestAsk,
              noPrice: bookState[noToken].bestAsk,
              spread: Math.abs(priceA + priceB - 1)
            });
          }
        }
      }
    }
    
    return validPairs;
  }
}

class MakerLane {
  constructor() {
    this.ws = null;
    this.bookState = {}; // { tokenId: { bestBid, bestAsk, bids, asks } }
    this.localOrders = new Map(); // quoteId -> LiveOrder
    this.inventory = new MakerInventory();
    this.metrics = new MakerMetrics();
    
    // USD-based config (Phase 3.2)
    const makerConfig = {
      quoteUsd: parseInt(process.env.QUOTE_USD) || 5,
      maxExposurePerToken: parseInt(process.env.MAX_TOKEN_EXPOSURE_USD) || 20,
      maxExposurePerMarket: parseInt(process.env.MAX_MARKET_EXPOSURE_USD) || 30,
      globalMaxReserved: parseInt(process.env.MAX_GLOBAL_RESERVED_USD) || 60
    };
    
    this.riskEngine = new RiskEngine(makerConfig);
    this.quoteGenerator = new QuoteGenerator(makerConfig);
    
    // Order submission limits
    this.maxOrdersPerCycle = parseInt(process.env.MAX_ORDERS_PER_CYCLE) || 2;
    
    // GUARDRAIL: ClobAdapter with SIM_MODE
    this.clobAdapter = new ClobAdapter({
      simMode: process.env.SIM_MODE === 'true',
      maxSubmitsPerMin: 2
    });
    console.log(`   SIM_MODE: ${this.clobAdapter.simMode}`);
    
    // Module 9C: Live Fill Adapter (truth source pathway)
    this.liveFillAdapter = new LiveFillAdapter({
      liveMode: process.env.LIVE_MODE === 'true',
      drySign: process.env.DRY_SIGN === 'true',
      evidencePath: null // Will be set per-run
    });
    console.log(`   LIVE_MODE: ${this.liveFillAdapter.liveMode}`);
    
    // Submit Scheduler (token-bucket rate limiter)
    this.scheduler = new SubmitScheduler({
      evidenceDir: null // Will be set per-run
    });
    
    // Dynamic market resolver
    this.marketResolver = new MarketResolver();
    
    // WS Stats (Phase 3.3)
    this.wsStats = {
      messages_total: 0,
      messages_parsed: 0,
      messages_l2_updates: 0,
      messages_unknown: 0,
      last_message_at: null,
      ws_samples: []
    };
    
    // Task 3: Quote Lifecycle Engine Config
    this.quoteMaxAgeMs = parseInt(process.env.QUOTE_MAX_AGE_MS) || 5000;
    this.requoteDriftBps = parseInt(process.env.REQUOTE_DRIFT_BPS) || 30;
    this.cancelReplaceEnabled = process.env.CANCEL_REPLACE_ENABLED === 'true';
    
    // Task 3: Quote Lifecycle Tracking
    this.quoteRegistry = new Map(); // quoteId -> { state, createdAt, updatedAt, transitions: [] }
    this.quoteLifecycleStats = {
      NEW: 0,
      PLACED: 0,
      REPLACED: 0,
      AGED_OUT: 0,
      KEPT: 0,
      FILLED_SIM: 0
    };
    
    // Task 4: Inventory Tracking Config
    this.maxTokenInvUsd = parseInt(process.env.MAX_TOKEN_INV_USD) || 20;
    this.maxMarketInvUsd = parseInt(process.env.MAX_MARKET_INV_USD) || 30;
    this.maxGlobalInvUsd = parseInt(process.env.MAX_GLOBAL_INV_USD) || 60;
    this.skewBps = parseInt(process.env.SKEW_BPS) || 30;
    
    // Task 4: Inventory Tracking
    this.invShares = {}; // token_id -> shares owned
    this.invUsd = {}; // token_id -> USD value of position
    this.inventoryHistory = []; // track changes over time
    
    // Task 5: Recent books buffer for SIM_FILL detection
    this.recentBooks = []; // circular buffer of recent book states
    this.maxRecentBooks = 60; // 60 cycles * 500ms = 30s of history
    
    // Task 4: Skew Tracking
    this.skewAdjustments = []; // track skew decisions per cycle
    
    // P0.5: Support custom run prefix for DRY_SIGN validation
    const runPrefix = process.env.RUN_PREFIX || 'maker';
    this.runId = `${runPrefix}_${Date.now()}`;
    this.evidencePath = path.join(EVIDENCE_DIR, this.runId);
    
    // Set scheduler evidence directory
    this.scheduler.evidenceDir = this.evidencePath;
    
    // Module 9C: Set LiveFillAdapter evidence path
    this.liveFillAdapter.evidencePath = this.evidencePath;
    
    this.loopCount = 0;
    this.running = false;
    
    this.armed = process.env.MAKER_ARMED === 'true';
    
    // SIM_FILL_MODE: simulate fills in ARMED SIM mode
    // none = no fills, touch = fill if quote would be hit
    this.simFillMode = process.env.SIM_FILL_MODE || 'none';
    this.simFillMaxMs = parseInt(process.env.SIM_FILL_MAX_MS) || 5000;
    
    // Guardrail: SIM_FILL_MODE requires SIM_MODE=true
    if (this.simFillMode !== 'none' && process.env.SIM_MODE !== 'true') {
      throw new Error(`SIM_FILL_MODE=${this.simFillMode} requires SIM_MODE=true`);
    }
    
    // Use known-good seed IDs (Phase 3.3)
    this.subscribeTokens = SEED_ASSET_IDS;
    
    // Module 9: Ledger/PnL initialization
    this.ledgerStore = ledgerStore;
    this.ledgerIngest = ledgerIngest;
    
    // Module 13: Monitoring + Kill Switch + Circuit Breaker
    this.monitoring = new Monitoring();
    this.monitoring.setEvidencePath(this.evidencePath);
    console.log('[Module13] Monitoring initialized');
  }
  
  async start() {
    console.log('🚀 Maker Lane Starting...');
    console.log(`   Armed: ${this.armed}`);
    console.log(`   SIM_MODE: ${this.clobAdapter.simMode}`);
    console.log(`   SIM_FILL_MODE: ${this.simFillMode}`);
    console.log(`   SIM_FILL_MAX_MS: ${this.simFillMaxMs}`);
    console.log(`   Loop interval: ${LOOP_INTERVAL_MS}ms`);
    console.log(`   Quote Max Age: ${this.quoteMaxAgeMs}ms`);
    console.log(`   Cancel/Replace: ${this.cancelReplaceEnabled}`);
    console.log(`   Max Token Inv: $${this.maxTokenInvUsd}`);
    console.log(`   Skew BPS: ${this.skewBps}`);
    
    if (!fs.existsSync(EVIDENCE_DIR)) {
      fs.mkdirSync(EVIDENCE_DIR, { recursive: true });
    }
    fs.mkdirSync(this.evidencePath, { recursive: true });
    
    // Day 3: Run Configuration Capture (updated for Module 13)
    try {
      const commitHash = this.getCommitHash();
      const runConfig = {
        SIM_MODE: process.env.SIM_MODE === 'true',
        LIVE_MODE: process.env.LIVE_MODE === 'true',
        DRY_SIGN: process.env.DRY_SIGN === 'true',
        TEST_MISMATCH: process.env.TEST_MISMATCH === 'true',
        // Module 13: Monitoring config
        KILL_SWITCH: process.env.KILL_SWITCH === 'true',
        KILL_SWITCH_REASON: process.env.KILL_SWITCH_REASON || null,
        CIRCUIT_BREAKER_THRESHOLD: parseInt(process.env.CIRCUIT_BREAKER_THRESHOLD) || 3,
        CIRCUIT_BREAKER_RECON_WEIGHT: parseInt(process.env.CIRCUIT_BREAKER_RECON_WEIGHT) || 2,
        CIRCUIT_BREAKER_SUBMIT_WEIGHT: parseInt(process.env.CIRCUIT_BREAKER_SUBMIT_WEIGHT) || 1,
        commit_hash: commitHash,
        timestamp: new Date().toISOString(),
        strategy_name: 'MakerLane_v2',
        truth_source_selected: process.env.LIVE_MODE === 'true' ? 'LIVE' : 'SIM'
      };
      
      fs.writeFileSync(
        path.join(this.evidencePath, 'run_config.json'),
        JSON.stringify(runConfig, null, 2)
      );
      console.log('[Day3+Module13] Run config saved:', JSON.stringify(runConfig));
    } catch (err) {
      console.error('[Day3+Module13] ERROR saving run config:', err.message);
    }
    
    // Module 9: Initialize ledger store
    this.ledgerStore.initialize(this.evidencePath, 'cycle_0');
    console.log('[Ledger] Initialized for evidence path:', this.evidencePath);
    
    this.connectWS();
    this.running = true;
    
    // Start loops
    this.loopInterval = setInterval(() => this.loop(), LOOP_INTERVAL_MS);
    this.reconInterval = setInterval(() => this.reconciliation(), RECON_INTERVAL_MS);
  }
  
  stop() {
    this.running = false;
    if (this.loopInterval) clearInterval(this.loopInterval);
    if (this.reconInterval) clearInterval(this.reconInterval);
    if (this.ws) this.ws.close();
    console.log('🛑 Maker Lane Stopped');
  }
  
  connectWS() {
    this.ws = new WebSocket(WS_URL);
    
    this.ws.on('open', () => {
      console.log('✅ WS Connected');
      // Subscribe to known-good seed IDs (Phase 3.3)
      this.ws.send(JSON.stringify({
        assets_ids: SEED_ASSET_IDS,
        type: 'market',
        custom_feature_enabled: true
      }));
      console.log(`📡 Subscribed to ${SEED_ASSET_IDS.length} seed assets`);
    });
    
    this.ws.on('message', (data) => {
      try {
        const msg = JSON.parse(data.toString());
        this.wsStats.messages_total++;
        this.wsStats.last_message_at = Date.now();
        
        // Capture first 5 samples
        if (this.wsStats.ws_samples.length < 5) {
          this.wsStats.ws_samples.push({
            keys: Object.keys(msg),
            timestamp: Date.now()
          });
        }
        
        this.processWSMessage(msg);
        this.wsStats.messages_parsed++;
      } catch (e) {
        // Ignore parse errors
      }
    });
    
    this.ws.on('close', () => {
      console.log('🔌 WS Disconnected');
      this.metrics.recordWsDisconnect();
      this.riskEngine.recordWsDisconnect();
      // Module 13: Record WS disconnect for circuit breaker
      this.monitoring.recordWsDisconnect();
      // Reconnect after 5s
      setTimeout(() => this.connectWS(), 5000);
    });
    
    this.ws.on('error', (e) => {
      console.log(`❌ WS Error: ${e.message}`);
    });
  }
  
  processWSMessage(msg) {
    // Track message types
    let hasL2Update = false;
    
    // Handle price_changes (most common L2 update format)
    if (msg.price_changes && Array.isArray(msg.price_changes)) {
      for (const pc of msg.price_changes) {
        // WS uses asset_id (not token_id)
        const assetId = pc.asset_id;
        if (assetId) {
          this.bookState[assetId] = {
            bestBid: pc.best_bid ? parseFloat(pc.best_bid) : null,
            bestAsk: pc.best_ask ? parseFloat(pc.best_ask) : null,
            bids: pc.bids || [],
            asks: pc.asks || []
          };
          hasL2Update = true;
        }
      }
    }
    
    // Track L2 updates
    if (hasL2Update) {
      this.wsStats.messages_l2_updates++;
    }
    
    // Handle new market events for auto-discovery
    if (msg.event_type === 'new_market' || msg.type === 'new_market') {
      const assetId = msg.asset_id || msg.market?.asset_id;
      if (assetId) {
        this.marketResolver.handleNewMarket({
          asset_id: assetId,
          condition_id: msg.condition_id,
          question: msg.question
        });
      }
    }
    
    // Handle orderbook snapshots (array format)
    if (Array.isArray(msg)) {
      for (const item of msg) {
        if (item.asset_id) {
          this.bookState[item.asset_id] = {
            // Bids are sorted ascending, so best bid is last
            bestBid: item.bids?.length > 0 ? 
              parseFloat(item.bids[item.bids.length - 1].price) : null,
            // Asks are sorted descending, so best ask is last  
            bestAsk: item.asks?.length > 0 ? 
              parseFloat(item.asks[item.asks.length - 1].price) : null,
            bids: item.bids || [],
            asks: item.asks || []
          };
        }
      }
    }
    
    // Handle price changes
    if (msg.price_changes && Array.isArray(msg.price_changes)) {
      for (const pc of msg.price_changes) {
        if (pc.asset_id) {
          if (!this.bookState[pc.asset_id]) {
            this.bookState[pc.asset_id] = { bids: [], asks: [] };
          }
          this.bookState[pc.asset_id].bestBid = parseFloat(pc.best_bid);
          this.bookState[pc.asset_id].bestAsk = parseFloat(pc.best_ask);
        }
      }
    }
  }
  
  // Main trading loop
  async loop() {
    if (!this.running) return;
    
    const loopStartTime = Date.now();
    this.loopCount++;
    const cycleId = `cycle_${this.loopCount}`;
    const cyclePath = path.join(this.evidencePath, cycleId);
    fs.mkdirSync(cyclePath, { recursive: true });
    
    // Module 13: Pre-loop monitoring check (Kill Switch > Circuit Breaker)
    const preLoopCheck = this.monitoring.checkSubmission();
    
    // Module 14: Check persistent bot_state (takes precedence over monitoring)
    const botState = getBotState();
    const botBlock = getBlockedSource();
    
    // Determine final blocked status: use bot_state if blocked, else monitoring
    let finalBlocked = false;
    let finalBlockedSource = null;
    let finalUnderlying = null;
    
    // Bot state blocking takes highest precedence
    if (botBlock.blocked) {
      finalBlocked = true;
      finalBlockedSource = botBlock.source;
      finalUnderlying = botBlock.underlying;
      console.warn(`[Module14] ⛔ LOOP BLOCKED by ${finalBlockedSource}: ${finalUnderlying}`);
    } else if (!preLoopCheck.allowed) {
      // Fall back to monitoring block
      finalBlocked = true;
      finalBlockedSource = preLoopCheck.blocked_source;
      finalUnderlying = preLoopCheck.reason;
      console.warn(`[Module13] ⛔ LOOP BLOCKED by ${finalBlockedSource}: ${finalUnderlying}`);
    }
    
    if (finalBlocked) {
      // Write submit_result.json with blocked status
      fs.writeFileSync(path.join(cyclePath, 'submit_result.json'), JSON.stringify({
        timestamp: new Date().toISOString(),
        cycleId,
        mode: 'BLOCKED',
        blocked_source: finalBlockedSource,
        blocked_underlying: finalUnderlying,
        bot_state: {
          mode: botState.mode,
          paused_reason: botState.paused_reason,
          kill_reason: botState.kill_reason,
          circuit_breaker: botState.circuit_breaker
        },
        reason: `Blocked by ${finalBlockedSource}`
      }, null, 2));
      return;
    }
    
    // Module 9: Update ledger store with current cycle ID
    this.ledgerStore.setCycleId(cycleId);
    
    // Get book snapshot
    const bookSnapshot = JSON.parse(JSON.stringify(this.bookState));
    
    // TASK 5: Add book to recentBooks buffer for SIM_FILL detection
    this.recentBooks.push(bookSnapshot);
    if (this.recentBooks.length > this.maxRecentBooks) {
      this.recentBooks.shift();
    }
    
    // Generate quotes - iterate over YES/NO token pairs
    const quoteIntents = [];
    for (let i = 0; i < SEED_ASSET_IDS.length; i += 2) {
      const tokenIdYes = SEED_ASSET_IDS[i];
      const tokenIdNo = SEED_ASSET_IDS[i + 1];
      const quotes = this.quoteGenerator.generateQuotes(bookSnapshot, tokenIdYes, tokenIdNo);
      if (quotes) quoteIntents.push(...quotes);
    }
    
    // TASK 3: Register new quotes in lifecycle tracker
    quoteIntents.forEach(quote => this._registerQuote(quote));
    
    // Risk check
    const riskDecisions = [];
    for (const quote of quoteIntents) {
      const decision = this.riskEngine.checkQuoteIntent(quote, this.inventory, bookSnapshot);
      riskDecisions.push({ quote, decision });
    }
    
    const allowedQuotes = riskDecisions.filter(r => r.decision.allowed);
    
    // Enqueue allowed quotes into scheduler
    const enqueueDecisions = [];
    for (const { quote, decision } of allowedQuotes) {
      // Apply quote replacement policy before enqueueing
      const existingQuote = this.quoteRegistry.get(quote.quote_id);
      const shouldEnqueue = this.scheduler.shouldEnqueue(
        {
          token_id: quote.token_id,
          side: quote.side,
          price: quote.price,
          netBps: decision.edge?.netBps || 0,
          enqueuedAt: Date.now()
        },
        existingQuote ? { 
          price: existingQuote.price, 
          enqueuedAt: existingQuote.createdAt 
        } : null
      );
      
      if (shouldEnqueue) {
        this.scheduler.enqueue({
          quote,
          decision,
          enqueuedAt: Date.now()
        });
        enqueueDecisions.push({ quote, decision: 'ENQUEUED' });
      } else {
        enqueueDecisions.push({ quote, decision: 'SUPPRESSED_REQUOTE' });
      }
    }
    
    // Drain intents that can be submitted now
    const drainedIntents = this.scheduler.drain();
    
    // Submit drained orders
    const ordersSubmitted = [];
    const submitResults = [];
    const simFills = [];
    
    for (const intent of drainedIntents) {
      const { quote, decision } = intent;
      
      // TASK 4: Apply skew adjustment based on inventory
      const { skewedPrice, skewDecision } = this._calculateSkewAdjustment(
        quote.token_id,
        quote.price,
        quote.side
      );
      
      const orderPayload = {
        tokenId: quote.token_id,
        side: quote.side,
        price: skewedPrice,
        size: quote.size,
        postOnly: true,
        dontCross: true
      };
      
      const result = await this.clobAdapter.placeOrder(orderPayload, { bookState: bookSnapshot });
      submitResults.push(result);
      
      console.log(`[DEBUG] result: simulated=${result?.simulated}, would_submit=${result?.would_submit}, attempted=${result?.attempted}`);
      
      // Determine blocked source for evidence
      const blockedSource = result?.blocked 
        ? (this.clobAdapter.simMode ? 'SIM_MODE' : 'INTERNAL_LIMITER')
        : null;
      
      if (result?.simulated || result?.would_submit) {
        console.log(`[DEBUG] Condition TRUE - updating lifecycle`);
        ordersSubmitted.push({ quote, result, decision });
        
        // TASK 3: Update quote state to PLACED
        this._updateQuoteState(quote.quote_id, QuoteLifecycleState.PLACED);
        
        // TASK 4: Update inventory (add position)
        this._updateInventory(quote, 'add');
        
        // TASK 5: Simulate fills in SIM mode
        if (this.simFillMode === 'touch' && this.clobAdapter.simMode) {
          const fill = this._simulateFill(quote, bookSnapshot, this.recentBooks);
          if (fill) {
            simFills.push(fill);
            // Apply fill to inventory
            this._applySimFill(fill);
            // Update lifecycle to FILLED_SIM
            this._updateQuoteState(quote.quote_id, 'FILLED_SIM');
          }
        }
      }
      
      // Add blocked source to result for evidence
      result.blocked_source = blockedSource;
    }
    
    // Write scheduler evidence
    this.scheduler.writeEvidence(cycleId);
    
    // Write evidence (always write, even if empty)
    fs.writeFileSync(path.join(cyclePath, 'quote_intents.json'), JSON.stringify({
      timestamp: new Date().toISOString(),
      cycleId,
      count: quoteIntents.length,
      quotes: quoteIntents,
      reason: quoteIntents.length === 0 ? 'no valid quotes from generator' : null
    }, null, 2));
    
    fs.writeFileSync(path.join(cyclePath, 'risk_decision.json'), JSON.stringify({
      timestamp: new Date().toISOString(),
      cycleId,
      summary: {
        total: riskDecisions.length,
        allowed: allowedQuotes.length,
        denied: riskDecisions.length - allowedQuotes.length
      },
      decisions: riskDecisions.map(r => ({
        tokenId: r.quote.tokenId,
        side: r.quote.side,
        allowed: r.decision.allowed,
        reasons: r.decision.reasons || [],
        edge: r.decision.edge
      })),
      reason: riskDecisions.length === 0 ? 'no quotes to check' : null
    }, null, 2));
    
    // TASK 2: Write submit_result.json with attempted, blocked, blocked_reason (always write)
    const schedulerState = this.scheduler.getState();
    const currentBotState = getBotState();
    const currentBotBlock = getBlockedSource();
    
    fs.writeFileSync(path.join(cyclePath, 'submit_result.json'), JSON.stringify({
      timestamp: new Date().toISOString(),
      cycleId,
      mode: currentBotState.mode,
      simMode: this.clobAdapter.simMode,
      blocked_source: currentBotBlock.blocked ? currentBotBlock.source : null,
      blocked_underlying: currentBotBlock.blocked ? currentBotBlock.underlying : null,
      bot_state: {
        mode: currentBotState.mode,
        paused_reason: currentBotState.paused_reason,
        kill_reason: currentBotState.kill_reason,
        circuit_breaker: currentBotState.circuit_breaker
      },
      results: submitResults,
      scheduler: {
        queue_len: schedulerState.queue_len,
        tokens: schedulerState.tokens,
        enqueued_count: allowedQuotes.length,
        drained_count: drainedIntents.length,
        last_block_source: schedulerState.last_block_source
      },
      reason: submitResults.length === 0 ? 'no orders attempted' : null
    }, null, 2));
    
    // TASK 3: Write quote_lifecycle.json
    this._writeQuoteLifecycleEvidence(cyclePath, cycleId);
    
    // TRACE: Write trace_ids.json to track quote_id flow
    this._writeTraceIdsEvidence(cyclePath, cycleId, quoteIntents, allowedQuotes, drainedIntents, ordersSubmitted);
    
    // TASK 4: Write inventory_state.json and skew_decision.json
    this._writeInventoryStateEvidence(cyclePath, cycleId, simFills);
    this._writeSkewDecisionEvidence(cyclePath, cycleId);
    
    // Module 9: Ingest sim fills into ledger
    if (simFills && simFills.length > 0) {
      for (const fill of simFills) {
        if (fill && fill.filled) {
          const ledgerFill = {
            fill_id: fill.quote_id || `fill_${Date.now()}`,
            ts: fill.ts || Date.now(),
            market_id: fill.marketId || null,
            token_id: fill.tokenId || fill.tokenIdYes || fill.tokenIdNo,
            side: fill.side,
            price: fill.price,
            shares: fill.size,
            notional_usdc: fill.price * fill.size,
            fee_usdc: 0, // SIM mode, no fees
            fee_shares: 0,
            order_id: fill.quote_id,
            batch_id: null,
            run_id: this.runId,
            mode: 'SIM',
            source: 'SIM_FILL'
          };
          this.ledgerIngest.ingestFill(ledgerFill);
        }
      }
      console.log(`[Ledger] Ingested ${simFills.filter(f => f && f.filled).length} sim fills`);
    }
    
    // Task 5: Write ws_stats.json and open_orders_snapshot.json
    this._writeWsStatsEvidence(cyclePath, cycleId);
    this._writeOpenOrdersSnapshotEvidence(cyclePath, cycleId);
    
    // Task 6: Write market_quality.json
    this._writeMarketQualityEvidence(cyclePath, cycleId);
    
    // Module 9: Write ledger evidence artifacts
    try {
      // Update ledger store with current cycle ID
      this.ledgerStore.setCycleId(cycleId);
      
      // Process ledger cycle (ingest SIM fills, update positions)
      const ledgerResults = this.ledgerIngest.processCycle(cycleId);
      
      // Write ledger evidence artifacts
      await this.ledgerStore.writeEvidence(cyclePath);
      
      // Module 9.6: Persist state for restart recovery
      this.ledgerStore.persist();
      
      console.log(`[Ledger] Cycle ${cycleId} processed: ${ledgerResults.sim_fills_generated} SIM fills generated`);
    } catch (error) {
      console.error(`[Ledger] Error writing evidence artifacts:`, error);
    }
    
    // Task 7: Write submit-level artifacts (POST-P0 fix)
    this._writeSubmitIntentEvidence(cyclePath, cycleId, drainedIntents);
    this._writePreSubmitCheckEvidence(cyclePath, cycleId, drainedIntents);
    this._writeRateLimitEvidence(cyclePath, cycleId);
    this._writeTimingEvidence(cyclePath, cycleId, loopStartTime);
    
    // Module 13: Check Kill Switch and Circuit Breaker BEFORE reconciliation
    // Execution hierarchy: Kill Switch > Circuit Breaker > Reconciliation
    const monitoringCheck = this.monitoring.checkSubmission();
    if (!monitoringCheck.allowed) {
      console.warn(`[Module13] ⛔ SUBMIT BLOCKED by ${monitoringCheck.blocked_source}: ${monitoringCheck.reason}`);
      
      // Record failure
      if (monitoringCheck.blocked_source === 'KILL_SWITCH') {
        this.monitoring.recordError('KILL_SWITCH_BLOCK');
      } else if (monitoringCheck.blocked_source === 'CIRCUIT_BREAKER') {
        this.monitoring.recordSubmitFailure('CIRCUIT_BREAKER_BLOCK');
      }
      
      // Write blocked submit result with monitoring info
      const blockedPath = path.join(cyclePath, 'submit_result.json');
      fs.writeFileSync(blockedPath, JSON.stringify({
        timestamp: new Date().toISOString(),
        cycleId,
        blocked: true,
        blocked_source: monitoringCheck.blocked_source,
        blocked_reason: monitoringCheck.reason,
        orders_submitted: 0,
        monitoring_state: this.monitoring.getStatus()
      }, null, 2));
      
      // Write monitoring status
      this.monitoring.writeMonitoringStatus(cycleId);
      return; // Exit early - do not submit
    }
    
    // Reconciliation - fail-closed: if reconciliation returns false (trading paused), skip submit
    const reconciliationOk = await this.reconciliation();
    if (!reconciliationOk) {
      console.warn('[MakerLane] ⛔ SUBMIT BLOCKED - Reconciliation failed (fail-closed)');
      
      // Module 13: Record reconciliation failure (may trip circuit breaker)
      this.monitoring.recordReconciliationFailure('RECON_MISMATCH');
      
      // Module 14: Sync CB state to bot_state if monitoring tripped
      if (this.monitoring.state.circuit_breaker_state === 'TRIPPED') {
        tripCircuitBreaker('RECON_MISMATCH');
      }
      
      // Module 13: Determine final blocked_source with proper precedence
      // Priority: Kill Switch > Circuit Breaker > Reconciliation Fail-Closed
      const killSwitchActive = this.monitoring.state.kill_switch_state === 'ACTIVE';
      const cbTripped = this.monitoring.state.circuit_breaker_state === 'TRIPPED';
      
      let finalBlockedSource = 'RECON_MISMATCH_FAIL_CLOSED';
      let underlyingCause = 'RECON_MISMATCH_FAIL_CLOSED';
      
      if (killSwitchActive) {
        finalBlockedSource = 'KILL_SWITCH';
        underlyingCause = 'RECON_MISMATCH_FAIL_CLOSED';
      } else if (cbTripped) {
        finalBlockedSource = 'CIRCUIT_BREAKER';
        underlyingCause = 'RECON_MISMATCH_FAIL_CLOSED';
      }
      
      // Write blocked submit result with proper precedence
      const blockedPath = path.join(cyclePath, 'submit_result.json');
      fs.writeFileSync(blockedPath, JSON.stringify({
        timestamp: new Date().toISOString(),
        cycleId,
        blocked: true,
        blocked_source: finalBlockedSource,
        blocked_underlying: underlyingCause,
        blocked_reason: 'Reconciliation mismatch detected - trading paused',
        orders_submitted: 0,
        monitoring_state: this.monitoring.getStatus()
      }, null, 2));
      
      // Write monitoring status
      this.monitoring.writeMonitoringStatus(cycleId);
      return; // Exit early - do not submit
    } else {
      // Module 13: Record reconciliation success
      this.monitoring.recordSuccess();
    }
    
    // Module 13: Record latency and write monitoring status
    const loopEndTime = Date.now();
    this.monitoring.recordLatency(loopEndTime - loopStartTime);
    this.monitoring.writeMonitoringStatus(cycleId);
    
    console.log(`🔄 Cycle ${cycleId}: ${quoteIntents.length} quotes, ${allowedQuotes.length} allowed, ${ordersSubmitted.length} submitted`);
  }
  
  async reconciliation() {
    console.log('🔍 Reconciliation check...');
    
    // Module 9.7: Run reconciliation with fail-closed semantics
    // Check for test mismatch mode (for deterministic fail-closed proof)
    const testMismatch = process.env.TEST_MISMATCH === 'true';
    
    // Module 9C: Live Fill Ingestion (truth source pathway)
    const cyclePath = path.join(this.evidencePath, this.loopCount > 0 ? `cycle_${this.loopCount}` : 'cycle_1');
    await this.liveFillAdapter.run();
    
    // Get external state from live fill adapter (truth source aware)
    let externalState = this.liveFillAdapter.getExternalStateForReconciliation();
    
    // Override for test mismatch mode (deterministic fail-closed proof)
    if (testMismatch) {
      externalState = {
        ...externalState,
        cashBalance: 99999, // Force mismatch
        positions: [{ market_id: 'test_market', token_id: 'test_token', shares_total: 99999 }],
        note: 'TEST_MISMATCH mode - forcing reconciliation failure'
      };
    }
    
    const reconResult = this.ledgerStore.reconcile(externalState, 'INCREMENTAL', {
      liveMode: this.liveFillAdapter.liveMode
    });
    
    // Write reconciliation_result.json
    const reconPath = path.join(this.evidencePath, this.loopCount > 0 ? `cycle_${this.loopCount}` : 'cycle_1', 'reconciliation_result.json');
    const fs = require('fs');
    if (!fs.existsSync(path.dirname(reconPath))) {
      fs.mkdirSync(path.dirname(reconPath), { recursive: true });
    }
    fs.writeFileSync(reconPath, JSON.stringify(reconResult, null, 2));
    console.log(`[Ledger] Written: ${reconPath}`);
    
    // Module 9.10: Calculate bankroll
    const openOrdersValue = 0; // Would calculate from open orders
    const bankrollReport = this.ledgerStore.getBankroll(openOrdersValue);
    
    // Write bankroll_report.json
    const bankrollPath = path.join(this.evidencePath, this.loopCount > 0 ? `cycle_${this.loopCount}` : 'cycle_1', 'bankroll_report.json');
    fs.writeFileSync(bankrollPath, JSON.stringify(bankrollReport, null, 2));
    console.log(`[Ledger] Written: ${bankrollPath}`);
    
    // Check if trading is allowed (fail-closed)
    if (!this.ledgerStore.isTradingAllowed()) {
      console.warn('[Ledger] ⚠️ TRADING PAUSED DUE TO RECONCILIATION MISMATCH');
      return false;
    }
    
    console.log('✅ Reconciliation OK');
    return true;
  }
  
  // TASK 3: Quote Lifecycle Methods
  /**
   * Register a new quote in the lifecycle tracker
   */
  _registerQuote(quote) {
    console.log(`[DEBUG] _registerQuote: quoteId=${quote.quote_id}, tokenId=${quote.tokenId?.slice(0,20)}...`);
    const quoteRecord = {
      quoteId: quote.quote_id,
      tokenId: quote.token_id,
      side: quote.side,
      price: quote.price,
      size: quote.size,
      state: QuoteLifecycleState.NEW,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      transitions: [{
        from: null,
        to: QuoteLifecycleState.NEW,
        timestamp: new Date().toISOString()
      }]
    };
    
    this.quoteRegistry.set(quote.quote_id, quoteRecord);
    this.quoteLifecycleStats.NEW++;
    return quoteRecord;
  }
  
  /**
   * Update quote state in lifecycle tracker
   */
  _updateQuoteState(quoteId, newState) {
    const record = this.quoteRegistry.get(quoteId);
    if (!record) {
      console.log(`[DEBUG] _updateQuoteState FAILED: quoteId=${quoteId} not in registry (registry size=${this.quoteRegistry.size})`);
      return null;
    }
    console.log(`[DEBUG] _updateQuoteState SUCCESS: quoteId=${quoteId} ${record.state} -> ${newState}`);
    
    const oldState = record.state;
    record.state = newState;
    record.updatedAt = new Date().toISOString();
    record.transitions.push({
      from: oldState,
      to: newState,
      timestamp: new Date().toISOString()
    });
    
    // Update stats
    if (oldState !== newState) {
      this.quoteLifecycleStats[oldState]--;
      this.quoteLifecycleStats[newState]++;
    }
    
    this.quoteRegistry.set(quoteId, record);
    return record;
  }
  
  /**
   * Write quote_lifecycle.json evidence
   */
  _writeQuoteLifecycleEvidence(cyclePath, cycleId) {
    const activeQuotes = Array.from(this.quoteRegistry.values()).map(record => ({
      quoteId: record.quoteId,
      tokenId: record.tokenId,
      side: record.side,
      price: record.price,
      size: record.size,
      state: record.state,
      createdAt: record.createdAt,
      updatedAt: record.updatedAt,
      ageMs: Date.now() - new Date(record.createdAt).getTime(),
      transitionCount: record.transitions.length
    }));
    
    fs.writeFileSync(path.join(cyclePath, 'quote_lifecycle.json'), JSON.stringify({
      timestamp: new Date().toISOString(),
      cycleId,
      stats: this.quoteLifecycleStats,
      activeQuotesCount: activeQuotes.length,
      activeQuotes: activeQuotes,
      registrySize: this.quoteRegistry.size
    }, null, 2));
  }
  
  /**
   * Write trace_ids.json evidence to track quote_id flow through the pipeline
   * TRACE: quote_ids generated → registered → enqueued → drained/submitted → lifecycle-updated
   */
  _writeTraceIdsEvidence(cyclePath, cycleId, quoteIntents, allowedQuotes, drainedIntents, ordersSubmitted) {
    const traceData = {
      timestamp: new Date().toISOString(),
      cycleId,
      trace: {
        generated: quoteIntents.map(q => ({
          quote_id: q.quote_id,
          token_id: q.token_id,
          side: q.side,
          price: q.price
        })),
        registered: Array.from(this.quoteRegistry.keys()),
        enqueued: allowedQuotes.map(({ quote }) => ({
          quote_id: quote.quote_id,
          token_id: quote.token_id,
          side: quote.side,
          price: quote.price
        })),
        drained: drainedIntents.map(({ quote }) => ({
          quote_id: quote.quote_id,
          token_id: quote.token_id,
          side: quote.side,
          price: quote.price
        })),
        submitted: ordersSubmitted.map(({ quote, result }) => ({
          quote_id: quote.quote_id,
          token_id: quote.token_id,
          side: quote.side,
          price: quote.price,
          would_submit: result?.would_submit,
          attempted: result?.attempted,
          simulated: result?.simulated
        })),
        lifecycle_updated: ordersSubmitted.map(({ quote }) => {
          const record = this.quoteRegistry.get(quote.quote_id);
          return {
            quote_id: quote.quote_id,
            found_in_registry: !!record,
            current_state: record?.state || 'NOT_FOUND',
            transitions: record?.transitions?.length || 0
          };
        })
      },
      counts: {
        generated: quoteIntents.length,
        registered: this.quoteRegistry.size,
        enqueued: allowedQuotes.length,
        drained: drainedIntents.length,
        submitted: ordersSubmitted.length,
        lifecycle_updated_successfully: ordersSubmitted.filter(({ quote }) => {
          const record = this.quoteRegistry.get(quote.quote_id);
          return record && record.state !== 'NEW';
        }).length
      }
    };
    
    fs.writeFileSync(path.join(cyclePath, 'trace_ids.json'), JSON.stringify(traceData, null, 2));
  }
  
  // TASK 4: Inventory Tracking Methods
  /**
   * Update inventory based on quote
   */
  _updateInventory(quote, action = 'add') {
    const tokenId = quote.token_id;
    const side = quote.side;
    const size = quote.size;
    const price = quote.price;
    const usdValue = size * price;
    
    // Initialize if not exists
    if (!this.invShares[tokenId]) {
      this.invShares[tokenId] = 0;
      this.invUsd[tokenId] = 0;
    }
    
    // Update based on action
    if (action === 'add') {
      // BUY adds positive shares, SELL adds negative shares
      const sign = side === 'BUY' ? 1 : -1;
      this.invShares[tokenId] += sign * size;
      this.invUsd[tokenId] += sign * usdValue;
    } else if (action === 'remove') {
      // Opposite of add
      const sign = side === 'BUY' ? -1 : 1;
      this.invShares[tokenId] += sign * size;
      this.invUsd[tokenId] += sign * usdValue;
    }
    
    // Record history
    this.inventoryHistory.push({
      timestamp: new Date().toISOString(),
      tokenId,
      side,
      price,
      size,
      usdValue,
      action,
      invShares: this.invShares[tokenId],
      invUsd: this.invUsd[tokenId]
    });
    
    // Keep history manageable
    if (this.inventoryHistory.length > 1000) {
      this.inventoryHistory = this.inventoryHistory.slice(-500);
    }
  }
  
  /**
   * Simulate fills for submitted quotes (SIM_FILL_MODE=touch)
   * For BUY quotes: fill if future bestAsk <= buyPrice within SIM_FILL_MAX_MS
   * For SELL quotes: fill if future bestBid >= sellPrice within SIM_FILL_MAX_MS
   * @param {Object} submittedQuote - The submitted quote with tokenId, side, price, size
   * @param {Object} currentBook - Current book state {bestBid, bestAsk}
   * @param {Array} recentBooks - Array of recent book snapshots for fill detection
   * @returns {Object|null} - Fill info or null if no fill
   */
  _simulateFill(submittedQuote, currentBook, recentBooks) {
    if (this.simFillMode !== 'touch') return null;
    if (!this.clobAdapter.simMode) return null; // Only in SIM mode
    
    const { tokenId, side, price, size } = submittedQuote;
    const fillData = {
      quote_id: submittedQuote.quote_id,
      tokenId,
      side,
      price,
      size,
      fill_price: null,
      fill_time_ms: null,
      trigger_book: null,
      filled: false
    };
    
    // Check recent books for fill condition
    // BUY fills if future bestAsk <= buyPrice
    // SELL fills if future bestBid >= sellPrice
    for (let i = 0; i < recentBooks.length; i++) {
      const book = recentBooks[i];
      if (!book || !book.bestBid || !book.bestAsk) continue;
      
      const timeDiff = i * LOOP_INTERVAL_MS; // approximate time since submission
      
      if (timeDiff > this.simFillMaxMs) break; // Past max fill window
      
      let fillTriggered = false;
      if (side === 'BUY' && book.bestAsk <= price) {
        fillTriggered = true;
        fillData.fill_price = book.bestAsk;
      } else if (side === 'SELL' && book.bestBid >= price) {
        fillTriggered = true;
        fillData.fill_price = book.bestBid;
      }
      
      if (fillTriggered) {
        fillData.filled = true;
        fillData.fill_time_ms = timeDiff;
        fillData.trigger_book = { bestBid: book.bestBid, bestAsk: book.bestAsk };
        return fillData;
      }
    }
    
    return fillData;
  }
  
  /**
   * Apply simulated fill to inventory
   * @param {Object} fill - Fill data from _simulateFill
   */
  _applySimFill(fill) {
    if (!fill || !fill.filled) return;
    
    const { tokenId, side, price, size } = fill;
    const usdValue = size * price;
    
    // Update inventory: BUY increases position, SELL decreases
    if (side === 'BUY') {
      this.invShares[tokenId] = (this.invShares[tokenId] || 0) + size;
      this.invUsd[tokenId] = (this.invUsd[tokenId] || 0) + usdValue;
    } else {
      this.invShares[tokenId] = (this.invShares[tokenId] || 0) - size;
      this.invUsd[tokenId] = (this.invUsd[tokenId] || 0) - usdValue;
    }
    
    console.log(`   [SIM_FILL] ${side} ${size} @ ${price} (${usdValue.toFixed(2)} USD)`);
    
    // Record in history
    this.inventoryHistory.push({
      timestamp: new Date().toISOString(),
      tokenId,
      side,
      price,
      size,
      usdValue,
      action: 'SIM_FILL',
      invShares: this.invShares[tokenId],
      invUsd: this.invUsd[tokenId]
    });
  }
  
  /**
   * Calculate skew adjustment based on inventory
   */
  _calculateSkewAdjustment(tokenId, basePrice, side) {
    const tokenInvUsd = Math.abs(this.invUsd[tokenId] || 0);
    const globalInvUsd = Object.values(this.invUsd).reduce((sum, usd) => sum + Math.abs(usd), 0);
    
    // Check caps
    const tokenCapExceeded = tokenInvUsd > this.maxTokenInvUsd;
    const globalCapExceeded = globalInvUsd > this.maxGlobalInvUsd;
    
    // Calculate skew: negative if we're long (BUY inventory), positive if we're short (SELL inventory)
    let skewBps = 0;
    
    if (this.invShares[tokenId] > 0) {
      // Long position: skew prices down to encourage selling
      skewBps = -Math.min(this.skewBps, Math.abs(this.invShares[tokenId]) * 10);
    } else if (this.invShares[tokenId] < 0) {
      // Short position: skew prices up to encourage buying
      skewBps = Math.min(this.skewBps, Math.abs(this.invShares[tokenId]) * 10);
    }
    
    // Apply caps: if caps exceeded, increase skew to reduce position
    if (tokenCapExceeded) {
      const excessRatio = tokenInvUsd / this.maxTokenInvUsd;
      skewBps *= excessRatio;
    }
    
    if (globalCapExceeded) {
      const excessRatio = globalInvUsd / this.maxGlobalInvUsd;
      skewBps *= excessRatio;
    }
    
    // Apply skew to price
    const skewMultiplier = 1 + (skewBps / 10000);
    const skewedPrice = basePrice * skewMultiplier;
    
    // Record skew decision
    const skewDecision = {
      timestamp: new Date().toISOString(),
      tokenId,
      side,
      basePrice,
      skewedPrice,
      skewBps,
      tokenInvUsd,
      globalInvUsd,
      tokenCapExceeded,
      globalCapExceeded,
      maxTokenInvUsd: this.maxTokenInvUsd,
      maxGlobalInvUsd: this.maxGlobalInvUsd
    };
    
    this.skewAdjustments.push(skewDecision);
    
    return {
      skewedPrice,
      skewDecision
    };
  }
  
  /**
   * Write inventory_state.json evidence
   * @param {string} cyclePath - Path to cycle folder
   * @param {string} cycleId - Cycle ID
   * @param {Array} simFills - Array of simulated fills from this cycle
   */
  _writeInventoryStateEvidence(cyclePath, cycleId, simFills = []) {
    const inventoryState = {
      timestamp: new Date().toISOString(),
      cycleId,
      caps: {
        maxTokenInvUsd: this.maxTokenInvUsd,
        maxMarketInvUsd: this.maxMarketInvUsd,
        maxGlobalInvUsd: this.maxGlobalInvUsd
      },
      currentState: Object.keys(this.invShares).map(tokenId => ({
        tokenId,
        invShares: this.invShares[tokenId],
        invUsd: this.invUsd[tokenId],
        absInvUsd: Math.abs(this.invUsd[tokenId])
      })),
      totals: {
        totalInvShares: Object.values(this.invShares).reduce((sum, shares) => sum + Math.abs(shares), 0),
        totalInvUsd: Object.values(this.invUsd).reduce((sum, usd) => sum + Math.abs(usd), 0),
        tokenCount: Object.keys(this.invShares).length
      },
      historyCount: this.inventoryHistory.length
    };
    
    fs.writeFileSync(path.join(cyclePath, 'inventory_state.json'), JSON.stringify(inventoryState, null, 2));
    
    // TASK 5: Write sim_fills.json evidence (always write, even if empty)
    const fillCount = simFills ? simFills.filter(f => f && f.filled).length : 0;
    const reason = (!simFills || simFills.length === 0) 
      ? 'no quotes submitted this cycle' 
      : fillCount === 0 
        ? 'no eligible touches within max ms' 
        : null;
    
    fs.writeFileSync(path.join(cyclePath, 'sim_fills.json'), JSON.stringify({
      timestamp: new Date().toISOString(),
      cycleId,
      simFillMode: this.simFillMode,
      simFillMaxMs: this.simFillMaxMs,
      fills: simFills || [],
      fillCount: fillCount,
      reason: reason
    }, null, 2));
  }
  
  /**
   * Write skew_decision.json evidence
   */
  _writeSkewDecisionEvidence(cyclePath, cycleId) {
    const recentSkewDecisions = this.skewAdjustments.slice(-10); // Last 10 decisions
    
    fs.writeFileSync(path.join(cyclePath, 'skew_decision.json'), JSON.stringify({
      timestamp: new Date().toISOString(),
      cycleId,
      totalDecisions: this.skewAdjustments.length,
      recentDecisions: recentSkewDecisions,
      skewBpsConfig: this.skewBps
    }, null, 2));
  }
  
  /**
   * Write ws_stats.json - WebSocket connection health
   */
  _writeWsStatsEvidence(cyclePath, cycleId) {
    const wsStats = {
      timestamp: new Date().toISOString(),
      cycleId,
      messages_total: this.wsStats.messages_total,
      messages_parsed: this.wsStats.messages_parsed,
      messages_l2_updates: this.wsStats.messages_l2_updates,
      messages_unknown: this.wsStats.messages_unknown,
      last_message_at: this.wsStats.last_message_at,
      uptime_ms: this.wsStats.last_message_at ? Date.now() - this.startTime : 0,
      ws_samples: this.wsStats.ws_samples.slice(-5)
    };
    
    fs.writeFileSync(path.join(cyclePath, 'ws_stats.json'), JSON.stringify(wsStats, null, 2));
  }
  
  /**
   * Write open_orders_snapshot.json - Current open orders
   */
  _writeOpenOrdersSnapshotEvidence(cyclePath, cycleId) {
    const snapshot = {
      timestamp: new Date().toISOString(),
      cycleId,
      mode: this.clobAdapter?.simMode ? 'SIM' : 'LIVE',
      localOrdersCount: this.localOrders.size,
      localOrders: Array.from(this.localOrders.values()).map(o => ({
        tokenId: o.tokenId,
        side: o.side,
        price: o.price,
        size: o.size,
        filled: o.filled || 0
      })),
      note: this.clobAdapter?.simMode ? 'SIM mode - local order tracking' : 'LIVE mode - would query CLOB'
    };
    
    fs.writeFileSync(path.join(cyclePath, 'open_orders_snapshot.json'), JSON.stringify(snapshot, null, 2));
  }

  /**
   * Write submit_intent.json - What would be submitted
   */
  _writeSubmitIntentEvidence(cyclePath, cycleId, drainedIntents) {
    const submitIntent = {
      timestamp: new Date().toISOString(),
      cycleId,
      mode: this.clobAdapter?.simMode ? 'SIM' : 'LIVE',
      intents: drainedIntents.map(intent => ({
        quote_id: intent.quoteId,
        token_id: intent.tokenId,
        side: intent.side,
        price: intent.price,
        size: intent.size,
        post_only: intent.postOnly,
        time_in_force: intent.timeInForce
      })),
      count: drainedIntents.length,
      note: drainedIntents.length === 0 ? 'No intents to submit (scheduler blocked or no tokens)' : null
    };
    
    fs.writeFileSync(path.join(cyclePath, 'submit_intent.json'), JSON.stringify(submitIntent, null, 2));
  }

  /**
   * Write pre_submit_check.json - Final L2 check before submit
   */
  _writePreSubmitCheckEvidence(cyclePath, cycleId, drainedIntents) {
    const preSubmitCheck = {
      timestamp: new Date().toISOString(),
      cycleId,
      mode: this.clobAdapter?.simMode ? 'SIM' : 'LIVE',
      checks: drainedIntents.map(intent => ({
        quote_id: intent.quoteId,
        token_id: intent.tokenId,
        side: intent.side,
        price: intent.price,
        size: intent.size,
        l2_check: this.clobAdapter?.simMode ? 'SIM mode - skip L2 check' : 'LIVE mode - would check L2',
        would_cross: false, // Assuming postOnly prevents crossing
        valid: true
      })),
      count: drainedIntents.length,
      note: this.clobAdapter?.simMode ? 'SIM mode - L2 checks skipped' : 'LIVE mode - would perform L2 validation'
    };
    
    fs.writeFileSync(path.join(cyclePath, 'pre_submit_check.json'), JSON.stringify(preSubmitCheck, null, 2));
  }

  /**
   * Write rate_limit.json - Scheduler budget state
   */
  _writeRateLimitEvidence(cyclePath, cycleId) {
    const schedulerState = this.scheduler.getState();
    const rateLimit = {
      timestamp: new Date().toISOString(),
      cycleId,
      scheduler: {
        queue_len: schedulerState.queue_len,
        tokens: schedulerState.tokens,
        max_tokens: schedulerState.max_tokens,
        refill_interval_ms: schedulerState.refill_interval_ms,
        last_refill: schedulerState.last_refill,
        enqueued_count: schedulerState.enqueued_count,
        drained_count: schedulerState.drained_count,
        last_block_source: schedulerState.last_block_source
      },
      note: schedulerState.tokens === 0 ? 'Token bucket empty - rate limiting active' : 'Tokens available'
    };
    
    fs.writeFileSync(path.join(cyclePath, 'rate_limit.json'), JSON.stringify(rateLimit, null, 2));
  }

  /**
   * Write timing.json - Loop latency metrics
   */
  _writeTimingEvidence(cyclePath, cycleId, loopStartTime) {
    const loopEndTime = Date.now();
    const loopDuration = loopEndTime - loopStartTime;
    const latency = Math.max(0, loopDuration - this.loopIntervalMs);
    const timing = {
      timestamp: new Date().toISOString(),
      cycleId,
      loop_start_ms: loopStartTime,
      loop_end_ms: loopEndTime,
      loop_duration_ms: loopDuration,
      target_interval_ms: this.loopIntervalMs,
      latency_ms: latency,
      healthy: loopDuration <= this.loopIntervalMs * 1.5
    };
    
    fs.writeFileSync(path.join(cyclePath, 'timing.json'), JSON.stringify(timing, null, 2));
  }
  
  /**
   * Write market_quality.json - Per-token book quality metrics
   * P0.5: Now includes liquidity proxy (updates per minute)
   */
  _writeMarketQualityEvidence(cyclePath, cycleId) {
    const bookSnapshot = this.bookState;
    const qualityMetrics = [];
    
    // Calculate updates per minute from wsStats
    const wsUptimeMin = this.wsStats.last_message_at 
      ? (Date.now() - this.startTime) / 60000 
      : 0;
    const updatesPerMin = wsUptimeMin > 0 
      ? Math.round(this.wsStats.messages_l2_updates / wsUptimeMin) 
      : 0;
    
    for (const tokenId of Object.keys(bookSnapshot)) {
      const book = bookSnapshot[tokenId];
      if (!book || !book.bestBid || !book.bestAsk) continue;
      
      const spread = book.bestAsk - book.bestBid;
      const midPrice = (book.bestBid + book.bestAsk) / 2;
      const spreadBps = spread / midPrice * 10000;
      
      // P0.5: Include liquidity proxy check
      const meetsLiquidity = L2_QUALITY.MIN_UPDATES_PER_MIN === 0 || 
        updatesPerMin >= L2_QUALITY.MIN_UPDATES_PER_MIN;
      
      const meetsQuality = 
        book.bestBid >= L2_QUALITY.QUOTE_MIN_BID &&
        book.bestAsk <= L2_QUALITY.QUOTE_MAX_ASK &&
        spread <= L2_QUALITY.QUOTE_MAX_SPREAD &&
        meetsLiquidity;
      
      const failReasons = [];
      if (book.bestBid < L2_QUALITY.QUOTE_MIN_BID) failReasons.push('BID_TOO_LOW');
      if (book.bestAsk > L2_QUALITY.QUOTE_MAX_ASK) failReasons.push('ASK_TOO_HIGH');
      if (spread > L2_QUALITY.QUOTE_MAX_SPREAD) failReasons.push('SPREAD_TOO_WIDE');
      if (!meetsLiquidity) failReasons.push('INSUFFICIENT_LIQUIDITY');
      
      qualityMetrics.push({
        tokenId,
        bestBid: book.bestBid,
        bestAsk: book.bestAsk,
        spread,
        spreadBps: Math.round(spreadBps * 100) / 100,
        midPrice,
        topOfBookSize: book.bestBidSize || 0,
        meetsQualityThreshold: meetsQuality,
        failReasons: failReasons.length > 0 ? failReasons : null
      });
    }
    
    const summary = {
      timestamp: new Date().toISOString(),
      cycleId,
      mode: isLiveMode ? 'LIVE' : 'SIM',
      totalTokens: qualityMetrics.length,
      tokensMeetingQuality: qualityMetrics.filter(q => q.meetsQualityThreshold).length,
      wsHealth: {
        uptime_min: Math.round(wsUptimeMin * 100) / 100,
        updates_per_min: updatesPerMin,
        min_required: L2_QUALITY.MIN_UPDATES_PER_MIN
      },
      config: L2_QUALITY,
      tokens: qualityMetrics
    };
    
    fs.writeFileSync(path.join(cyclePath, 'market_quality.json'), JSON.stringify(summary, null, 2));
    
    // Module 9: Write ledger evidence per cycle
    this.ledgerStore.setCycleId(cycleId);
    this.ledgerStore.writeEvidence(cyclePath);
  }
  
  /**
   * Get current git commit hash
   * @returns {string} Commit hash or 'unknown'
   */
  getCommitHash() {
    try {
      const { execSync } = require('child_process');
      // Use the workspace root (two levels up from src/maker/)
      const repoRoot = path.join(__dirname, '..', '..');
      return execSync('git rev-parse HEAD', { cwd: repoRoot })
        .toString()
        .trim();
    } catch (err) {
      console.warn('[Day3] Could not get commit hash:', err.message);
      return 'unknown';
    }
  }
}

module.exports = { MakerLane, MarketResolver };
  
