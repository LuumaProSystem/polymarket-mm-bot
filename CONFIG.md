# Polymarket MM Bot - Configuration Guide

## Environment Variables

Copy `.env.example` to `.env` and configure:

### Required Secrets

| Variable | Description | Source |
|----------|-------------|--------|
| `POLY_PRIVATE_KEY` | Ethereum private key | Your wallet |
| `POLY_API_KEY` | Polymarket API key | polymarket.com/api |
| `POLY_API_SECRET` | API secret | polymarket.com/api |
| `POLY_API_PASSPHRASE` | API passphrase | polymarket.com/api |

### Network

| Variable | Default | Description |
|----------|---------|-------------|
| `POLY_HOST` | `https://clob.polymarket.com` | CLOB API host |
| `POLY_CHAIN_ID` | `137` | Polygon mainnet |

### Trading Mode

| Variable | Values | Description |
|----------|--------|-------------|
| `MODE` | `SIM` / `LIVE` | Simulation or real trading |
| `SIMULATION` | `true` / `false` | Legacy flag |

### Limits

| Variable | Default | Description |
|----------|---------|-------------|
| `MAX_ORDERS_PER_CYCLE` | 3 | Max orders per scan cycle |
| `MAX_POSITION_SIZE` | 100 | Max position in any single outcome |
| `BANKROLL_CAP` | 1000 | Total capital allocation |
| `MIN_ORDER_SIZE` | 15 | Polymarket minimum ($15) |
| `MIN_EDGE_THRESHOLD` | 0.005 | Minimum 0.5% edge to trade |

### Market Selection

| Variable | Example | Description |
|----------|---------|-------------|
| `MARKET_ALLOWLIST` | `BTC,ETH,TRUMP` | Allowed market keywords |
| `MARKET_BLOCKLIST` | `test,demo` | Blocked keywords |

### Risk Controls

| Variable | Default | Description |
|----------|---------|-------------|
| `MAX_DAILY_LOSS` | 100 | Stop if daily loss exceeds |
| `MAX_SLIPPAGE` | 0.02 | 2% slippage tolerance |
| `CANCEL_AFTER_SECS` | 60 | Cancel stale orders after |

## Getting Your API Keys

1. Go to [polymarket.com/api](https://polymarket.com/api)
2. Generate API credentials
3. Copy to `.env` (never commit!)

## Security

⚠️ **NEVER commit `.env` to git!**

The `.gitignore` already excludes it, but double-check before committing.

## Running

```bash
# Simulation mode (default)
npm start

# Live trading (requires real keys)
MODE=LIVE npm start
```
