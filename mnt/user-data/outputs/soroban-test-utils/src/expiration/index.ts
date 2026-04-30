/**
 * soroban-test-utils — Expiration Utilities
 *
 * State expiration is the #1 most painful new concept in Soroban:
 * every ledger entry has a TTL and expires. No other EVM-based ecosystem
 * has this — there's almost no tooling or guidance around it.
 *
 * This module provides:
 *  - ExpirationAnalyzer: analyze entry TTLs from a live RPC endpoint
 *  - ExpirationSimulator: fast, offline simulation of expiration scenarios
 *  - TTL calculation helpers
 *  - "Rent" cost estimators
 *  - Test scenario builders for expiration edge cases
 */

import { rpc as SorobanRpc, xdr, Address } from "@stellar/stellar-sdk";
import { SorobanTestClient } from "../core/client";
import { MockLedger } from "../mocks/mock-ledger";
import { DurabilityType, ExpirationMeta } from "../core/types";
import {
  LEDGER_CLOSE_TIME_SECONDS,
  LEDGERS_PER_DAY,
  LEDGERS_PER_HOUR,
  MIN_TEMPORARY_TTL,
  MIN_PERSISTENT_TTL,
  MAX_TEMPORARY_TTL,
  MAX_PERSISTENT_TTL,
  PERSISTENT_RESTORE_WINDOW_LEDGERS,
  LEDGER_ENTRY_BASE_RESERVE_STROOPS,
  STROOPS_PER_XLM,
} from "../core/constants";

// ─── TTL Math Helpers ─────────────────────────────────────────────────────────

/**
 * Convert a number of ledgers to approximate wall-clock time.
 *
 * @example
 * ledgersToTime(17280) // { seconds: 86400, minutes: 1440, hours: 24, days: 1 }
 */
export function ledgersToTime(ledgers: number): {
  seconds: number;
  minutes: number;
  hours: number;
  days: number;
  description: string;
} {
  const seconds = ledgers * LEDGER_CLOSE_TIME_SECONDS;
  const minutes = seconds / 60;
  const hours = minutes / 60;
  const days = hours / 24;

  let description: string;
  if (days >= 1) {
    description = `~${days.toFixed(1)} day(s)`;
  } else if (hours >= 1) {
    description = `~${hours.toFixed(1)} hour(s)`;
  } else if (minutes >= 1) {
    description = `~${minutes.toFixed(1)} minute(s)`;
  } else {
    description = `~${seconds} second(s)`;
  }

  return { seconds, minutes, hours, days, description };
}

/**
 * Convert wall-clock duration to approximate ledger count.
 *
 * @example
 * timeToLedgers({ days: 7 }) // 120960
 * timeToLedgers({ hours: 1 }) // 720
 */
export function timeToLedgers(duration: {
  seconds?: number;
  minutes?: number;
  hours?: number;
  days?: number;
}): number {
  const totalSeconds =
    (duration.seconds ?? 0) +
    (duration.minutes ?? 0) * 60 +
    (duration.hours ?? 0) * 3600 +
    (duration.days ?? 0) * 86400;
  return Math.ceil(totalSeconds / LEDGER_CLOSE_TIME_SECONDS);
}

/**
 * Calculate ledgers remaining until expiry, given current and expiry sequences.
 */
export function ledgersUntilExpiry(currentLedger: number, expiresAt: number): number {
  return Math.max(0, expiresAt - currentLedger);
}

/**
 * Determine if a ledger entry is expired.
 */
export function isExpired(currentLedger: number, expiresAt: number): boolean {
  return currentLedger >= expiresAt;
}

/**
 * Determine if an expired persistent entry can still be restored.
 */
export function isRestorable(currentLedger: number, expiresAt: number): boolean {
  if (currentLedger < expiresAt) return false; // not expired
  return currentLedger < expiresAt + PERSISTENT_RESTORE_WINDOW_LEDGERS;
}

