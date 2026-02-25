/**
 * ledger/index.js - Module 9 Ledger Entry Point
 * 
 * @module ledger
 */

const { LedgerStore } = require('./ledgerStore');
const { LedgerIngest, createTestLedger } = require('./ledgerIngest');
const { 
  createEmptyPosition,
  createEmptyLedgerState,
  createEmptyLedgerEvents,
  createReconciliationStub 
} = require('./ledgerModels');

// Day 2 modules
const lots = require('./lots');
const persistence = require('./persistence');
const reconciliation = require('./reconciliation');
const bankroll = require('./bankroll');

module.exports = {
  // Classes
  LedgerStore,
  LedgerIngest,
  
  // Factory functions
  createTestLedger,
  createEmptyPosition,
  createEmptyLedgerState,
  createEmptyLedgerEvents,
  createReconciliationStub,
  
  // Day 2 modules
  lots,
  persistence,
  reconciliation,
  bankroll
};
