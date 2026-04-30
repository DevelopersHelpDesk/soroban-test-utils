/**
 * soroban-test-utils
 *
 * A comprehensive testing and dev utilities library for Soroban smart contracts.
 *
 * ┌─────────────────────────────────────────────────────────────────┐
 * │  MODULES                                                        │
 * │                                                                 │
 * │  SorobanTestClient   — Deploy, invoke, read state from testnet  │
 * │  MockLedger          — In-memory ledger for offline unit tests  │
 * │  assertResult        — Fluent assertions on invoke results      │
 * │  assertContractData  — Assert on ledger entry values/expiry     │
 * │  ExpirationSimulator — Test expiration scenarios offline        │
 * │  ExpirationAnalyzer  — Analyze live TTL state via RPC           │
 * │  ResourceProfiler    — Track and compare resource usage         │
 * │  ledgersToTime, etc. — TTL math utilities                      │
 * │  NETWORK, LEDGERS_PER_DAY, etc. — Protocol constants           │
 * └─────────────────────────────────────────────────────────────────┘
 *
 * @module soroban-test-utils
 */

// ─── Core ─────────────────────────────────────────────────────────────────────
export { SorobanTestClient } from "./core/client";
export type {
  SorobanTestConfig,
  DeployOptions,
  DeployedContract,
  InvokeOptions,
  InvokeResult,
  SimulationResult,
  ResourceUsage,
  FeesBreakdown,
  ContractEvent,
  LedgerEntryMeta,
  ExpirationMeta,
  MockLedgerEntry,
  MockAccountEntry,
  LedgerEntryType,
  DurabilityType,
  NetworkPassphrase,
  LedgerInfo,
  StateChange,
  KeypairLike,
  AssertionResult,
} from "./core/types";

// ─── Constants ────────────────────────────────────────────────────────────────
export {
  NETWORK,
  RPC_URLS,
  HORIZON_URLS,
  FRIENDBOT_URL,
  FRIENDBOT_FUTURENET_URL,
  LEDGER_CLOSE_TIME_SECONDS,
  LEDGER_CLOSE_TIME_MS,
  LEDGERS_PER_MINUTE,
  LEDGERS_PER_HOUR,
  LEDGERS_PER_DAY,
  LEDGERS_PER_WEEK,
  LEDGERS_PER_MONTH,
  MIN_TEMPORARY_TTL,
  MAX_TEMPORARY_TTL,
  MIN_PERSISTENT_TTL,
  MAX_PERSISTENT_TTL,
  PERSISTENT_RESTORE_WINDOW_LEDGERS,
  LEDGER_ENTRY_BASE_RESERVE_STROOPS,
  BASE_FEE_STROOPS,
  STROOPS_PER_XLM,
  MAX_CPU_INSTRUCTIONS,
  MAX_MEMORY_BYTES,
  MAX_LEDGER_READ_BYTES,
  MAX_LEDGER_WRITE_BYTES,
  MAX_LEDGER_READ_ENTRIES,
  MAX_LEDGER_WRITE_ENTRIES,
  MAX_TX_SIZE_BYTES,
  DEFAULT_TX_TIMEOUT_SECONDS,
  ZERO_ADDRESS,
  FRIENDBOT_STARTING_BALANCE_XLM,
} from "./core/constants";

// ─── Assertions ───────────────────────────────────────────────────────────────
export {
  assertResult,
  assertContractData,
  expect,             // alias for assertResult
  ResultAssertion,
  ContractDataAssertion,
  registerJestMatchers,
} from "./assertions/index";

// ─── Mocks ────────────────────────────────────────────────────────────────────
export { MockLedger } from "./mocks/mock-ledger";
export type { MockEvent } from "./mocks/mock-ledger";

// ─── Expiration ───────────────────────────────────────────────────────────────
export {
  // Classes
  ExpirationAnalyzer,
  ExpirationSimulator,
  // Math helpers
  ledgersToTime,
  timeToLedgers,
  ledgersUntilExpiry,
  isExpired,
  isRestorable,
  computeNewExpiry,
  estimateRentFeeStroops,
  minTTL,
  maxTTL,
  // Test scenario factory
  buildExpirationScenario,
} from "./expiration/index";

// ─── Profiler ─────────────────────────────────────────────────────────────────
export { ResourceProfiler } from "./utils/profiler";
export type { ProfileRecord, ComparisonResult, ResourceDelta } from "./utils/profiler";

// ─── Errors ───────────────────────────────────────────────────────────────────
export {
  SorobanTestError,
  DeployError,
  InvokeError,
  FundingError,
  MockError,
  AssertionError,
} from "./utils/errors";

// ─── XDR Helpers (advanced usage) ────────────────────────────────────────────
export {
  decodeResourceUsage,
  decodeContractEvents,
  parseLedgerEntryMeta,
  safeScValToNative,
  describeScValType,
} from "./utils/xdr-helpers";
