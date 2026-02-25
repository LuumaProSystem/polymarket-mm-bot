#!/bin/bash
cd /Users/antuanjohnson/.openclaw/workspace/polymarket-mm

export MAKER_ARMED=true
export SIM_MODE=true
export SIM_FILL_MODE=touch
export QUOTE_USD=5

node src/maker/makerLane.js 2>&1
