/**
 * Tests: Expiration Utilities
 */

import {
  ledgersToTime,
  timeToLedgers,
  ledgersUntilExpiry,
  isExpired,
  isRestorable,
  computeNewExpiry,
  estimateRentFeeStroops,
  minTTL,
  maxTTL,
  ExpirationSimulator,
  buildExpirationScenario,
} from "../src/expiration/index";
import {
  LEDGERS_PER_DAY,
  LEDGERS_PER_HOUR,
  MIN_TEMPORARY_TTL,
  MIN_PERSISTENT_TTL,
  MAX_TEMPORARY_TTL,
  MAX_PERSISTENT_TTL,
  PERSISTENT_RESTORE_WINDOW_LEDGERS,
} from "../src/core/constants";

// ─── ledgersToTime ───────────────────────────────────────────────────────────

describe("ledgersToTime", () => {
  test("converts ledgers to seconds correctly", () => {
    expect(ledgersToTime(1).seconds).toBe(5);
    expect(ledgersToTime(12).seconds).toBe(60);
  });

  test("one day worth of ledgers", () => {
    const result = ledgersToTime(LEDGERS_PER_DAY);
    expect(result.days).toBeCloseTo(1, 0);
  });

  test("description uses appropriate unit for small values", () => {
    const result = ledgersToTime(12); // 60 seconds = 1 minute
    expect(result.description).toContain("minute");
  });

  test("description uses days for large values", () => {
    const result = ledgersToTime(LEDGERS_PER_DAY);
    expect(result.description).toContain("day");
  });

  test("zero ledgers", () => {
    const result = ledgersToTime(0);
    expect(result.seconds).toBe(0);
    expect(result.days).toBe(0);
  });
});

// ─── timeToLedgers ───────────────────────────────────────────────────────────

describe("timeToLedgers", () => {
  test("converts seconds to ledgers", () => {
    expect(timeToLedgers({ seconds: 5 })).toBe(1);
    expect(timeToLedgers({ seconds: 60 })).toBe(12);
  });

  test("converts minutes to ledgers", () => {
    expect(timeToLedgers({ minutes: 1 })).toBe(12);
  });

  test("converts hours to ledgers", () => {
    expect(timeToLedgers({ hours: 1 })).toBe(LEDGERS_PER_HOUR);
  });

  test("converts days to ledgers", () => {
    expect(timeToLedgers({ days: 1 })).toBe(LEDGERS_PER_DAY);
  });

  test("combines multiple units", () => {
    // 1h = 3600s, 30min = 1800s, total = 5400s / 5s per ledger = 1080 ledgers
    expect(timeToLedgers({ hours: 1, minutes: 30 })).toBe(1080);
  });

  test("rounds up fractional ledgers", () => {
    expect(timeToLedgers({ seconds: 7 })).toBe(2); // 7/5 = 1.4 → ceil → 2
  });

  test("zero duration returns zero", () => {
    expect(timeToLedgers({})).toBe(0);
  });
});

// ─── ledgersUntilExpiry ───────────────────────────────────────────────────────

describe("ledgersUntilExpiry", () => {
  test("returns difference when not expired", () => {
    expect(ledgersUntilExpiry(1_000, 1_500)).toBe(500);
  });

  test("returns 0 when at expiry", () => {
    expect(ledgersUntilExpiry(1_500, 1_500)).toBe(0);
  });

  test("returns 0 when past expiry", () => {
    expect(ledgersUntilExpiry(2_000, 1_500)).toBe(0);
  });
});

// ─── isExpired ───────────────────────────────────────────────────────────────

describe("isExpired", () => {
  test("returns false before expiry", () => {
    expect(isExpired(999, 1_000)).toBe(false);
  });

  test("returns true at expiry", () => {
    expect(isExpired(1_000, 1_000)).toBe(true);
  });

  test("returns true past expiry", () => {
    expect(isExpired(1_500, 1_000)).toBe(true);
  });
});

// ─── isRestorable ────────────────────────────────────────────────────────────

describe("isRestorable", () => {
  test("not restorable if not expired", () => {
    expect(isRestorable(999, 1_000)).toBe(false);
  });

  test("restorable just after expiry", () => {
    const expiresAt = 1_000;
    expect(isRestorable(1_001, expiresAt)).toBe(true);
  });

  test("restorable within restore window", () => {
    const expiresAt = 1_000;
    const withinWindow = expiresAt + Math.floor(PERSISTENT_RESTORE_WINDOW_LEDGERS / 2);
    expect(isRestorable(withinWindow, expiresAt)).toBe(true);
  });

  test("not restorable past restore window", () => {
    const expiresAt = 1_000;
    const pastWindow = expiresAt + PERSISTENT_RESTORE_WINDOW_LEDGERS + 1;
    expect(isRestorable(pastWindow, expiresAt)).toBe(false);
  });

  test("not restorable exactly at window boundary", () => {
    const expiresAt = 1_000;
    const atBoundary = expiresAt + PERSISTENT_RESTORE_WINDOW_LEDGERS;
    expect(isRestorable(atBoundary, expiresAt)).toBe(false);
  });
});

