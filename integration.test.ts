/**
 * Tests: Constants & Cross-module integration
 *
 * Validates that:
 *  - Protocol constants are internally consistent
 *  - ledgersToTime / timeToLedgers are inverses
 *  - MockLedger + ExpirationSimulator produce consistent results
 *  - buildExpirationScenario + assertions work together
 */

import {
  LEDGER_CLOSE_TIME_SECONDS,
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
  STROOPS_PER_XLM,
  MAX_CPU_INSTRUCTIONS,
  MAX_MEMORY_BYTES,
  NETWORK,
  RPC_URLS,
} from "../src/core/constants";

import {
  ledgersToTime,
  timeToLedgers,
  buildExpirationScenario,
  ExpirationSimulator,
} from "../src/expiration/index";

import { MockLedger } from "../src/mocks/mock-ledger";
import { assertContractData } from "../src/assertions/index";

// ─── Constants — Internal Consistency ────────────────────────────────────────

describe("Constants — internal consistency", () => {
  test("LEDGERS_PER_MINUTE = 60 / LEDGER_CLOSE_TIME_SECONDS", () => {
    expect(LEDGERS_PER_MINUTE).toBe(Math.floor(60 / LEDGER_CLOSE_TIME_SECONDS));
  });

  test("LEDGERS_PER_HOUR = LEDGERS_PER_MINUTE * 60", () => {
    expect(LEDGERS_PER_HOUR).toBe(LEDGERS_PER_MINUTE * 60);
  });

  test("LEDGERS_PER_DAY = LEDGERS_PER_HOUR * 24", () => {
    expect(LEDGERS_PER_DAY).toBe(LEDGERS_PER_HOUR * 24);
  });

  test("LEDGERS_PER_WEEK = LEDGERS_PER_DAY * 7", () => {
    expect(LEDGERS_PER_WEEK).toBe(LEDGERS_PER_DAY * 7);
  });

  test("LEDGERS_PER_MONTH = LEDGERS_PER_DAY * 30", () => {
    expect(LEDGERS_PER_MONTH).toBe(LEDGERS_PER_DAY * 30);
  });

  test("MIN_TEMPORARY_TTL < MAX_TEMPORARY_TTL", () => {
    expect(MIN_TEMPORARY_TTL).toBeLessThan(MAX_TEMPORARY_TTL);
  });

  test("MIN_PERSISTENT_TTL < MAX_PERSISTENT_TTL", () => {
    expect(MIN_PERSISTENT_TTL).toBeLessThan(MAX_PERSISTENT_TTL);
  });

  test("MIN_PERSISTENT_TTL > MAX_TEMPORARY_TTL (persistent lasts longer)", () => {
    expect(MIN_PERSISTENT_TTL).toBeGreaterThan(MAX_TEMPORARY_TTL);
  });

  test("PERSISTENT_RESTORE_WINDOW_LEDGERS is positive", () => {
    expect(PERSISTENT_RESTORE_WINDOW_LEDGERS).toBeGreaterThan(0);
  });

  test("STROOPS_PER_XLM is 10 million", () => {
    expect(STROOPS_PER_XLM).toBe(10_000_000);
  });

  test("MAX_CPU_INSTRUCTIONS is 100 million", () => {
    expect(MAX_CPU_INSTRUCTIONS).toBe(100_000_000);
  });

  test("MAX_MEMORY_BYTES is 40 MB", () => {
    expect(MAX_MEMORY_BYTES).toBe(40 * 1024 * 1024);
  });

  test("NETWORK constants are non-empty strings", () => {
    expect(NETWORK.TESTNET.length).toBeGreaterThan(0);
    expect(NETWORK.MAINNET.length).toBeGreaterThan(0);
    expect(NETWORK.FUTURENET.length).toBeGreaterThan(0);
  });

  test("RPC_URLS start with https", () => {
    expect(RPC_URLS.TESTNET.startsWith("https://")).toBe(true);
    expect(RPC_URLS.MAINNET.startsWith("https://")).toBe(true);
  });

  test("LEDGER_CLOSE_TIME_SECONDS is 5", () => {
    expect(LEDGER_CLOSE_TIME_SECONDS).toBe(5);
  });
});

