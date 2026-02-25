# Lifecycle Stats Specification

**Last Updated:** 2026-02-25  
**Version:** 1.0

---

## Overview

This document defines the exact semantics of `quoteLifecycleStats` in the MakerLane system.

---

## Stats Type: Current-State Snapshot

**`quoteLifecycleStats` represents the current count of quotes in each state at a point in time.**

This is NOT cumulative transition counters. Each state represents how many quotes are currently in that state.

---

## State Definitions

| State | Description | When Entered | When Exited |
|-------|-------------|--------------|-------------|
| `NEW` | Quote generated, registered, awaiting risk check | Quote registered in `_registerQuote()` | Risk check passes → enqueued |
| `PLACED` | Quote submitted to CLOB, awaiting fill | `placeOrder()` succeeds with `would_submit=true` | Fill received OR age out OR replace |
| `REPLACED` | Quote was replaced by new quote on same token | New quote replaces existing | N/A (terminal for replaced quote) |
| `AGED_OUT` | Quote exceeded max age without fill | Quote exceeds `MAX_QUOTE_AGE_MS` without fill | N/A (terminal state) |
| `KEPT` | Quote valid but intentionally not replaced | Quote remains valid at cycle end | N/A |
| `FILLED_SIM` | Simulated fill received (SIM mode only) | `_simulateFill()` returns a fill | N/A (terminal state) |

---

## Stats Update Logic

```javascript
_updateQuoteState(quoteId, newState) {
  const oldState = record.state;
  
  // Update the record
  record.state = newState;
  record.transitions.push({ from: oldState, to: newState, timestamp: ... });
  
  // Update stats (SNAPSHOT semantics)
  if (oldState !== newState) {
    this.quoteLifecycleStats[oldState]--;  // Decrement old state count
    this.quoteLifecycleStats[newState]++;   // Increment new state count
  }
}
```

---

## SIM_FILL_MODE=touch Behavior

In `SIM_FILL_MODE=touch`, quotes transition rapidly:

```
Cycle N:
  NEW → PLACED  (stats: NEW--, PLACED++)
  PLACED → FILLED_SIM  (stats: PLACED--, FILLED_SIM++)
```

**Expected result at cycle end:**
- `NEW`: Count of quotes generated this cycle not yet processed
- `PLACED`: 0 (quotes immediately fill in touch mode)
- `FILLED_SIM`: Number of quotes that received simulated fills

---

## Stats Initialization

```javascript
this.quoteLifecycleStats = {
  NEW: 0,
  PLACED: 0,
  REPLACED: 0,
  AGED_OUT: 0,
  KEPT: 0,
  FILLED_SIM: 0  // Required! Without this, undefined++ = NaN
};
```

---

## Coherence Invariant

At any point in time:

```
SUM(quoteLifecycleStats[*]) = quoteRegistry.size
```

Where `quoteRegistry.size` is the total number of tracked quotes.

---

## Event Log vs Stats

The `quote_lifecycle.json` contains:
1. `stats` - Current snapshot counts
2. `activeQuotes` - Array of all quotes with their current state
3. Each quote has `transitionCount` - Number of state transitions

The relationship:
- `stats[state]` = Count of quotes where `quote.state === state`
- Sum of all stats values = Total quotes in registry
