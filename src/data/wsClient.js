/**
 * WebSocket Market Data Client
 * 
 * Connects to Polymarket WebSocket for real-time L2 updates.
 * Endpoint: wss://ws-subscriptions-clob.polymarket.com/ws/market
 * 
 * Provides:
 * - Level 2 orderbook updates
 * - Best bid/ask tracking
 * - Depth snapshots
 * - Tick size change events
 */

const WebSocket = require('ws');

const WS_ENDPOINT = 'wss://ws-subscriptions-clob.polymarket.com/ws/market';

class WSClient {
  constructor(options = {}) {
    this.endpoint = options.endpoint || WS_ENDPOINT;
    this.subscriptions = new Map(); // asset_id -> subscription info
    this.handlers = {
      onOrderbook: options.onOrderbook || (() => {}),
      onTrade: options.onTrade || (() => {}),
      onTickSize: options.onTickSize || (() => {}),
      onError: options.onError || ((e) => console.error('[WS]', e.message)),
      onConnect: options.onConnect || (() => {}),
      onDisconnect: options.onDisconnect || (() => {})
    };
    
    this.ws = null;
    this.connected = false;
    this.reconnectAttempts = 0;
    this.maxReconnectAttempts = 5;
    this.reconnectDelay = 1000;
    
    // Book state
    this.books = new Map(); // conditionId -> { bids: [], asks: [], timestamp: null }
  }

  /**
   * Connect to WebSocket
   */
  connect() {
    return new Promise((resolve, reject) => {
      try {
        console.log(`[WS] Connecting to ${this.endpoint}...`);
        
        this.ws = new WebSocket(this.endpoint);
        
        this.ws.on('open', () => {
          console.log('[WS] Connected');
          this.connected = true;
          this.reconnectAttempts = 0;
          this.handlers.onConnect();
          
          // Resubscribe to previous subscriptions
          for (const [conditionId, sub] of this.subscriptions) {
            this._sendSubscribe(sub);
          }
          
          resolve();
        });
        
        this.ws.on('message', (data) => {
          this._handleMessage(data);
        });
        
        this.ws.on('error', (error) => {
          console.error('[WS] Error:', error.message);
          this.handlers.onError(error);
        });
        
        this.ws.on('close', () => {
          console.log('[WS] Disconnected');
          this.connected = false;
          this.handlers.onDisconnect();
          this._attemptReconnect();
        });
        
      } catch (error) {
        reject(error);
      }
    });
  }

  /**
   * Attempt to reconnect
   */
  _attemptReconnect() {
    if (this.reconnectAttempts >= this.maxReconnectAttempts) {
      console.error('[WS] Max reconnect attempts reached');
      return;
    }
    
    this.reconnectAttempts++;
    const delay = this.reconnectDelay * Math.pow(2, this.reconnectAttempts - 1);
    
    console.log(`[WS] Reconnecting in ${delay}ms (attempt ${this.reconnectAttempts})`);
    
    setTimeout(() => {
      this.connect().catch(console.error);
    }, delay);
  }

  /**
   * Subscribe to a market's orderbook
   * @param {string} conditionId - Market condition ID
   */
  subscribeOrderbook(conditionId) {
    const subscription = {
      type: 'orderbook',
      conditionId,
      channel: 'market',
      id: conditionId
    };
    
    this.subscriptions.set(conditionId, subscription);
    
    if (this.connected) {
      this._sendSubscribe(subscription);
    }
    
    // Initialize book state
    if (!this.books.has(conditionId)) {
      this.books.set(conditionId, {
        bids: [],
        asks: [],
        timestamp: null,
        tickSize: 0.01
      });
    }
    
    return subscription;
  }

  /**
   * Unsubscribe from a market
   * @param {string} conditionId - Market condition ID
   */
  unsubscribe(conditionId) {
    this.subscriptions.delete(conditionId);
    
    if (this.connected && this.ws) {
      this.ws.send(JSON.stringify({
        type: 'unsubscribe',
        channel: 'market',
        id: conditionId
      }));
    }
    
    this.books.delete(conditionId);
  }

