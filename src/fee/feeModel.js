/**
 * FeeModel - Polymarket Fee Rate Fetcher
 * 
 * Fetches dynamic fee rates from Polymarket CLOB and provides
 * fee calculations for order submission.
 * 
 * Endpoint: GET https://clob.polymarket.com/fee-rate?token_id={token_id}
 */

const API_BASE = 'https://clob.polymarket.com';

// In-memory cache with TTL
const feeCache = new Map();
const DEFAULT_TTL_SECONDS = 120; // 2 minutes default cache

/**
 * Fetch fee rate for a specific token
 * @param {string} tokenId - The token ID to fetch fee for
 * @returns {Promise<{feeRateBps: number, timestamp: number}|null>}
 */
async function getFeeRateBps(tokenId) {
  if (!tokenId) return null;
  
  // Check cache first
  const cached = feeCache.get(tokenId);
  if (cached && Date.now() - cached.timestamp < cached.ttl * 1000) {
    console.log(`[FEE] Cache hit for token ${tokenId}: ${cached.feeRateBps} bps`);
    return cached;
  }
  
  try {
    const url = `${API_BASE}/fee-rate?token_id=${tokenId}`;
    console.log(`[FEE] Fetching fee rate from: ${url}`);
    
    const response = await fetch(url, {
      headers: {
        'Accept': 'application/json'
      }
    });
    
    if (!response.ok) {
      console.error(`[FEE] HTTP ${response.status} for token ${tokenId}`);
      return null;
    }
    
    const data = await response.json();
    
    // Parse fee rate (could be in various formats)
    let feeRateBps = null;
    if (data.feeRateBps) {
      feeRateBps = parseFloat(data.feeRateBps);
    } else if (data.fee_rate_bps) {
      feeRateBps = parseFloat(data.fee_rate_bps);
    } else if (data.base_fee !== undefined) {
      feeRateBps = parseFloat(data.base_fee); // Polymarket CLOB uses base_fee
    } else if (data.rate) {
      feeRateBps = parseFloat(data.rate) * 10000; // Convert from decimal if needed
    }
    
    if (feeRateBps === null || isNaN(feeRateBps)) {
      console.error(`[FEE] Could not parse fee rate from:`, data);
      return null;
    }
    
    // Cache the result
    const result = {
      feeRateBps,
      timestamp: Date.now(),
      ttl: DEFAULT_TTL_SECONDS,
      raw: data
    };
    
    feeCache.set(tokenId, result);
    
    console.log(`[FEE] Token ${tokenId}: ${feeRateBps} bps (cached for ${DEFAULT_TTL_SECONDS}s)`);
    
    return result;
    
  } catch (error) {
    console.error(`[FEE] Error fetching fee for ${tokenId}:`, error.message);
    return null;
  }
}

/**
 * Check if a token has fee enforcement enabled
 * @param {string} tokenId - Token ID to check
 * @returns {Promise<boolean>}
 */
async function isFeeEnabled(tokenId) {
  const feeData = await getFeeRateBps(tokenId);
  return feeData !== null && feeData.feeRateBps > 0;
}

/**
 * Calculate the fee drag on a trade
 * @param {number} price - Order price (0-1)
 * @param {number} size - Order size in dollars
 * @param {number} feeRateBps - Fee rate in basis points
 * @returns {number} Fee amount in dollars
 */
function computeFeeDrag(price, size, feeRateBps) {
  // Fee is applied to the notional value
  const notional = price * size;
  const feeDrag = notional * (feeRateBps / 10000);
  return feeDrag;
}

/**
 * Invalidate cache for a token (call on fee mismatch rejection)
 * @param {string} tokenId - Token to invalidate
 */
function invalidateCache(tokenId) {
  if (feeCache.has(tokenId)) {
    console.log(`[FEE] Cache invalidated for token ${tokenId}`);
    feeCache.delete(tokenId);
  }
}

/**
 * Clear all cached fee rates
 */
function clearCache() {
  console.log('[FEE] Cache cleared');
  feeCache.clear();
}

/**
 * Get cache status for debugging
 */
function getCacheStatus() {
  const status = {};
  for (const [tokenId, data] of feeCache) {
    const age = Date.now() - data.timestamp;
    const remaining = Math.max(0, data.ttl - (age / 1000));
    status[tokenId] = {
      feeRateBps: data.feeRateBps,
      ageSeconds: Math.round(age / 1000),
      ttlRemaining: Math.round(remaining)
    };
  }
  return status;
}

module.exports = {
  getFeeRateBps,
  isFeeEnabled,
  computeFeeDrag,
  invalidateCache,
  clearCache,
  getCacheStatus,
  API_BASE
};
