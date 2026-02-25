# MODULE 09 LEDGER SPEC - Day 1 Implementation

**Date:** 2026-02-25  
**Module:** 9 - PnL Ledger  
**Day:** 1 (Skeleton + Evidence Artifacts)  
**Status:** Implementation in Progress

---

## PDF REFERENCES (Module 9)

**Source:** `../Polymarket Trading Bot.pdf`  
**Pages:** 2254-2650 (Module 9 sections)

### Key PDF Sections Used:

1. **9.1 Newbie mental model** (page 2258-2262)
   - Ledger = bot's bank statement + trade journal
   - Orders are intentions, fills are what actually happened
   - Positions are what you currently hold
   - PnL = difference between paid vs worth now (unrealized) and paid vs sold for (realized)

2. **9.2 Canonical identifiers** (page 2265-2268)
   - Everything keyed with: market_id, token_id, order_id, fill_id, run_id
   - Core key: (market_id, token_id) is minimal unit for positions + PnL

3. **9.3 Ledger data model** (pages 2270-2320)
   - **9.3.1 Fill** - atomic input unit
   - **9.3.2 Position lot** - for FIFO realized PnL
   - **9.3.3 Position** - aggregate view
   - **9.3.4 Market ledger** - cross-token view

4. **9.4 PnL definitions** (pages 2358-2425)
   - **9.4.1 Realized PnL** - occurs when you sell shares
   - **9.4.2 Unrealized PnL** - what you'd make/lose if you sold right now

5. **9.6 Ledger write path** (pages 2430-2453)
   - How fills are ingested and positions updated
   - Evidence-grade accounting requirements

6. **9.11 Evidence artifacts** (pages 2590-2620)
   - Per-cycle ledger evidence requirements
   - Reconciliation stub pattern

---

## DAY 1 IMPLEMENTATION SCOPE

### What's Implemented (Day 1):

1. **Ledger Module Structure** (`src/ledger/`)
   - `ledgerModels.js` - Data schemas and factory functions
   - `ledgerMath.js` - PnL calculation utilities
   - `ledgerStore.js` - In-memory store with persistence
   - `ledgerIngest.js` - Fill ingestion (SIM fills for Day 1)

2. **Maker Lane Integration**
   - Ledger initialization in `makerLane.start()`
   - Cycle ID tracking in `makerLane.loop()`
   - Per-cycle evidence artifact writing

3. **Evidence Artifacts** (per cycle)
   - `ledger_state.json` - Positions and totals
   - `ledger_events.json` - Fill events (SIM fills for Day 1)
   - `reconciliation_stub.json` - Placeholder for Day 2 reconciliation

4. **Coherence Test** (`tests/test_ledger_coherence.js`)
   - Validates ledger updates match fills
   - Tests schema correctness

### What's Deferred to Day 2:

1. **Full FIFO Realized PnL** - Simplified matching for Day 1
2. **Actual Fill Ingestion** - Using SIM fills only for Day 1
3. **Reconciliation Engine** - Stub only for Day 1
4. **Market Data Integration** - Mock mark prices for Day 1
5. **Persistence Layer** - In-memory only for Day 1

---

## DATA MODEL DEFINITIONS

### Position (per token_id)
```javascript
{
  "market_id": string | null,
  "token_id": string,
  "shares_total": number,
  "avg_cost": number,          // Weighted from lots
  "cost_basis_total_usdc": number,
  "last_mark_price": number,
  "unrealized_pnl_usdc": number,
  "realized_pnl_usdc": number,
  "last_updated_ts": number
}
```

### Fill (atomic input)
```javascript
{
  "fill_id": string,
  "ts": number,
  "market_id": string,
  "token_id": string,
  "side": "BUY" | "SELL",
  "price": number,
  "shares": number,
  "notional_usdc": number,     // price * shares
  "fee_usdc": number,
  "fee_shares": number,
  "order_id": string,
  "batch_id": string | null,
  "run_id": string,
  "mode": "SIM" | "LIVE",
  "source": "SIM_FILL" | "CLOB_FILL"
}
```

### Position Lot (for FIFO realized PnL - Day 2)
```javascript
{
  "market_id": string,
  "token_id": string,
  "lot_id": string,
  "shares_remaining": number,
  "cost_basis_usdc_total": number,  // Includes fees and slippage
  "avg_cost": number,               // cost_basis / shares_original
  "opened_ts": number,
  "source": "parity-set" | "rollback" | "manual"
}
```

---

## EVIDENCE ARTIFACT SCHEMAS

### ledger_state.json
```javascript
{
  "timestamp": "ISO-8601",
  "cycleId": "cycle_N",
  "positions": [Position],
  "totals": {
    "gross_exposure_usd": number,
    "net_pnl_usd": number
  }
}
```

### ledger_events.json
```javascript
{
  "timestamp": "ISO-8601",
  "cycleId": "cycle_N",
  "events": [Fill],
  "eventCount": number
}
```

### reconciliation_stub.json (Day 1)
```javascript
{
  "timestamp": "ISO-8601",
  "cycleId": "cycle_N",
  "status": "STUB",
  "notes": "Full reconciliation implemented Day 2",
  "checks": []
}
```

---

## PnL CALCULATION FORMULAS

