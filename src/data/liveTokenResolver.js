/**
 * Phase 2.6: Live Token Resolver
 * Dynamically discovers active tokens - NO hardcoding
 * 
 * Discovery Priority:
 * 1. SDK market fetching
 * 2. CLOB markets endpoint
 * 3. WebSocket confirmation
 */

const fs = require('fs');
const path = require('path');

const EVIDENCE_DIR = path.join(__dirname, '..', 'evidence');

class LiveTokenResolver {
  constructor() {
    this.candidates = [];
    this.selected = [];
    this.runId = `run_${Date.now()}_resolver`;
    this.evidencePath = path.join(EVIDENCE_DIR, this.runId);
  }

  async resolve() {
    console.log('🔍 Starting Live Token Resolution...\n');
    
    // Ensure evidence directory exists
    if (!fs.existsSync(EVIDENCE_DIR)) {
      fs.mkdirSync(EVIDENCE_DIR, { recursive: true });
    }
    fs.mkdirSync(this.evidencePath, { recursive: true });

    // Step 1: Try SDK market fetching
    await this.trySdkMarkets();
    
    // Step 2: Fallback to CLOB endpoint
    if (this.candidates.length === 0) {
      await this.tryClobEndpoint();
    }

    // Step 3: Apply eligibility gates
    await this.applyEligibilityGates();

    // Write evidence
    this.writeEvidence();

    console.log(`\n📊 Resolution Complete:`);
    console.log(`   Candidates found: ${this.candidates.length}`);
    console.log(`   Eligible tokens: ${this.selected.length}`);
    
    return this.selected[0] || null;
  }

  async trySdkMarkets() {
    console.log('1️⃣ Trying SDK market fetching...');
    try {
      // Try to use @polymarket/clob-client
      const { ClobClient } = require('@polymarket/clob-client');
      const client = new ClobClient();
      
      // Get markets - this may return historical data
      const markets = await client.getMarkets({ limit: 50 });
      console.log(`   SDK returned ${markets.length} markets`);
      
      for (const market of markets) {
        if (market.tokens && market.tokens.length > 0) {
          for (const token of market.tokens) {
            this.candidates.push({
              source: 'sdk',
              question: market.question,
              conditionId: market.conditionId,
              tokenId: token.token_id,
              outcome: token.outcome,
              price: token.price,
              active: market.active,
              closed: market.closed
            });
          }
        }
      }
    } catch (e) {
      console.log(`   SDK error: ${e.message}`);
    }
  }

  async tryClobEndpoint() {
    console.log('2️⃣ Trying CLOB markets endpoint...');
    try {
      const response = await fetch('https://clob.polymarket.com/markets?limit=50');
      const markets = await response.json();
      
      console.log(`   CLOB returned ${markets.length} markets`);
      
      for (const market of markets) {
        if (market.tokens && market.tokens.length > 0) {
          for (const token of market.tokens) {
            this.candidates.push({
              source: 'clob',
              question: market.question,
              conditionId: market.condition_id,
              tokenId: token.token_id,
              outcome: token.outcome,
              price: token.price,
              active: market.active,
              closed: market.closed,
              acceptingOrders: market.accepting_orders
            });
          }
        }
      }
    } catch (e) {
      console.log(`   CLOB error: ${e.message}`);
    }
  }

  async applyEligibilityGates() {
    console.log('\n3️⃣ Applying eligibility gates...');
    
    // Gate 1: Must not be closed
    // Gate 2: Must have valid tokenId
    // Gate 3: Prefer accepting orders
    
    for (const candidate of this.candidates) {
      const gates = {
        hasValidTokenId: !!candidate.tokenId && candidate.tokenId.length > 20,
        notClosed: !candidate.closed,
        acceptingOrders: candidate.acceptingOrders !== false,
        hasOutcome: !!candidate.outcome
      };
      
      const passed = Object.values(gates).every(v => v);
      
      if (passed) {
        this.selected.push({
          ...candidate,
          gates,
          eligible: true
        });
      }
    }
    
    // Sort by preference (accepting orders first)
    this.selected.sort((a, b) => (b.acceptingOrders ? 1 : 0) - (a.acceptingOrders ? 1 : 0));
  }

  writeEvidence() {
    // Write candidates
    fs.writeFileSync(
      path.join(this.evidencePath, 'resolver_candidates.json'),
      JSON.stringify({
        runId: this.runId,
        timestamp: new Date().toISOString(),
        count: this.candidates.length,
        candidates: this.candidates.slice(0, 20) // Limit to 20 for evidence
      }, null, 2)
    );
    
    // Write selected
    fs.writeFileSync(
      path.join(this.evidencePath, 'resolver_selected.json'),
      JSON.stringify({
        runId: this.runId,
        timestamp: new Date().toISOString(),
        count: this.selected.length,
        selected: this.selected.slice(0, 10)
      }, null, 2)
    );
    
    console.log(`\n📁 Evidence written to: ${this.evidencePath}`);
  }
}

// Run if executed directly
if (require.main === const resolver = new module) {
  LiveTokenResolver();
  resolver.resolve()
    .then(best => {
      if (best) {
        console.log(`\n✅ Best token: ${best.tokenId}`);
        console.log(`   Question: ${best.question}`);
        console.log(`   Outcome: ${best.outcome}`);
      } else {
        console.log('\n❌ No eligible tokens found');
      }
    })
    .catch(console.error);
}

module.exports = { LiveTokenResolver };
