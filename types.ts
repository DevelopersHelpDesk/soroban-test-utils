/**
 * soroban-test-utils — Core Types
 * Central type definitions used across the entire library.
 */

// ─── Ledger & Network ────────────────────────────────────────────────────────

export type NetworkPassphrase =
  | "Test SDF Network ; September 2015"
  | "Public Global Stellar Network ; September 2015"
  | (string & {});

export interface LedgerInfo {
  sequence: number;
  timestamp: number; // Unix seconds
  baseFee: number;   // stroops
  baseReserve: number; // stroops
  maxTxSetSize: number;
}

// ─── Contract Deployment ─────────────────────────────────────────────────────

export interface DeployedContract {
  /** The hex-encoded contract ID */
  contractId: string;
  /** The Wasm hash of the deployed bytecode */
  wasmHash: string;
  /** Ledger sequence at which the contract was deployed */
  deployedAtLedger: number;
  /** The deployer account */
  deployer: string;
}

export interface DeployOptions {
  /** Path to .wasm file or raw bytes */
  wasm: string | Uint8Array;
  /** Keypair used to deploy and pay fees */
  deployer: KeypairLike;
  /** Salt for deterministic contract ID generation (hex string) */
  salt?: string;
  /** Constructor args (XDR ScVal array) */
  initArgs?: unknown[];
}

// ─── Invocation ──────────────────────────────────────────────────────────────

export interface InvokeOptions {
  /** Contract ID to call */
  contractId: string;
  /** Function name on the contract */
  method: string;
  /** Arguments as native JS values or raw XDR ScVals */
  args?: unknown[];
  /** Account that signs and pays */
  caller: KeypairLike;
  /** Fee in stroops (default: 100) */
  fee?: number;
}

export interface InvokeResult<T = unknown> {
  /** Decoded return value */
  value: T;
  /** Raw XDR return value string */
  rawReturnValue: string;
  /** Ledger sequence the tx landed in */
  ledger: number;
  /** Resources consumed */
  resources: ResourceUsage;
  /** Transaction hash */
  txHash: string;
  /** Events emitted during invocation */
  events: ContractEvent[];
}

// ─── Resources ───────────────────────────────────────────────────────────────

export interface ResourceUsage {
  cpuInstructions: number;
  memoryBytes: number;
  ledgerReadsBytes: number;
  ledgerWritesBytes: number;
  ledgerReadEntries: number;
  ledgerWriteEntries: number;
  transactionSizeBytes: number;
  /** Fee breakdown */
  fees: FeesBreakdown;
}

export interface FeesBreakdown {
  /** Total fee in stroops */
  total: number;
  base: number;
  refundable: number;
  nonRefundable: number;
  computeFee: number;
  ledgerAccessFee: number;
  historyFee: number;
  networkFee: number;
}

// ─── State & Ledger Entries ───────────────────────────────────────────────────

export type LedgerEntryType = "contract_data" | "contract_code" | "account" | "trustline" | "offer" | "claimable_balance";

export type DurabilityType = "persistent" | "temporary";

export interface LedgerEntryMeta {
  type: LedgerEntryType;
  key: string; // XDR base64 of LedgerKey
  value: string; // XDR base64 of LedgerEntry
  lastModifiedLedger: number;
  /** Only present for contract_data and contract_code */
  expiration?: ExpirationMeta;
}

export interface ExpirationMeta {
  /** The ledger sequence at which this entry EXPIRES (exclusive) */
  expiresAt: number;
  /** Whether this is a persistent or temporary entry */
  durability: DurabilityType;
  /** Ledgers remaining until expiration (from current ledger) */
  ledgersRemaining: number;
  /** Whether the entry is currently expired */
  isExpired: boolean;
  /** Whether it is within the restore window */
  isRestorable: boolean;
}

// ─── Events ──────────────────────────────────────────────────────────────────

export interface ContractEvent {
  contractId: string;
  /** The event topics (XDR ScVal[]) decoded to JS */
  topics: unknown[];
  /** The event body decoded to JS */
  data: unknown;
  /** Raw XDR */
  rawXdr: string;
  ledger: number;
}

// ─── Assertions ──────────────────────────────────────────────────────────────

export interface AssertionResult {
  passed: boolean;
  message: string;
  expected?: unknown;
  actual?: unknown;
}

// ─── Mock ────────────────────────────────────────────────────────────────────

export interface MockLedgerEntry {
  contractId: string;
  key: unknown;    // ScVal-compatible JS value
  value: unknown;  // ScVal-compatible JS value
  durability: DurabilityType;
  /** Ledger at which this mock entry expires; undefined = never */
  expiresAt?: number;
}

export interface MockAccountEntry {
  accountId: string;
  balance: bigint; // in stroops
  sequence: bigint;
}

// ─── Helpers ─────────────────────────────────────────────────────────────────

export interface KeypairLike {
  publicKey(): string;
  secret(): string;
}

export interface SorobanTestConfig {
  /** RPC endpoint */
  rpcUrl: string;
  network: NetworkPassphrase;
  /** Default account (loaded with test XLM) */
  defaultAccount?: KeypairLike;
  /** How long to wait for transaction confirmation (ms) */
  txTimeout?: number;
  /** Enable verbose logging */
  verbose?: boolean;
}

// ─── Simulation ──────────────────────────────────────────────────────────────

export interface SimulationResult<T = unknown> {
  /** Whether the simulation succeeded */
  success: boolean;
  /** Decoded return value if success */
  value?: T;
  /** Error message if failed */
  error?: string;
  /** Resource estimation */
  resources: ResourceUsage;
  /** Auth entries that would be required */
  authEntries: string[];
  /** State changes that would occur */
  stateChanges: StateChange[];
}

export interface StateChange {
  type: "created" | "updated" | "deleted";
  entry: LedgerEntryMeta;
  /** Old value (for updates/deletes) */
  oldValue?: string;
}