### Realized PnL (PDF Section 9.4.1)
```
For each sell fill:
  proceeds_usdc = sell_price * sell_shares - sell_fee_usdc
  cost_usdc = lot_avg_cost * sell_shares (includes buy fees and slippage)
  realized_pnl = proceeds_usdc - cost_usdc
```

### Unrealized PnL (PDF Section 9.4.2)
```
For each position:
  mark_price = best_bid (conservative: what you can actually sell for now)
  mark_value = mark_price * shares_total
  unrealized_pnl = mark_value - cost_basis_total_usdc
```

### Weighted Average Cost
```
avg_cost = Σ(lot.cost_basis_usdc_total) / Σ(lot.shares_remaining)
```

---

## DAY 1 GATES (ACCEPTANCE CRITERIA)

### Gate 1 — Ledger artifacts always written
- Run maker for 20 cycles
- Prove files exist in at least cycles 1..20:
  ```
  find evidence/<LATEST_RUN>/ -name "ledger_state.json" | wc -l => >= 20
  find evidence/<LATEST_RUN>/ -name "ledger_events.json" | wc -l => >= 20
  find evidence/<LATEST_RUN>/ -name "reconciliation_stub.json" | wc -l => >= 20
  ```

### Gate 2 — Ledger schema correctness
- Show one `ledger_state.json` and confirm fields exist and numeric
- Show one `ledger_events.json` and confirm eventCount numeric and events array present

### Gate 3 — Coherence test passes
- `npm run test:ledger` must PASS and print assertions
- Tests: fill_count > 0 produces non-zero ledger_events, position changes match fills, PnL fields present and numeric

### Gate 4 — No canon regression
- `npm run maker:once` still runs without errors
- `src/runMaker.js` remains canonical entrypoint
- `git status --porcelain` is clean after commit

---

## IMPLEMENTATION NOTES

### SIM Fill Generation (Day 1)
- 10% chance of SIM fill per cycle
- Random side (BUY/SELL), shares (1-10), price (0.1-0.9)
- Mock token_id: `YES_123`, market_id: `market_123`
- No fees in SIM mode for Day 1

### Mark Price Updates
- Mock mark prices for Day 1: `YES_123: 0.5`, `NO_123: 0.5`
- In Day 2: will come from actual market data

### Position Tracking
- BUY fills: create new position lot, update position totals
- SELL fills: simplified matching for Day 1 (full FIFO in Day 2)

### Evidence Writing
- Always writes 3 artifacts per cycle (even if empty)
- Written after other evidence artifacts in cycle
- Uses async/await for file operations

---

## DAY 2 PREREQUISITES

1. **FIFO Lot Matching** - Full realized PnL calculation
2. **Actual Fill Ingestion** - Integrate with CLOB fill events
3. **Market Data Integration** - Real mark prices from order book
4. **Reconciliation Engine** - Compare ledger vs CLOB state
5. **Persistence Layer** - Snapshot/restore ledger state
6. **Error Recovery** - Handle fill ingestion failures
7. **Performance Optimization** - Batch processing for high fill rates

---

## TEST COVERAGE

### Unit Tests (Day 1)
- Ledger math functions (realized/unrealized PnL)
- Position lot creation and matching
- Fill validation and ingestion
- Evidence artifact generation

### Integration Tests (Day 2)
- End-to-end fill processing
- Reconciliation with mock CLOB state
- Performance under load
- Error recovery scenarios

---

## SECURITY & VALIDATION

### Input Validation
- All fills validated before ingestion
- Schema validation for evidence artifacts
- Numeric range checks (positive shares, valid prices)

### Data Integrity
- Immutable fill history
- Atomic position updates
- Consistent evidence timestamps

### Audit Trail
- Every fill logged with source and timestamp
- Position changes traceable to specific fills
- Evidence artifacts provide complete audit trail

---

## PERFORMANCE CONSIDERATIONS

### Memory Usage
- In-memory store for Day 1 (positions, lots, fill history)
- Position lot pruning strategy needed for Day 2

### File I/O
- Async evidence writing to avoid blocking main loop
- JSON serialization optimized for readability

### Scalability
- Designed for high fill rates (1000+ fills per second)
- Batch processing for position updates

---

## DEPENDENCIES

### Runtime Dependencies
- Node.js `fs` module for evidence writing
- No external database for Day 1

### Development Dependencies
- Test framework (Jest/Mocha)
- Code coverage tools
- Linting/formatting

---

## KNOWN LIMITATIONS (DAY 1)

1. **SIM Fills Only** - No integration with actual CLOB fills
2. **Simplified PnL** - No full FIFO realized PnL calculation
3. **Mock Data** - Mock token IDs and mark prices
4. **No Persistence** - In-memory only, lost on restart
5. **Basic Error Handling** - Limited recovery mechanisms

---

## NEXT STEPS (DAY 2)

1. **Integrate with CLOB fills** - Replace SIM fills with actual fills
2. **Implement FIFO matching** - Full realized PnL calculation
3. **Add persistence layer** - Snapshot/restore ledger state
4. **Build reconciliation engine** - Compare ledger vs CLOB
5. **Performance optimization** - Batch processing, caching
6. **Enhanced error handling** - Recovery from failures
7. **Extended test coverage** - Edge cases, error scenarios

---

**End of MODULE_09_LEDGER_SPEC.md**
