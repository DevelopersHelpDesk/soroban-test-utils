/**
 * soroban-test-utils — MockLedger
 *
 * An in-memory mock of the Soroban ledger for fast, offline unit testing.
 * No network. No RPC. No waiting. Just a predictable state machine.
 *
 * Supports:
 *  - Mocking contract data entries (persistent + temporary)
 *  - Mocking account balances and sequences
 *  - Simulating ledger advancement (triggering expiration)
 *  - Querying mock entries with the same API as SorobanTestClient
 *
 * Usage:
 *   const ledger = new MockLedger({ startingSequence: 1000 });
 *   ledger.setContractData('CXXX', 'balance', 1000n, 'persistent', { expiresAt: 2000 });
 *   ledger.advanceLedgers(500);
 *   const entry = ledger.getContractData('CXXX', 'balance');
 *   // entry.expiration === 2000, still alive at ledger 1500
 */

import {
  MockLedgerEntry,
  MockAccountEntry,
  LedgerEntryMeta,
  DurabilityType,
} from "../core/types";
import {
  MIN_TEMPORARY_TTL,
  MIN_PERSISTENT_TTL,
  PERSISTENT_RESTORE_WINDOW_LEDGERS,
} from "../core/constants";
import { MockError } from "../utils/errors";

// ─── Internal Storage ─────────────────────────────────────────────────────────

interface InternalEntry {
  contractId: string;
  keyJson: string; // JSON.stringify of key for map lookup
  value: unknown;
  durability: DurabilityType;
  expiresAt: number; // ledger sequence (exclusive)
  createdAt: number;
  lastModified: number;
}

interface MockLedgerOptions {
  /** Starting ledger sequence (default: 1000) */
  startingSequence?: number;
  /** Starting ledger timestamp in Unix seconds (default: now) */
  startingTimestamp?: number;
}

// ─── MockLedger ───────────────────────────────────────────────────────────────

export class MockLedger {
  private _sequence: number;
  private _timestamp: number;
  private readonly _entries = new Map<string, InternalEntry>();
  private readonly _accounts = new Map<string, MockAccountEntry>();
  private readonly _eventLog: MockEvent[] = [];

  constructor(opts: MockLedgerOptions = {}) {
    this._sequence = opts.startingSequence ?? 1_000;
    this._timestamp = opts.startingTimestamp ?? Math.floor(Date.now() / 1000);
  }

  // ─── Ledger Control ────────────────────────────────────────────────────────

  /** Current ledger sequence */
  get sequence(): number {
    return this._sequence;
  }

  /** Current ledger timestamp (Unix seconds) */
  get timestamp(): number {
    return this._timestamp;
  }

  /**
   * Advance the ledger by `count` ledgers.
   * This simulates time passing and will cause temporary entries to expire.
   *
   * @example
   * ledger.advanceLedgers(100);
   * // Entries with expiresAt <= ledger.sequence are now expired
   */
  advanceLedgers(count: number): void {
    if (count < 0) throw new MockError("Cannot advance ledger by negative amount");
    this._sequence += count;
    this._timestamp += count * 5; // 5 seconds per ledger
  }

  /**
   * Advance ledger to a specific sequence number.
   */
  advanceTo(sequence: number): void {
    if (sequence < this._sequence) {
      throw new MockError(`Cannot advance backward: current=${this._sequence}, requested=${sequence}`);
    }
    this.advanceLedgers(sequence - this._sequence);
  }

  /**
   * Reset the ledger to its initial state.
   */
  reset(opts: MockLedgerOptions = {}): void {
    this._sequence = opts.startingSequence ?? 1_000;
    this._timestamp = opts.startingTimestamp ?? Math.floor(Date.now() / 1000);
    this._entries.clear();
    this._accounts.clear();
    this._eventLog.length = 0;
  }

  // ─── Contract Data ─────────────────────────────────────────────────────────

  /**
   * Set a mock contract data entry.
   *
   * @param contractId - Contract address
   * @param key - Ledger key (any JSON-serializable value)
   * @param value - Ledger value (any JSON-serializable value)
   * @param durability - 'persistent' or 'temporary'
   * @param opts.expiresAt - Ledger sequence at which this entry expires.
   *   If omitted, defaults to current ledger + minimum TTL for the durability type.
   *
   * @example
   * ledger.setContractData('CXXX', 'BALANCE', 5000n, 'persistent');
   * ledger.setContractData('CXXX', { user: 'alice' }, true, 'temporary', { expiresAt: 1100 });
   */
  setContractData(
    contractId: string,
    key: unknown,
    value: unknown,
    durability: DurabilityType = "persistent",
    opts: { expiresAt?: number } = {}
  ): void {
    const defaultTTL = durability === "temporary" ? MIN_TEMPORARY_TTL : MIN_PERSISTENT_TTL;
    const expiresAt = opts.expiresAt ?? this._sequence + defaultTTL;

    const keyJson = this._makeKeyJson(key);
    const mapKey = this._makeMapKey(contractId, keyJson);

    this._entries.set(mapKey, {
      contractId,
      keyJson,
      value,
      durability,
      expiresAt,
      createdAt: this._sequence,
      lastModified: this._sequence,
    });
  }

