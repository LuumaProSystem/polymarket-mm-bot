/**
 * Quote Generator - Phase 3.2
 * Generates postOnly GTC quotes from WS bookState
 * Supports NEAR_TOUCH and MID_TOUCH quote styles
 */

const { QuoteIntent } = require('../models/makerModels');

class QuoteGenerator {
  constructor(options = {}) {
    this.targetSpread = options.targetSpread || 0.02; // 2% spread
    this.minSpread = options.minSpread || 0.01; // 1% minimum
    this.tickSize = 0.01; // Polymarket tick size
    // USD-based sizing (Phase 3.2)
    this.quoteUsd = options.quoteUsd || 5; // $5 per quote (Gear 0)
    
    // Quote style configuration from environment
    this.quoteStyle = process.env.QUOTE_STYLE || 'MID_TOUCH';
    this.tick = parseFloat(process.env.TICK) || 0.001;
  }
  
  /**
   * Generate quote intents for a token pair
   * @param {Object} bookState - { tokenId: { bestBid, bestAsk } }
   * @param {string} tokenIdYes - YES token ID
   * @param {string} tokenIdNo - NO token ID
   */
  generateQuotes(bookState, tokenIdYes, tokenIdNo) {
    const intents = [];
    
    const yesBook = bookState[tokenIdYes];
    const noBook = bookState[tokenIdNo];
    
    if (!yesBook || !noBook) {
      return intents; // No quotes if missing book data
    }
    
    // Generate YES quotes using NEAR_TOUCH style
    const yesQuotes = this.generateSingleQuote(
      tokenIdYes, 
      'BUY', 
      yesBook.bestBid,
      yesBook.bestAsk
    );
    if (yesQuotes) intents.push(...yesQuotes);
    
    const yesQuotesSell = this.generateSingleQuote(
      tokenIdYes,
      'SELL',
      yesBook.bestBid,
      yesBook.bestAsk
    );
    if (yesQuotesSell) intents.push(...yesQuotesSell);
    
    // Generate NO quotes using NEAR_TOUCH style
    const noQuotes = this.generateSingleQuote(
      tokenIdNo,
      'BUY',
      noBook.bestBid,
      noBook.bestAsk
    );
    if (noQuotes) intents.push(...noQuotes);
    
    const noQuotesSell = this.generateSingleQuote(
      tokenIdNo,
      'SELL',
      noBook.bestBid,
      noBook.bestAsk
    );
    if (noQuotesSell) intents.push(...noQuotesSell);
    
    return intents;
  }
  
  /**
   * Generate buy/sell quotes for a single token
   * Uses USD-based sizing: shares = floor(quoteUsd / price)
   * Supports NEAR_TOUCH quote style
   * @param {string} tokenId - Token ID
   * @param {string} side - 'BUY' or 'SELL'
   * @param {number} bestBid - Best bid price
   * @param {number} bestAsk - Best ask price
   */
  generateSingleQuote(tokenId, side, bestBid, bestAsk) {
    const intents = [];
    
    if (this.quoteStyle === 'NEAR_TOUCH') {
      // NEAR_TOUCH style pricing
      if (side === 'BUY') {
        // BUY: price = min(bestBid + tick, bestAsk - tick) but MUST remain < bestAsk
        let price = Math.min(bestBid + this.tick, bestAsk - this.tick);
        
        // Constraint: must be < bestAsk
        if (price >= bestAsk) {
          price = bestAsk - this.tick;
        }
        
        price = this.roundToTick(price, this.tick);
        
        if (price > 0 && price < bestAsk) {
          // USD-based sizing: compute shares from USD
          const shares = Math.floor(this.quoteUsd / price);
          intents.push(new QuoteIntent({
            tokenId,
            side: 'BUY',
            price,
            size: shares,
            usdNotional: shares * price,
            quoteStyle: this.quoteStyle,
            tickUsed: this.tick
          }));
        }
      } else {
        // SELL: price = max(bestAsk - tick, bestBid + tick) but MUST remain > bestBid
        let price = Math.max(bestAsk - this.tick, bestBid + this.tick);
        
        // Constraint: must be > bestBid
        if (price <= bestBid) {
          price = bestBid + this.tick;
        }
        
        price = this.roundToTick(price, this.tick);
        
        if (price > 0 && price > bestBid) {
          // USD-based sizing: compute shares from USD
          const shares = Math.floor(this.quoteUsd / price);
          intents.push(new QuoteIntent({
            tokenId,
            side: 'SELL',
            price,
            size: shares,
            usdNotional: shares * price,
            quoteStyle: this.quoteStyle,
            tickUsed: this.tick
          }));
        }
      }
    } else {
      // MID_TOUCH style (original behavior)
      const mid = (bestBid + bestAsk) / 2;
      
      if (side === 'BUY') {
        // Buy quote: just below mid, must be < bestAsk (dontCross)
        const maxPrice = Math.min(mid - this.tickSize, bestAsk - this.tickSize);
        const price = this.roundToTick(maxPrice);
        
        if (price > 0 && price < bestAsk) {
          const shares = Math.floor(this.quoteUsd / price);
          intents.push(new QuoteIntent({
            tokenId,
            side: 'BUY',
            price,
            size: shares,
            usdNotional: shares * price,
            quoteStyle: this.quoteStyle,
            tickUsed: this.tickSize
          }));
        }
      } else {
        // Sell quote: just above mid, must be > bestBid (dontCross)
        const minPrice = Math.max(mid + this.tickSize, bestBid + this.tickSize);
        const price = this.roundToTick(minPrice);
        
        if (price > 0 && price > bestBid) {
          const shares = Math.floor(this.quoteUsd / price);
          intents.push(new QuoteIntent({
            tokenId,
            side: 'SELL',
            price,
            size: shares,
            usdNotional: shares * price,
            quoteStyle: this.quoteStyle,
            tickUsed: this.tickSize
          }));
        }
      }
    }
    
    return intents;
  }
  
  /**
   * Round price to valid tick size
   * @param {number} price - The price to round
   * @param {number} tick - Optional tick size (defaults to this.tickSize)
   */
  roundToTick(price, tick = null) {
    const tickSize = tick || this.tickSize;
    return Math.round(price / tickSize) * tickSize;
  }
  
  /**
   * Check if quote would cross the spread (dontCross rule)
   */
  wouldCross(quote, bestBid, bestAsk) {
    if (quote.side === 'BUY') {
      return quote.price >= bestAsk;
    } else {
      return quote.price <= bestBid;
    }
  }
}

module.exports = { QuoteGenerator };