// ─── computeNewExpiry ────────────────────────────────────────────────────────

describe("computeNewExpiry", () => {
  test("extends from current expiry", () => {
    const result = computeNewExpiry(1_000, 1_500, 1_000, "persistent");
    expect(result).toBe(2_500); // 1500 + 1000
  });

  test("extends from current ledger if expiry is in the past", () => {
    const result = computeNewExpiry(2_000, 1_000, 500, "persistent");
    expect(result).toBe(2_500); // max(2000, 1000) = 2000, + 500 = 2500
  });

  test("caps at max TTL for temporary entries", () => {
    const result = computeNewExpiry(1_000, 1_000, MAX_TEMPORARY_TTL + 9999, "temporary");
    expect(result).toBe(1_000 + MAX_TEMPORARY_TTL);
  });

  test("caps at max TTL for persistent entries", () => {
    const result = computeNewExpiry(1_000, 1_000, MAX_PERSISTENT_TTL + 9999, "persistent");
    expect(result).toBe(1_000 + MAX_PERSISTENT_TTL);
  });
});

// ─── estimateRentFeeStroops ───────────────────────────────────────────────────

describe("estimateRentFeeStroops", () => {
  test("returns 0 for zero bytes or zero ledgers", () => {
    expect(estimateRentFeeStroops(0, 1000)).toBe(0);
    expect(estimateRentFeeStroops(1000, 0)).toBe(0);
  });

  test("calculates correctly with default rate", () => {
    // 1000 bytes * 100 ledgers * 1 stroop/byte/ledger = 100,000 stroops
    expect(estimateRentFeeStroops(1_000, 100)).toBe(100_000);
  });

  test("scales with custom fee rate", () => {
    expect(estimateRentFeeStroops(1_000, 100, 5)).toBe(500_000);
  });
});

// ─── minTTL / maxTTL ─────────────────────────────────────────────────────────

describe("minTTL / maxTTL", () => {
  test("minTTL returns MIN_TEMPORARY_TTL for temporary", () => {
    expect(minTTL("temporary")).toBe(MIN_TEMPORARY_TTL);
  });

  test("minTTL returns MIN_PERSISTENT_TTL for persistent", () => {
    expect(minTTL("persistent")).toBe(MIN_PERSISTENT_TTL);
  });

  test("maxTTL returns MAX_TEMPORARY_TTL for temporary", () => {
    expect(maxTTL("temporary")).toBe(MAX_TEMPORARY_TTL);
  });

  test("maxTTL returns MAX_PERSISTENT_TTL for persistent", () => {
    expect(maxTTL("persistent")).toBe(MAX_PERSISTENT_TTL);
  });
});

// ─── ExpirationSimulator — run ────────────────────────────────────────────────

describe("ExpirationSimulator — run", () => {
  test("entry is alive when not enough ledgers have passed", () => {
    const sim = new ExpirationSimulator(1_000);
    const result = sim.run("CTEST", "KEY", { ttl: 500, advanceLedgers: 100 });
    expect(result.isExpired).toBe(false);
    expect(result.ledgersRemaining).toBe(400);
  });

  test("entry is expired when enough ledgers pass", () => {
    const sim = new ExpirationSimulator(1_000);
    const result = sim.run("CTEST", "KEY", { ttl: 100, advanceLedgers: 200 });
    expect(result.isExpired).toBe(true);
    expect(result.ledgersRemaining).toBe(0);
  });

  test("expiry is correctly calculated from startLedger + ttl", () => {
    const sim = new ExpirationSimulator(5_000);
    const result = sim.run("CTEST", "K", { ttl: 200, advanceLedgers: 0 });
    expect(result.expiresAt).toBe(5_200);
    expect(result.startLedger).toBe(5_000);
  });

  test("uses min TTL for durability when ttl not specified", () => {
    const sim = new ExpirationSimulator(1_000);
    const result = sim.run("CTEST", "K", { durability: "temporary" });
    expect(result.expiresAt).toBe(1_000 + MIN_TEMPORARY_TTL);
  });

  test("timeRemaining is null when expired", () => {
    const sim = new ExpirationSimulator(1_000);
    const result = sim.run("CTEST", "K", { ttl: 10, advanceLedgers: 100 });
    expect(result.timeRemaining).toBeNull();
  });

  test("timeRemaining is populated when alive", () => {
    const sim = new ExpirationSimulator(1_000);
    const result = sim.run("CTEST", "K", { ttl: 500, advanceLedgers: 100 });
    expect(result.timeRemaining).not.toBeNull();
    expect(result.timeRemaining!.seconds).toBeGreaterThan(0);
  });
});

// ─── ExpirationSimulator — temporaryExpiryCliff ──────────────────────────────

