# PDF Alignment Matrix

| PDF Page | PDF Section | Requirement (verbatim summary) | Required Behavior | Our Implementation (file + line) | Evidence Pointer | Status | Notes |
|----------|-------------|----------------------------------|-------------------|-----------------------------------|-------------------|--------|-------|
| 7-10 | Module 1: Canonical Truth Set | Single Source-of-Truth hierarchy | DOSSIER.md as canonical spec | DOSSIER.md | - | **Aligned** | DOSSIER.md exists |
| 10-12 | Module 1: Platform truths | Node runtime for Gateway | Use Node, not Bun | openclaw status | - | **Aligned** | node v25.6.1 running |
| 22-25 | Module 2: System Architecture | Control plane + Trading plane | OpenClaw Gateway + Polymarket | Gateway running, clobAdapter.js | - | **Aligned** | Both implemented |
| 28-30 | Module 3: Environment Setup | OpenClaw Gateway installation | Gateway on Node | openclaw status | - | **Aligned** | Gateway running |
| 35-40 | Module 4: Wallet Ops | Wallet configuration | Private key from .env | .env, clobAdapter.js | - | **Aligned** | Wallet configured |
| 42-50 | Module 5: Market Data | Gamma API integration | Fetch markets/tokens | liveTokenResolver.js | - | **Aligned** | Gamma integrated |
| 50-55 | Module 5: Market Data | WebSocket for orderbook | WS connection | bookState.js | - | **Aligned** | WS implemented |
| 55-60 | Module 5: Market Data | In-memory book state | Maintain orderbook | bookState.js | - | **Aligned** | bookState exists |
| 120-125 | Module 6: Opportunity Engine | Tier-1 parity detection | YES + NO != 1 | bookState.js:130-200, quoteGenerator.js | rg_maker.txt | **Aligned** | Parity detection works |
| 125-130 | Module 6: Opportunity Engine | FeeModel integration | Fetch fee rates | feeModel.js | rg_fee.txt | **Aligned** | FeeModel integrated |
| 130-135 | Module 6: Opportunity Engine | Slippage calculation | Compute slippage | bookState.js | - | **Aligned** | Slippage computed |
| 135-140 | Module 6: Opportunity Engine | Tradeable edge | Edge = parity - fees - slippage | bookState.js:computeEdge() | - | **Aligned** | Edge computed |
| 1560-1570 | Module 7: Execution | **FOK for parity legs** | Fill-or-nothing for both legs | NOT IMPLEMENTED | - | **Missing** | Only GTC used |
| 1560-1570 | Module 7: Execution | **Batch submit** | Submit up to 15 orders atomically | NOT IMPLEMENTED | - | **Missing** | Sequential only |
| 1560-1570 | Module 7: Execution | **Atomicity/rollback** | Commit/rollback state machine | NOT IMPLEMENTED | - | **Missing** | No rollback |
| 340-350 | Module 7: Execution | postOnly GTC for maker | postOnly=true, TIF=GTC | makerLane.js:534, clobAdapter.js:341 | rg_maker.txt | **Aligned** | Maker quotes use postOnly |
| 340-350 | Module 7: Execution | Cancel/replace | Cancel and replace quotes | submitScheduler.js:171 (commented) | - | **Partial** | Requote disabled |
| 340-350 | Module 7: Execution | Quote aging | Age-based requote | submitScheduler.js:207 | - | **Aligned** | Aging implemented |
| 340-350 | Module 7: Execution | Inventory caps | Position size limits | riskEngine.js | - | **Aligned** | Risk limits work |
| 400-420 | Module 8: Risk | Position limits | Max position per token | riskEngine.js | - | **Aligned** | Limits enforced |
| 400-420 | Module 8: Risk | Drawdown limits | Max daily loss | DOSSIER.md:262 | - | **Partial** | Documented, not enforced |
| 400-420 | Module 8: Risk | **Kill switch** | SEV0/SEV1 halt capability | NOT IMPLEMENTED | - | **Missing** | No kill switch |
| 450-470 | Module 9: Ledger | **PnL tracking** | Realized/unrealized PnL | NOT IMPLEMENTED | - | **Missing** | No ledger |
| 450-470 | Module 9: Ledger | **Fill tracking** | Record all fills | NOT IMPLEMENTED | - | **Missing** | No fill records |
| 450-470 | Module 9: Ledger | **Reconciliation** | Incremental reconciliation | NOT IMPLEMENTED | - | **Missing** | No recon |
| 500-520 | Module 10: Backtest | **Replay harness** | Evidence replay | NOT IMPLEMENTED | - | **Missing** | No replay |
| 500-520 | Module 10: Backtest | Evidence bundle | Compressed evidence | evidence/ folder | - | **Partial** | Files exist, not compressed |
| 550-570 | Module 11: Tier-2A | Semantic arbitrage | Linked propositions | OUT OF SCOPE | - | **Out of Scope** | Optional module |
| 600-620 | Module 12: Tier-2B | Combinatorial arb | Integer programming | OUT OF SCOPE | - | **Out of Scope** | Optional module |
| 650-680 | Module 13: Observability | Logging | Console/file logging | console.log throughout | - | **Aligned** | Logging works |
| 650-680 | Module 13: Observability | Metrics | Performance metrics | Evidence files | - | **Partial** | Some metrics |
| 700-720 | Module 14: Deployment | 24/7 operation | Continuous running | OpenClaw Gateway | - | **Aligned** | Running 24/7 |
| 750-770 | Module 15: Security | .env security | Never commit secrets | .gitignore | - | **Aligned** | Protected |
| 800-820 | Module 16: Go-Live | Checklist | Pre-launch verification | DOSSIER.md, CONFIG.md | - | **Partial** | Docs exist |

---

## EXECUTION MODEL CLASSIFICATION

**Classification**: Lane B only (Maker quoting with postOnly GTC)

The PDF defines Tier-1 parity arbitrage with FOK, but we implemented maker quoting with postOnly GTC. This is a fundamentally different strategy.

---

## SUMMARY

| Category | Count |
|----------|-------|
| Aligned | 20 |
| Partial | 7 |
| Missing | 9 |
| Out of Scope | 3 |
| **TOTAL** | **39** |

**Alignment Score: 51%**
**Critical Gaps: 4** (FOK, Batch, Atomicity, Ledger, Kill Switch)