// ─── ledgersToTime / timeToLedgers — Inverse Consistency ─────────────────────

describe("ledgersToTime / timeToLedgers — round-trip consistency", () => {
  test("1 day round-trip", () => {
    const ledgers = timeToLedgers({ days: 1 });
    const { days } = ledgersToTime(ledgers);
    expect(Math.round(days)).toBe(1);
  });

  test("7 days round-trip", () => {
    const ledgers = timeToLedgers({ days: 7 });
    const { days } = ledgersToTime(ledgers);
    expect(Math.round(days)).toBe(7);
  });

  test("1 hour round-trip", () => {
    const ledgers = timeToLedgers({ hours: 1 });
    const { hours } = ledgersToTime(ledgers);
    expect(Math.round(hours)).toBe(1);
  });

  test("30 minutes round-trip", () => {
    const ledgers = timeToLedgers({ minutes: 30 });
    const { minutes } = ledgersToTime(ledgers);
    expect(Math.round(minutes)).toBe(30);
  });

  test("timeToLedgers(ledgersToTime(N)) ≈ N (within rounding)", () => {
    const original = 12_345;
    const time = ledgersToTime(original);
    const back = timeToLedgers({ seconds: time.seconds });
    // Allow ±1 for rounding
    expect(Math.abs(back - original)).toBeLessThanOrEqual(1);
  });
});

// ─── MockLedger + assertContractData — Integration ────────────────────────────

describe("MockLedger + assertContractData — integration", () => {
  const CONTRACT = "CINTEGRATION00000000000000000000000000000000000000000000";

  test("alive entry passes toExist and toHaveValue", () => {
    const ledger = new MockLedger({ startingSequence: 1_000 });
    ledger.setContractData(CONTRACT, "SUPPLY", 1_000_000n, "persistent", { expiresAt: 10_000 });
    const entry = ledger.getContractData(CONTRACT, "SUPPLY");
    expect(() =>
      assertContractData(entry).toExist().toHaveValue(1_000_000n)
    ).not.toThrow();
  });

  test("entry expiry assertions integrate with mock ledger", () => {
    const ledger = new MockLedger({ startingSequence: 1_000 });
    ledger.setContractData(CONTRACT, "DATA", "hello", "persistent", { expiresAt: 5_000 });
    const entry = ledger.getContractData(CONTRACT, "DATA");
    expect(() =>
      assertContractData(entry)
        .toExist()
        .toExpireAfterLedger(2_000)
        .toHaveLedgersRemaining(3_000, 1_000)
    ).not.toThrow();
  });

  test("expired entry detected via toBeExpiredBy", () => {
    const ledger = new MockLedger({ startingSequence: 1_000 });
    ledger.setContractData(CONTRACT, "OLD", "data", "persistent", { expiresAt: 800 });
    const entry = ledger.getContractData(CONTRACT, "OLD");
    expect(() =>
      assertContractData(entry).toBeExpiredBy(1_000)
    ).not.toThrow();
  });

  test("null entry detected via toNotExist", () => {
    const ledger = new MockLedger({ startingSequence: 1_000 });
    const entry = ledger.getContractData(CONTRACT, "MISSING");
    expect(() => assertContractData(entry).toNotExist()).not.toThrow();
  });

  test("advancing ledger changes expiry state, assertion reflects it", () => {
    const ledger = new MockLedger({ startingSequence: 1_000 });
    ledger.setContractData(CONTRACT, "TICKET", "valid", "temporary", { expiresAt: 1_100 });

    // Before expiry
    const before = ledger.getContractData(CONTRACT, "TICKET");
    expect(() => assertContractData(before).toExpireAfterLedger(1_000)).not.toThrow();

    // Advance past expiry
    ledger.advanceLedgers(200);
    const after = ledger.getContractData(CONTRACT, "TICKET");
    expect(() => assertContractData(after).toBeExpiredBy(ledger.sequence)).not.toThrow();
  });
});