/**
 * Compute the new expiry ledger after a TTL bump.
 *
 * @param currentLedger - Current ledger sequence
 * @param currentExpiry - Existing expiry (0 if not set)
 * @param bumpBy - Number of ledgers to bump
 * @param durability - Entry durability class
 */
export function computeNewExpiry(
  currentLedger: number,
  currentExpiry: number,
  bumpBy: number,
  durability: DurabilityType
): number {
  const maxTTL = durability === "temporary" ? MAX_TEMPORARY_TTL : MAX_PERSISTENT_TTL;
  const base = Math.max(currentLedger, currentExpiry);
  return Math.min(base + bumpBy, currentLedger + maxTTL);
}

/**
 * Estimate the rent fee to extend an entry's TTL.
 *
 * NOTE: This is a simplified estimate. Real rent fees depend on entry size,
 * the fee rate per byte-ledger, and the current network configuration.
 * Use SorobanRpc simulation for accurate numbers.
 *
 * @param entryBytes - Size of the entry in bytes
 * @param additionalLedgers - How many ledgers to extend
 * @param feeRatePerBytePerLedger - Current network rate (stroops, default: 1)
 */
export function estimateRentFeeStroops(
  entryBytes: number,
  additionalLedgers: number,
  feeRatePerBytePerLedger = 1
): number {
  return entryBytes * additionalLedgers * feeRatePerBytePerLedger;
}

/**
 * Return the minimum TTL for a given durability type.
 */
export function minTTL(durability: DurabilityType): number {
  return durability === "temporary" ? MIN_TEMPORARY_TTL : MIN_PERSISTENT_TTL;
}

/**
 * Return the maximum TTL for a given durability type.
 */
export function maxTTL(durability: DurabilityType): number {
  return durability === "temporary" ? MAX_TEMPORARY_TTL : MAX_PERSISTENT_TTL;
}

// ─── ExpirationAnalyzer ───────────────────────────────────────────────────────

/**
 * Analyze expiration state of live contract entries via RPC.
 *
 * @example
 * const analyzer = new ExpirationAnalyzer(client);
 * const report = await analyzer.analyzeContract('CXXX...');
 * console.log(report.summary);
 */
export class ExpirationAnalyzer {
  constructor(private readonly client: SorobanTestClient) {}

  /**
   * Get detailed expiration metadata for a specific contract data entry.
   */
  async getEntryExpiration(
    contractId: string,
    key: unknown,
    durability: DurabilityType = "persistent"
  ): Promise<ExpirationMeta | null> {
    const currentLedger = await this.client.getCurrentLedger();
    const entry = await this.client.getContractData(contractId, key, durability);

    if (!entry) return null;
    if (!entry.expiration) {
      return {
        expiresAt: 0,
        durability,
        ledgersRemaining: 0,
        isExpired: true,
        isRestorable: false,
      };
    }

    const expired = isExpired(currentLedger, entry.expiration);
    const restorable = isRestorable(currentLedger, entry.expiration);
    const remaining = ledgersUntilExpiry(currentLedger, entry.expiration);

    return {
      expiresAt: entry.expiration,
      durability,
      ledgersRemaining: remaining,
      isExpired: expired,
      isRestorable: restorable,
    };
  }

  /**
   * Check if an entry will expire within a certain number of ledgers.
   */
  async willExpireWithin(
    contractId: string,
    key: unknown,
    withinLedgers: number,
    durability: DurabilityType = "persistent"
  ): Promise<boolean> {
    const meta = await this.getEntryExpiration(contractId, key, durability);
    if (!meta) return false;
    if (meta.isExpired) return true;
    return meta.ledgersRemaining <= withinLedgers;
  }