  /**
   * Delete a mock contract data entry.
   */
  deleteContractData(contractId: string, key: unknown): boolean {
    const keyJson = this._makeKeyJson(key);
    return this._entries.delete(this._makeMapKey(contractId, keyJson));
  }

  /**
   * Get a mock contract data entry. Returns null if not set or expired.
   *
   * @example
   * const entry = ledger.getContractData('CXXX', 'BALANCE');
   * if (entry) console.log(entry.value); // 5000n
   */
  getContractData(
    contractId: string,
    key: unknown
  ): { value: unknown; expiration: number; isExpired: boolean; isRestorable: boolean } | null {
    const keyJson = this._makeKeyJson(key);
    const entry = this._entries.get(this._makeMapKey(contractId, keyJson));
    if (!entry) return null;

    const isExpired = this._sequence >= entry.expiresAt;
    const isRestorable =
      entry.durability === "persistent" &&
      isExpired &&
      this._sequence < entry.expiresAt + PERSISTENT_RESTORE_WINDOW_LEDGERS;

    return {
      value: entry.value,
      expiration: entry.expiresAt,
      isExpired,
      isRestorable,
    };
  }

  /**
   * Get ALL mock entries for a contract.
   */
  getContractEntries(contractId: string): LedgerEntryMeta[] {
    const results: LedgerEntryMeta[] = [];
    for (const [, entry] of this._entries) {
      if (entry.contractId !== contractId) continue;
      const isExpired = this._sequence >= entry.expiresAt;
      results.push({
        type: "contract_data",
        key: entry.keyJson,
        value: JSON.stringify(entry.value, (_, v) => (typeof v === "bigint" ? v.toString() + "n" : v)),
        lastModifiedLedger: entry.lastModified,
        expiration: {
          expiresAt: entry.expiresAt,
          durability: entry.durability,
          ledgersRemaining: Math.max(0, entry.expiresAt - this._sequence),
          isExpired,
          isRestorable:
            entry.durability === "persistent" &&
            isExpired &&
            this._sequence < entry.expiresAt + PERSISTENT_RESTORE_WINDOW_LEDGERS,
        },
      });
    }
    return results;
  }

  /**
   * Bump (extend) TTL of an existing entry.
   * Simulates a TTL bump transaction.
   *
   * @example
   * ledger.bumpContractDataTTL('CXXX', 'BALANCE', 5000); // extend by 5000 ledgers
   */
  bumpContractDataTTL(contractId: string, key: unknown, additionalLedgers: number): boolean {
    const keyJson = this._makeKeyJson(key);
    const entry = this._entries.get(this._makeMapKey(contractId, keyJson));
    if (!entry) return false;

    const newExpiry = Math.max(entry.expiresAt, this._sequence) + additionalLedgers;
    entry.expiresAt = newExpiry;
    entry.lastModified = this._sequence;
    return true;
  }

  /**
   * Restore an expired persistent entry.
   * Simulates a RestoreFootprint operation.
   *
   * @example
   * ledger.advanceLedgers(10000); // let it expire
   * ledger.restoreContractData('CXXX', 'BALANCE'); // restore it
   */
  restoreContractData(contractId: string, key: unknown): boolean {
    const keyJson = this._makeKeyJson(key);
    const mapKey = this._makeMapKey(contractId, keyJson);
    const entry = this._entries.get(mapKey);
    if (!entry) return false;
    if (entry.durability === "temporary") {
      throw new MockError("Temporary entries cannot be restored.");
    }
    const isExpired = this._sequence >= entry.expiresAt;
    if (!isExpired) return false; // Not expired, no-op

    // Restore: set new expiry to current + min persistent TTL
    entry.expiresAt = this._sequence + MIN_PERSISTENT_TTL;
    entry.lastModified = this._sequence;
    return true;
  }

  // ─── Account Mocking ───────────────────────────────────────────────────────

  /**
   * Set a mock account.
   *
   * @example
   * ledger.setAccount('GXXX...', { balance: 100_000_000n, sequence: 1n });
   */
  setAccount(
    accountId: string,
    opts: { balance?: bigint; sequence?: bigint } = {}
  ): void {
    this._accounts.set(accountId, {
      accountId,
      balance: opts.balance ?? 10_000_000_000n, // 1000 XLM default
      sequence: opts.sequence ?? 0n,
    });
  }

