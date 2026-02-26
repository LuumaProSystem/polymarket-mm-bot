# Module 14 - OPS Specification

## Overview
Implement persistent bot_state + operator CLI + MakerLane enforcement to enable 24/7 operation with proper operator control.

## References
- PDF: Module 14: Deployment (Pages 700-720)
- User prompt requirements (Phase 2)

---

## 2A) Persistent bot_state

### State Schema
```javascript
{
  mode: 'RUNNING' | 'PAUSED' | 'TRIPPED' | 'KILLED',
  paused_reason: string | null,
  kill_reason: string | null,
  circuit_breaker: {
    state: 'CLOSED' | 'OPEN' | 'HALF_OPEN',
    trip_reason: string | null,
    trip_count: number,
    last_trip_ts: number | null
  },
  last_updated_ts: number,
  commit_hash_at_write: string
}
```

### File Structure
- `src/ops/botStateStore.js` - load/save/get/set functions
- `src/ops/botStateModels.js` - schema/validation
- `data/bot_state.json` - persisted state (gitignored)

### Functions
- `loadBotState()` - Load state from disk on process start
- `saveBotState(state)` - Write state to disk on every change
- `getBotState()` - Get current state
- `setBotState(updates)` - Update state fields

---

## 2B) Operator CLI

### Commands
| Command | Description |
|---------|-------------|
| `status` | Show current bot state |
| `pause --reason="..."` | Pause the bot |
| `resume` | Resume from PAUSED |
| `kill --reason="..."` | Kill the bot (terminal) |
| `clear-cb` | Clear circuit breaker |
| `reset --force` | Reset KILLED state (requires force flag) |

### Package.json Scripts
```json
{
  "ops:status": "node src/ops/cli.js status",
  "ops:pause": "node src/ops/cli.js pause",
  "ops:resume": "node src/ops/cli.js resume",
  "ops:kill": "node src/ops/cli.js kill",
  "ops:clear-cb": "node src/ops/cli.js clear-cb",
  "ops:reset": "node src/ops/cli.js reset"
}
```

---

## 2C) MakerLane Enforcement

### Block Rules
| State | Action | blocked_source |
|-------|--------|----------------|
| KILLED | Block everything | KILL_SWITCH |
| TRIPPED | Block everything | CIRCUIT_BREAKER |
| PAUSED | Block everything | OPERATOR_PAUSED |
| RUNNING | Continue | (none) |

### Precedence (top to bottom)
1. KILL_SWITCH
2. CIRCUIT_BREAKER
3. OPERATOR_PAUSE
4. RECON_FAIL_CLOSED
5. SCHEDULER_LIMIT
6. SIM_GUARDRAIL

### Submit Result Schema
```javascript
{
  // ... existing fields ...
  blocked_source: string,    // Top-level cause
  blocked_underlying: string // Root cause if multiple blockers
}
```

---

## UNKNOWN
- PDF file not available in workspace - implementation based on user prompt
- Page numbers from pdf_alignment_matrix.md (pages 700-720) not verifiable

---

## Acceptance Criteria
- [ ] bot_state.json persists across restarts
- [ ] pause stays paused after restart
- [ ] kill is terminal until explicit reset
- [ ] CB requires explicit clear-cb before resume
- [ ] blocked_source reflects correct precedence
- [ ] All CLI commands work as specified