  /**
   * Check if an entry will expire within a human-friendly time window.
   *
   * @example
   * await analyzer.willExpireWithinTime('CXXX', 'BALANCE', { days: 7 })
   */
  async willExpireWithinTime(
    contractId: string,
    key: unknown,
    time: { seconds?: number; minutes?: number; hours?: number; days?: number },
    durability: DurabilityType = "persistent"
  ): Promise<boolean> {
    const ledgers = timeToLedgers(time);
    return this.willExpireWithin(contractId, key, ledgers, durability);
  }

  /**
   * Get a human-readable expiration summary for an entry.
   */
  async describeExpiration(
    contractId: string,
    key: unknown,
    durability: DurabilityType = "persistent"
  ): Promise<string> {
    const meta = await this.getEntryExpiration(contractId, key, durability);
    const currentLedger = await this.client.getCurrentLedger();

    if (!meta) return "Entry not found.";
    if (meta.isExpired) {
      if (meta.isRestorable) {
        const restoreDeadline = meta.expiresAt + PERSISTENT_RESTORE_WINDOW_LEDGERS;
        const deadline = ledgersToTime(restoreDeadline - currentLedger);
        return `⚠️  Entry EXPIRED. Can still be restored within ${deadline.description} (before ledger ${restoreDeadline}).`;
      }
      return `❌ Entry EXPIRED and IRRECOVERABLE (durability: ${meta.durability}).`;
    }

    const timeLeft = ledgersToTime(meta.ledgersRemaining);
    const urgency = meta.ledgersRemaining < LEDGERS_PER_DAY
      ? "⚠️  EXPIRING SOON"
      : meta.ledgersRemaining < LEDGERS_PER_DAY * 7
      ? "🔶 Expiration approaching"
      : "✅ Healthy";

    return `${urgency}: Expires at ledger ${meta.expiresAt} (${timeLeft.description} remaining, ${meta.ledgersRemaining} ledgers).`;
  }
}

// ─── ExpirationSimulator ──────────────────────────────────────────────────────

/**
 * Fast, offline simulator for expiration scenarios.
 * Uses MockLedger internally — no network calls.
 *
 * Design philosophy: reproduce the painful patterns that Soroban developers
 * encounter in production so they can be tested deterministically.
 *
 * @example
 * const sim = new ExpirationSimulator();
 * const { expired, alive } = sim.run('CXXX', 'BALANCE', { durability: 'temporary', ttl: 100, advanceLedgers: 50 });
 */
export class ExpirationSimulator {
  private readonly ledger: MockLedger;

  constructor(startingSequence = 1_000) {
    this.ledger = new MockLedger({ startingSequence });
  }

  get currentLedger(): number {
    return this.ledger.sequence;
  }

  /**
   * Scenario: Set an entry and check if it's alive/expired after advancing ledgers.
   */
  run(
    contractId: string,
    key: unknown,
    opts: {
      value?: unknown;
      durability?: DurabilityType;
      /** TTL in ledgers from current ledger */
      ttl?: number;
      /** How many ledgers to advance before checking */
      advanceLedgers?: number;
    } = {}
  ): {
    startLedger: number;
    expiresAt: number;
    checkLedger: number;
    isExpired: boolean;
    isRestorable: boolean;
    ledgersRemaining: number;
    timeRemaining: ReturnType<typeof ledgersToTime> | null;
  } {
    const { value = true, durability = "persistent", ttl, advanceLedgers = 0 } = opts;
    const startLedger = this.ledger.sequence;
    const effectiveTTL = ttl ?? minTTL(durability);
    const expiresAt = startLedger + effectiveTTL;

    this.ledger.setContractData(contractId, key, value, durability, { expiresAt });
    if (advanceLedgers > 0) this.ledger.advanceLedgers(advanceLedgers);

    const checkLedger = this.ledger.sequence;
    const expired = isExpired(checkLedger, expiresAt);
    const restorable = isRestorable(checkLedger, expiresAt);
    const remaining = ledgersUntilExpiry(checkLedger, expiresAt);

    return {
      startLedger,
      expiresAt,
      checkLedger,
      isExpired: expired,
      isRestorable: restorable,
      ledgersRemaining: remaining,
      timeRemaining: remaining > 0 ? ledgersToTime(remaining) : null,
    };
  }