  /**
   * Send subscription message
   */
  _sendSubscribe(subscription) {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) {
      console.warn('[WS] Cannot subscribe - not connected');
      return;
    }
    
    this.ws.send(JSON.stringify({
      type: 'subscribe',
      channel: subscription.channel,
      id: subscription.id
    }));
    
    console.log(`[WS] Subscribed to ${subscription.type}: ${subscription.conditionId}`);
  }

  /**
   * Handle incoming message
   */
  _handleMessage(data) {
    try {
      const message = JSON.parse(data);
      
      // Handle different message types
      switch (message.type) {
        case 'orderbook':
        case 'orderbook_snapshot':
          this._handleOrderbook(message);
          break;
          
        case 'tick_size':
          this._handleTickSize(message);
          break;
          
        case 'last_trade_price':
          // Trade updates
          break;
          
        case 'subscribed':
        case 'unsubscribed':
          // Subscription confirmations
          break;
          
        case 'error':
          console.error('[WS] Server error:', message.msg);
          break;
          
        default:
          // Ignore other message types
      }
      
    } catch (error) {
      console.error('[WS] Failed to parse message:', error.message);
    }
  }

  /**
   * Handle orderbook update
   */
  _handleOrderbook(message) {
    const conditionId = message.id || message.condition_id;
    if (!conditionId) return;
    
    let book = this.books.get(conditionId);
    if (!book) {
      book = { bids: [], asks: [], timestamp: null, tickSize: 0.01 };
      this.books.set(conditionId, book);
    }
    
    // Update bids
    if (message.bids) {
      book.bids = message.bids.map(b => ({
        price: parseFloat(b.price),
        size: parseFloat(b.size)
      }));
    }
    
    // Update asks
    if (message.asks) {
      book.asks = message.asks.map(a => ({
        price: parseFloat(a.price),
        size: parseFloat(a.size)
      }));
    }
    
    book.timestamp = message.timestamp || Date.now();
    
    // Notify handler
    this.handlers.onOrderbook(conditionId, book);
  }

  /**
   * Handle tick size change
   */
  _handleTickSize(message) {
    const conditionId = message.id || message.condition_id;
    if (!conditionId) return;
    
    let book = this.books.get(conditionId);
    if (book) {
      book.tickSize = parseFloat(message.tick_size) || 0.01;
    }
    
    this.handlers.onTickSize(conditionId, book?.tickSize || 0.01);
  }

  /**
   * Get best bid/ask for a market
   * @param {string} conditionId - Market condition ID
   * @returns {Object|null} { bestBid, bestAsk, spread, mid }
   */
  getBBA(conditionId) {
    const book = this.books.get(conditionId);
    if (!book || book.bids.length === 0 || book.asks.length === 0) {
      return null;
    }
    
    const bestBid = book.bids[0]?.price || 0;
    const bestAsk = book.asks[0]?.price || 1;
    
    return {
      bestBid,
      bestAsk,
      spread: bestAsk - bestBid,
      mid: (bestBid + bestAsk) / 2,
      timestamp: book.timestamp
    };
  }

  /**
   * Get full orderbook depth
   * @param {string} conditionId - Market condition ID
   * @returns {Object|null} Full orderbook
   */
  getDepth(conditionId) {
    return this.books.get(conditionId) || null;
  }

  /**
   * Get all subscribed markets
   */
  getSubscribedMarkets() {
    return Array.from(this.subscriptions.keys());
  }

  /**
   * Check if connected
   */
  isConnected() {
    return this.connected && this.ws?.readyState === WebSocket.OPEN;
  }

  /**
   * Disconnect
   */
  disconnect() {
    if (this.ws) {
      this.ws.close();
      this.ws = null;
    }
    this.connected = false;
    this.subscriptions.clear();
  }
}

module.exports = WSClient;
module.exports.WS_ENDPOINT = WS_ENDPOINT;
