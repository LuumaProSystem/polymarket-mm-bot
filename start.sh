#!/bin/bash

# Polymarket MM Bot Launcher

cd "$(dirname "$0")"

# Check for .env file
if [ ! -f .env ]; then
    echo "⚠️  No .env file found. Copy .env.example to .env and configure."
    echo "   Running in SIMULATION mode..."
fi

# Load environment if exists
[ -f .env ] && export $(grep -v '^#' .env | xargs)

# Start the bot
echo "🚀 Starting Polymarket Market Making Bot..."
node src/bot.js