  /**
   * Scenario: Demonstrate the temporary entry "cliff" —
   * temporary entries vanish immediately on expiry, no restore possible.
   *
   * @example
   * const result = sim.temporaryExpiryCliff('CXXX', 'SESSION_TOKEN', 50);
   * console.log(result.wasAlive, result.isGoneForever);
   */
  temporaryExpiryCliff(contractId: string, key: unknown, ttl = MIN_TEMPORARY_TTL) {
    const startLedger = this.ledger.sequence;
    this.ledger.setContractData(contractId, key, "mock_value", "temporary", {
      expiresAt: startLedger + ttl,
    });

    const beforeExpiry = this.ledger.getContractData(contractId, key);

    // Advance past expiry
    this.ledger.advanceLedgers(ttl + 1);

    const afterExpiry = this.ledger.getContractData(contractId, key);

    // Try to "restore" (will fail for temporary)
    let restoreAttemptError: string | null = null;
    try {
      this.ledger.restoreContractData(contractId, key);
    } catch (e: unknown) {
      restoreAttemptError = (e as Error).message;
    }

    return {
      startLedger,
      expiresAt: startLedger + ttl,
      checkLedger: this.ledger.sequence,
      wasAlive: beforeExpiry !== null && !beforeExpiry.isExpired,
      isGoneForever: afterExpiry === null || afterExpiry.isExpired,
      canRestore: false,
      restoreAttemptError,
      summary:
        "Temporary entries cannot be restored after expiry. " +
        `This entry had TTL=${ttl} ledgers (~${ledgersToTime(ttl).description}).`,
    };
  }

  /**
   * Scenario: Demonstrate the persistent restore window.
   * Shows that persistent entries CAN be restored within a window after expiry.
   *
   * @example
   * const result = sim.persistentRestoreWindow('CXXX', 'USER_DATA', 100);
   * console.log(result.canRestoreAfterExpiry); // true (within window)
   */
  persistentRestoreWindow(
    contractId: string,
    key: unknown,
    ttl = 100
  ): {
    expiresAt: number;
    restoreWindowEndsAt: number;
    wasRestoredSuccessfully: boolean;
    newExpiresAt: number | null;
    summary: string;
  } {
    const startLedger = this.ledger.sequence;
    const expiresAt = startLedger + ttl;

    this.ledger.setContractData(contractId, key, "important_data", "persistent", { expiresAt });

    // Advance past expiry but within restore window
    this.ledger.advanceLedgers(ttl + Math.floor(PERSISTENT_RESTORE_WINDOW_LEDGERS / 2));

    const restored = this.ledger.restoreContractData(contractId, key);
    const afterRestore = restored ? this.ledger.getContractData(contractId, key) : null;
    const restoreWindowEndsAt = expiresAt + PERSISTENT_RESTORE_WINDOW_LEDGERS;

    return {
      expiresAt,
      restoreWindowEndsAt,
      wasRestoredSuccessfully: restored,
      newExpiresAt: afterRestore?.expiration ?? null,
      summary: restored
        ? `Entry expired at ledger ${expiresAt} and was successfully restored. ` +
          `Restore window runs until ledger ${restoreWindowEndsAt} ` +
          `(${ledgersToTime(PERSISTENT_RESTORE_WINDOW_LEDGERS).description} after expiry).`
        : "Restore failed (entry may have been past the restore window).",
    };
  }

