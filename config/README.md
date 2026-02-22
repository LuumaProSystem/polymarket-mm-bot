# Polymarket Market Making Bot - Configuration

## Environment Variables

Create a `.env` file in the project root:

```bash
# Polymarket API (required for live trading)
POLYMARKET_API_KEY=your_api_key_here
POLYMARKET_API_SECRET=your_api_secret_here

# Telegram Alerts (optional)
TELEGRAM_BOT_TOKEN=your_bot_token
TELEGRAM_CHAT_ID=your_chat_id

# Bot Settings
MIN_SPREAD_THRESHOLD=0.03
MAX_POSITION_SIZE=100
ORDER_REFRESH_INTERVAL=30000
STALE_ORDER_TIMEOUT=120000
```

## Bot Parameters

| Parameter | Default | Description |
|-----------|---------|-------------|
| `minSpreadThreshold` | 0.03 (3%) | Minimum spread to place orders |
| `maxPositionSize` | $100 | Maximum $ per position |
| `orderRefreshInterval` | 30000ms | Loop interval |
| `staleOrderTimeout` | 120000ms | Cancel orders older than 2 min |
| `maxConcurrentOrders` | 10 | Max simultaneous orders |

## Getting Polymarket API Keys

1. Go to https://polymarket.com/api
2. Create an API key
3. Set permissions: `read`, `write`, `admin`

## Running

```bash
# Install dependencies
npm install node-fetch dotenv

# Run in simulation mode (no API key)
node src/bot.js

# Run with live trading
POLYMARKET_API_KEY=xxx POLYMARKET_API_SECRET=yyy node src/bot.js
```