  getAccount(accountId: string): MockAccountEntry | null {
    return this._accounts.get(accountId) ?? null;
  }

  // ─── Event Logging ─────────────────────────────────────────────────────────

  /**
   * Emit a mock event (for testing event-driven logic).
   */
  emitEvent(contractId: string, topics: unknown[], data: unknown): void {
    this._eventLog.push({
      contractId,
      topics,
      data,
      ledger: this._sequence,
    });
  }

  /**
   * Get all emitted events, optionally filtered by contractId.
   */
  getEvents(contractId?: string): MockEvent[] {
    if (!contractId) return [...this._eventLog];
    return this._eventLog.filter((e) => e.contractId === contractId);
  }

  clearEvents(): void {
    this._eventLog.length = 0;
  }

  // ─── Expiration Analysis ────────────────────────────────────────────────────

  /**
   * Get all entries that are expired at the current ledger.
   */
  getExpiredEntries(): LedgerEntryMeta[] {
    const results: LedgerEntryMeta[] = [];
    for (const [, entry] of this._entries) {
      if (this._sequence < entry.expiresAt) continue;
      const isRestorable =
        entry.durability === "persistent" &&
        this._sequence < entry.expiresAt + PERSISTENT_RESTORE_WINDOW_LEDGERS;
      results.push({
        type: "contract_data",
        key: entry.keyJson,
        value: JSON.stringify(entry.value, (_, v) => (typeof v === "bigint" ? v.toString() + "n" : v)),
        lastModifiedLedger: entry.lastModified,
        expiration: {
          expiresAt: entry.expiresAt,
          durability: entry.durability,
          ledgersRemaining: 0,
          isExpired: true,
          isRestorable,
        },
      });
    }
    return results;
  }

  /**
   * Get entries expiring within the next `withinLedgers` ledgers.
   * Useful for proactive TTL bump testing.
   *
   * @example
   * const warning = ledger.getEntriesExpiringWithin(1000);
   * console.log(`${warning.length} entries need TTL bumps`);
   */
  getEntriesExpiringWithin(withinLedgers: number): LedgerEntryMeta[] {
    const threshold = this._sequence + withinLedgers;
    const results: LedgerEntryMeta[] = [];
    for (const [, entry] of this._entries) {
      if (entry.expiresAt > threshold || this._sequence >= entry.expiresAt) continue;
      results.push({
        type: "contract_data",
        key: entry.keyJson,
        value: JSON.stringify(entry.value, (_, v) => (typeof v === "bigint" ? v.toString() + "n" : v)),
        lastModifiedLedger: entry.lastModified,
        expiration: {
          expiresAt: entry.expiresAt,
          durability: entry.durability,
          ledgersRemaining: entry.expiresAt - this._sequence,
          isExpired: false,
          isRestorable: false,
        },
      });
    }
    return results;
  }

  /**
   * Generate a human-readable expiration report for all entries.
   *
   * @example
   * console.log(ledger.expirationReport());
   */
  expirationReport(): string {
    const lines: string[] = [
      `MockLedger Expiration Report (current ledger: ${this._sequence})`,
      "─".repeat(60),
    ];

    for (const [, entry] of this._entries) {
      const expired = this._sequence >= entry.expiresAt;
      const remaining = entry.expiresAt - this._sequence;
      const status = expired
        ? entry.durability === "temporary"
          ? "❌ EXPIRED (irrecoverable)"
          : this._sequence < entry.expiresAt + PERSISTENT_RESTORE_WINDOW_LEDGERS
          ? "⚠️  EXPIRED (restorable)"
          : "❌ EXPIRED (past restore window)"
        : remaining < 1000
        ? `⚠️  EXPIRING SOON (+${remaining} ledgers)`
        : `✅ ALIVE (+${remaining} ledgers)`;

      lines.push(
        `  Contract: ${entry.contractId}\n` +
        `  Key:      ${entry.keyJson.slice(0, 60)}\n` +
        `  Duration: ${entry.durability}\n` +
        `  Expires:  ledger ${entry.expiresAt}\n` +
        `  Status:   ${status}\n`
      );
    }

    if (this._entries.size === 0) {
      lines.push("  (no entries)");
    }

    return lines.join("\n");
  }

  // ─── Internal ──────────────────────────────────────────────────────────────

  private _makeKeyJson(key: unknown): string {
    return JSON.stringify(key, (_, v) => (typeof v === "bigint" ? v.toString() + "n" : v));
  }

  private _makeMapKey(contractId: string, keyJson: string): string {
    return `${contractId}:${keyJson}`;
  }
}

// ─── MockEvent ────────────────────────────────────────────────────────────────

export interface MockEvent {
  contractId: string;
  topics: unknown[];
  data: unknown;
  ledger: number;
}