  /**
   * Scenario: TTL bump keeps entry alive through multiple ledger cycles.
   */
  ttlBumpKeepsAlive(
    contractId: string,
    key: unknown,
    opts: { ttl: number; bumpAt: number; bumpBy: number; checkAfter: number }
  ): {
    originalExpiry: number;
    bumpedExpiry: number;
    finalLedger: number;
    isAliveAtEnd: boolean;
    summary: string;
  } {
    const startLedger = this.ledger.sequence;
    const originalExpiry = startLedger + opts.ttl;

    this.ledger.setContractData(contractId, key, "data", "persistent", { expiresAt: originalExpiry });
    this.ledger.advanceLedgers(opts.bumpAt);
    this.ledger.bumpContractDataTTL(contractId, key, opts.bumpBy);

    const afterBump = this.ledger.getContractData(contractId, key);
    const bumpedExpiry = afterBump?.expiration ?? originalExpiry;

    this.ledger.advanceLedgers(opts.checkAfter);
    const finalEntry = this.ledger.getContractData(contractId, key);
    const isAliveAtEnd = finalEntry !== null && !finalEntry.isExpired;

    return {
      originalExpiry,
      bumpedExpiry,
      finalLedger: this.ledger.sequence,
      isAliveAtEnd,
      summary: isAliveAtEnd
        ? `Entry survived. Original expiry ${originalExpiry}, bumped to ${bumpedExpiry}, alive at ledger ${this.ledger.sequence}.`
        : `Entry expired despite bump. Original expiry ${originalExpiry}, bumped to ${bumpedExpiry}, expired before ledger ${this.ledger.sequence}.`,
    };
  }

  /**
   * Print the full expiration report for the mock ledger.
   */
  report(): string {
    return this.ledger.expirationReport();
  }

  /** Reset the simulator */
  reset(startingSequence = 1_000): void {
    this.ledger.reset({ startingSequence });
  }
}

// ─── Test Scenario Factories ──────────────────────────────────────────────────

/**
 * Pre-built test scenario: set up a mock ledger with entries in various
 * expiration states (alive, expiring soon, expired-restorable, expired-gone).
 * Returns the mock ledger and descriptors for each entry.
 *
 * @example
 * const { ledger, entries } = buildExpirationScenario();
 * assertMockEntry(ledger, entries.alive).toBeAlive();
 * assertMockEntry(ledger, entries.expiringSoon).toExpireWithin(1000);
 */
export function buildExpirationScenario(startingSequence = 50_000) {
  const ledger = new MockLedger({ startingSequence });
  const CONTRACT = "CTEST0000000000000000000000000000000000000000000000000000";

  // Entry 1: healthy, long-lived persistent
  ledger.setContractData(CONTRACT, "alive_key", "data", "persistent", {
    expiresAt: startingSequence + MIN_PERSISTENT_TTL,
  });

  // Entry 2: persistent, expiring soon (within 1 day)
  ledger.setContractData(CONTRACT, "expiring_soon_key", "data", "persistent", {
    expiresAt: startingSequence + LEDGERS_PER_HOUR,
  });

  // Entry 3: temporary, short-lived
  ledger.setContractData(CONTRACT, "temp_key", "session", "temporary", {
    expiresAt: startingSequence + MIN_TEMPORARY_TTL,
  });

  // Entry 4: persistent, already expired but restorable
  // Trick: set expiry in the past relative to the current sequence
  ledger.setContractData(CONTRACT, "expired_restorable_key", "old_data", "persistent", {
    expiresAt: startingSequence - 1_000, // expired 1000 ledgers ago
  });

  // Entry 5: persistent, expired and PAST restore window
  ledger.setContractData(CONTRACT, "expired_gone_key", "lost_data", "persistent", {
    expiresAt: startingSequence - PERSISTENT_RESTORE_WINDOW_LEDGERS - 1,
  });

  return {
    ledger,
    contractId: CONTRACT,
    entries: {
      alive: "alive_key",
      expiringSoon: "expiring_soon_key",
      temporary: "temp_key",
      expiredRestorable: "expired_restorable_key",
      expiredGone: "expired_gone_key",
    },
  };
}