// ─── buildExpirationScenario — Full Scenario Validation ──────────────────────

describe("buildExpirationScenario — full integration", () => {
  test("all five entry states are distinct and correct", () => {
    const { ledger, contractId, entries } = buildExpirationScenario(100_000);

    // 1. alive: not expired, not expiring immediately
    const alive = ledger.getContractData(contractId, entries.alive)!;
    expect(alive.isExpired).toBe(false);
    expect(alive.expiration).toBeGreaterThan(100_000 + LEDGERS_PER_MONTH);

    // 2. expiringSoon: alive but close to expiry
    const soon = ledger.getContractData(contractId, entries.expiringSoon)!;
    expect(soon.isExpired).toBe(false);
    expect(soon.expiration - 100_000).toBeLessThanOrEqual(LEDGERS_PER_HOUR);

    // 3. temporary: alive but uses temporary durability
    const temp = ledger.getContractData(contractId, entries.temporary)!;
    expect(temp).not.toBeNull();

    // 4. expiredRestorable: expired but within restore window
    const restorable = ledger.getContractData(contractId, entries.expiredRestorable)!;
    expect(restorable.isExpired).toBe(true);
    expect(restorable.isRestorable).toBe(true);

    // 5. expiredGone: expired and past restore window
    const gone = ledger.getContractData(contractId, entries.expiredGone)!;
    expect(gone.isExpired).toBe(true);
    expect(gone.isRestorable).toBe(false);
  });
});

// ─── ExpirationSimulator + MockLedger — Shared Behavior ──────────────────────

describe("ExpirationSimulator vs MockLedger — equivalent behavior", () => {
  test("both agree on expiry for the same TTL scenario", () => {
    // MockLedger direct
    const ledger = new MockLedger({ startingSequence: 2_000 });
    ledger.setContractData("C1", "K", "v", "persistent", { expiresAt: 2_500 });
    ledger.advanceLedgers(600);
    const directEntry = ledger.getContractData("C1", "K");

    // ExpirationSimulator
    const sim = new ExpirationSimulator(2_000);
    const simResult = sim.run("C1", "K", { ttl: 500, advanceLedgers: 600 });

    expect(directEntry!.isExpired).toBe(simResult.isExpired);
    expect(simResult.isExpired).toBe(true);
  });

  test("both agree entry is alive when TTL > advance", () => {
    const ledger = new MockLedger({ startingSequence: 1_000 });
    ledger.setContractData("C2", "K", "v", "persistent", { expiresAt: 2_000 });
    ledger.advanceLedgers(500);
    const directEntry = ledger.getContractData("C2", "K");

    const sim = new ExpirationSimulator(1_000);
    const simResult = sim.run("C2", "K", { ttl: 1_000, advanceLedgers: 500 });

    expect(directEntry!.isExpired).toBe(simResult.isExpired);
    expect(simResult.isExpired).toBe(false);
  });
});

// ─── Ledger Time Approximations ───────────────────────────────────────────────

describe("Ledger time approximations", () => {
  test("MIN_TEMPORARY_TTL is approximately 85 seconds", () => {
    const { seconds } = ledgersToTime(MIN_TEMPORARY_TTL);
    // MIN_TEMPORARY_TTL = 17 ledgers * 5s = 85s
    expect(seconds).toBe(85);
  });

  test("PERSISTENT_RESTORE_WINDOW_LEDGERS is approximately 7 days", () => {
    const { days } = ledgersToTime(PERSISTENT_RESTORE_WINDOW_LEDGERS);
    expect(Math.round(days)).toBe(7);
  });

  test("timeToLedgers matches LEDGERS_PER_DAY for 24 hours", () => {
    expect(timeToLedgers({ hours: 24 })).toBe(LEDGERS_PER_DAY);
  });

  test("timeToLedgers matches LEDGERS_PER_WEEK for 7 days", () => {
    expect(timeToLedgers({ days: 7 })).toBe(LEDGERS_PER_WEEK);
  });
});
