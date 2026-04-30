/**
 * soroban-test-utils — Constants
 *
 * All Soroban protocol-level constants in one place.
 * Values reflect the Soroban protocol as of 2024 (Protocol 21+).
 */

// ─── Network Passphrases ──────────────────────────────────────────────────────

export const NETWORK = {
  TESTNET: "Test SDF Network ; September 2015",
  MAINNET: "Public Global Stellar Network ; September 2015",
  FUTURENET: "Test SDF Future Network ; October 2022",
  STANDALONE: "Standalone Network ; February 2017",
} as const;

// ─── Well-Known RPC Endpoints ────────────────────────────────────────────────

export const RPC_URLS = {
  TESTNET: "https://soroban-testnet.stellar.org",
  MAINNET: "https://soroban-mainnet.stellar.org",
  FUTURENET: "https://rpc-futurenet.stellar.org",
} as const;

export const HORIZON_URLS = {
  TESTNET: "https://horizon-testnet.stellar.org",
  MAINNET: "https://horizon.stellar.org",
  FUTURENET: "https://horizon-futurenet.stellar.org",
} as const;

// ─── Friendbot (testnet only) ─────────────────────────────────────────────────

export const FRIENDBOT_URL = "https://friendbot.stellar.org";
export const FRIENDBOT_FUTURENET_URL = "https://friendbot-futurenet.stellar.org";

// ─── Ledger Timing ───────────────────────────────────────────────────────────

/** Average ledger close time in seconds (Stellar consensus) */
export const LEDGER_CLOSE_TIME_SECONDS = 5;

/** Average ledger close time in milliseconds */
export const LEDGER_CLOSE_TIME_MS = LEDGER_CLOSE_TIME_SECONDS * 1000;

/** Approximate ledgers per minute */
export const LEDGERS_PER_MINUTE = Math.floor(60 / LEDGER_CLOSE_TIME_SECONDS); // 12

/** Approximate ledgers per hour */
export const LEDGERS_PER_HOUR = LEDGERS_PER_MINUTE * 60; // 720

/** Approximate ledgers per day */
export const LEDGERS_PER_DAY = LEDGERS_PER_HOUR * 24; // 17_280

/** Approximate ledgers per week */
export const LEDGERS_PER_WEEK = LEDGERS_PER_DAY * 7; // 120_960

/** Approximate ledgers per month (30 days) */
export const LEDGERS_PER_MONTH = LEDGERS_PER_DAY * 30; // 518_400

// ─── State Expiration (Soroban Protocol 21+) ──────────────────────────────────

/**
 * STATE EXPIRATION — HOW IT WORKS
 * ────────────────────────────────
 * Every Soroban ledger entry (contract data, contract code) has a "live until
 * ledger" — the sequence number at which the entry EXPIRES and becomes
 * inaccessible. Expired entries can be RESTORED via a RestoreFootprint
 * operation, but only within a network-defined window.
 *
 * Two durability classes:
 *  - TEMPORARY : cheaper, cannot be restored once expired
 *  - PERSISTENT: can be restored; contracts themselves are always persistent
 *
 * The network sets minimum and maximum TTL values. Your contract or tooling
 * must bump TTLs proactively to keep entries alive.
 */

// Minimum TTL for temporary entries (ledgers)
// Protocol 21 testnet: 17 ledgers (~85 seconds — designed to expire quickly in tests)
export const MIN_TEMPORARY_TTL = 17;

// Maximum TTL for temporary entries (ledgers)
// Protocol 21 testnet: 1 day worth of ledgers
export const MAX_TEMPORARY_TTL = LEDGERS_PER_DAY; // 17_280

// Minimum TTL for persistent entries
// Protocol 21 testnet: ~4 months
export const MIN_PERSISTENT_TTL = LEDGERS_PER_MONTH * 4; // 2_073_600 (approx)

// Maximum TTL for persistent entries (ledgers)
// Protocol 21 testnet: ~1 year
export const MAX_PERSISTENT_TTL = LEDGERS_PER_DAY * 365; // 6_307_200 (approx)

/**
 * Restore window: how many ledgers before expiry a persistent entry
 * can still be restored. Once expired AND past this window, it is gone.
 * (Temporary entries have NO restore window — gone is gone.)
 */
export const PERSISTENT_RESTORE_WINDOW_LEDGERS = LEDGERS_PER_DAY * 7; // 7 days

/**
 * The minimum balance per ledger entry (base reserve contribution).
 * Soroban uses a rent model: entries that bump their TTL pay fees.
 */
export const LEDGER_ENTRY_BASE_RESERVE_STROOPS = 5_000_000; // 0.5 XLM

// ─── Fee / Resource Limits ───────────────────────────────────────────────────

/** Minimum base fee (stroops) */
export const BASE_FEE_STROOPS = 100;

/** Stroop-to-XLM conversion */
export const STROOPS_PER_XLM = 10_000_000;

/** Maximum CPU instructions per tx (Protocol 21 testnet) */
export const MAX_CPU_INSTRUCTIONS = 100_000_000;

/** Maximum memory bytes per tx */
export const MAX_MEMORY_BYTES = 41_943_040; // 40 MB

/** Maximum ledger read bytes per tx */
export const MAX_LEDGER_READ_BYTES = 200_000;

/** Maximum ledger write bytes per tx */
export const MAX_LEDGER_WRITE_BYTES = 66_560;

/** Maximum number of ledger reads per tx */
export const MAX_LEDGER_READ_ENTRIES = 40;

/** Maximum number of ledger writes per tx */
export const MAX_LEDGER_WRITE_ENTRIES = 25;

/** Maximum transaction size in bytes */
export const MAX_TX_SIZE_BYTES = 71_680; // 70 KB

// ─── Account Defaults ────────────────────────────────────────────────────────

/** Default starting balance dispensed by Friendbot (in XLM) */
export const FRIENDBOT_STARTING_BALANCE_XLM = 10_000;
export const FRIENDBOT_STARTING_BALANCE_STROOPS = BigInt(FRIENDBOT_STARTING_BALANCE_XLM) * BigInt(STROOPS_PER_XLM);

// ─── Transaction Timeouts ─────────────────────────────────────────────────────

/** Default transaction validity window (seconds) */
export const DEFAULT_TX_TIMEOUT_SECONDS = 300; // 5 minutes

/** Polling interval when waiting for tx confirmation (ms) */
export const TX_POLL_INTERVAL_MS = 1_000;

/** Max number of poll attempts before giving up */
export const TX_MAX_POLL_ATTEMPTS = 60;

// ─── Misc ────────────────────────────────────────────────────────────────────

/** Zero address (used as null contract in some patterns) */
export const ZERO_ADDRESS = "GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF";

/** Soroban contract ID prefix in StrKey encoding */
export const CONTRACT_ID_STRKEY_PREFIX = "C";