describe("ExpirationSimulator — temporaryExpiryCliff", () => {
  test("entry was alive before expiry", () => {
    const sim = new ExpirationSimulator(1_000);
    const result = sim.temporaryExpiryCliff("CTEST", "SESSION", 50);
    expect(result.wasAlive).toBe(true);
  });

  test("entry is gone after expiry", () => {
    const sim = new ExpirationSimulator(1_000);
    const result = sim.temporaryExpiryCliff("CTEST", "SESSION", 50);
    expect(result.isGoneForever).toBe(true);
  });

  test("entry cannot be restored", () => {
    const sim = new ExpirationSimulator(1_000);
    const result = sim.temporaryExpiryCliff("CTEST", "SESSION", 50);
    expect(result.canRestore).toBe(false);
    expect(result.restoreAttemptError).toContain("cannot be restored");
  });

  test("summary describes the TTL", () => {
    const sim = new ExpirationSimulator(1_000);
    const result = sim.temporaryExpiryCliff("CTEST", "SESSION", 100);
    expect(result.summary).toContain("TTL=100");
  });
});

// ─── ExpirationSimulator — persistentRestoreWindow ───────────────────────────

describe("ExpirationSimulator — persistentRestoreWindow", () => {
  test("entry can be restored within window", () => {
    const sim = new ExpirationSimulator(1_000);
    const result = sim.persistentRestoreWindow("CTEST", "USER_DATA", 100);
    expect(result.wasRestoredSuccessfully).toBe(true);
    expect(result.newExpiresAt).toBeGreaterThan(1_000);
  });

  test("restoreWindowEndsAt is expiresAt + PERSISTENT_RESTORE_WINDOW_LEDGERS", () => {
    const sim = new ExpirationSimulator(1_000);
    const result = sim.persistentRestoreWindow("CTEST", "DATA", 100);
    expect(result.restoreWindowEndsAt).toBe(1_100 + PERSISTENT_RESTORE_WINDOW_LEDGERS);
  });

  test("summary indicates successful restore", () => {
    const sim = new ExpirationSimulator(1_000);
    const result = sim.persistentRestoreWindow("CTEST", "DATA", 100);
    expect(result.summary).toContain("successfully restored");
  });
});

// ─── ExpirationSimulator — ttlBumpKeepsAlive ─────────────────────────────────

describe("ExpirationSimulator — ttlBumpKeepsAlive", () => {
  test("entry survives when bumped before expiry", () => {
    const sim = new ExpirationSimulator(1_000);
    const result = sim.ttlBumpKeepsAlive("CTEST", "DATA", {
      ttl: 200,        // expires at 1200
      bumpAt: 100,     // bump at 1100
      bumpBy: 1_000,   // extend by 1000
      checkAfter: 500, // check at 1600
    });
    expect(result.isAliveAtEnd).toBe(true);
    expect(result.bumpedExpiry).toBeGreaterThan(result.originalExpiry);
  });

  test("entry expires without sufficient bump", () => {
    const sim = new ExpirationSimulator(1_000);
    const result = sim.ttlBumpKeepsAlive("CTEST", "DATA", {
      ttl: 100,        // expires at 1100
      bumpAt: 50,      // bump at 1050
      bumpBy: 10,      // tiny bump
      checkAfter: 200, // check at 1300 — past even bumped expiry
    });
    expect(result.isAliveAtEnd).toBe(false);
  });

  test("summary is descriptive", () => {
    const sim = new ExpirationSimulator(1_000);
    const result = sim.ttlBumpKeepsAlive("CTEST", "DATA", {
      ttl: 200, bumpAt: 100, bumpBy: 1_000, checkAfter: 500,
    });
    expect(result.summary).toContain("survived");
  });
});

// ─── ExpirationSimulator — reset ─────────────────────────────────────────────

describe("ExpirationSimulator — reset", () => {
  test("reset clears state and restores sequence", () => {
    const sim = new ExpirationSimulator(5_000);
    sim.run("CTEST", "K", { ttl: 100 });
    sim.reset(1_000);
    expect(sim.currentLedger).toBe(1_000);
  });
});

// ─── buildExpirationScenario ──────────────────────────────────────────────────

describe("buildExpirationScenario", () => {
  test("creates entries in all expiration states", () => {
    const { ledger, contractId, entries } = buildExpirationScenario(50_000);

    const alive = ledger.getContractData(contractId, entries.alive);
    expect(alive).not.toBeNull();
    expect(alive!.isExpired).toBe(false);

    const expiringSoon = ledger.getContractData(contractId, entries.expiringSoon);
    expect(expiringSoon).not.toBeNull();
    expect(expiringSoon!.isExpired).toBe(false);

    const temp = ledger.getContractData(contractId, entries.temporary);
    expect(temp).not.toBeNull();

    const expiredRestorable = ledger.getContractData(contractId, entries.expiredRestorable);
    expect(expiredRestorable).not.toBeNull();
    expect(expiredRestorable!.isExpired).toBe(true);
    expect(expiredRestorable!.isRestorable).toBe(true);

    const expiredGone = ledger.getContractData(contractId, entries.expiredGone);
    expect(expiredGone).not.toBeNull();
    expect(expiredGone!.isExpired).toBe(true);
    expect(expiredGone!.isRestorable).toBe(false);
  });

  test("accepts custom starting sequence", () => {
    const { ledger } = buildExpirationScenario(99_999);
    expect(ledger.sequence).toBe(99_999);
  });
});
