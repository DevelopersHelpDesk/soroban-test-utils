/**
 * Tests: MockLedger
 */

import { MockLedger } from "../src/mocks/mock-ledger";
import { MockError } from "../src/utils/errors";
import {
  MIN_TEMPORARY_TTL,
  MIN_PERSISTENT_TTL,
  PERSISTENT_RESTORE_WINDOW_LEDGERS,
} from "../src/core/constants";

const CONTRACT = "CTEST0000000000000000000000000000000000000000000000000000";

// ─── Construction ─────────────────────────────────────────────────────────────

describe("MockLedger — construction", () => {
  test("defaults to sequence 1000", () => {
    const ledger = new MockLedger();
    expect(ledger.sequence).toBe(1_000);
  });

  test("accepts custom starting sequence", () => {
    const ledger = new MockLedger({ startingSequence: 50_000 });
    expect(ledger.sequence).toBe(50_000);
  });

  test("accepts custom starting timestamp", () => {
    const ts = 1_700_000_000;
    const ledger = new MockLedger({ startingTimestamp: ts });
    expect(ledger.timestamp).toBe(ts);
  });
});

// ─── Ledger Advancement ───────────────────────────────────────────────────────

describe("MockLedger — advancement", () => {
  test("advanceLedgers increases sequence", () => {
    const ledger = new MockLedger({ startingSequence: 1_000 });
    ledger.advanceLedgers(500);
    expect(ledger.sequence).toBe(1_500);
  });

  test("advanceLedgers increases timestamp by ~5s per ledger", () => {
    const ledger = new MockLedger({ startingSequence: 1_000, startingTimestamp: 0 });
    ledger.advanceLedgers(10);
    expect(ledger.timestamp).toBe(50); // 10 * 5s
  });

  test("advanceTo moves to exact sequence", () => {
    const ledger = new MockLedger({ startingSequence: 1_000 });
    ledger.advanceTo(2_500);
    expect(ledger.sequence).toBe(2_500);
  });

  test("advanceTo throws when going backward", () => {
    const ledger = new MockLedger({ startingSequence: 5_000 });
    expect(() => ledger.advanceTo(4_000)).toThrow(MockError);
  });

  test("advanceLedgers throws for negative value", () => {
    const ledger = new MockLedger();
    expect(() => ledger.advanceLedgers(-1)).toThrow(MockError);
  });
});

// ─── Contract Data — Basic CRUD ───────────────────────────────────────────────

describe("MockLedger — contract data CRUD", () => {
  test("setContractData and getContractData round-trip", () => {
    const ledger = new MockLedger({ startingSequence: 1_000 });
    ledger.setContractData(CONTRACT, "BALANCE", 5000n);
    const entry = ledger.getContractData(CONTRACT, "BALANCE");
    expect(entry).not.toBeNull();
    expect(entry!.value).toBe(5000n);
  });

  test("returns null for non-existent key", () => {
    const ledger = new MockLedger();
    expect(ledger.getContractData(CONTRACT, "MISSING")).toBeNull();
  });

  test("deleteContractData removes an entry", () => {
    const ledger = new MockLedger();
    ledger.setContractData(CONTRACT, "KEY", "value");
    expect(ledger.deleteContractData(CONTRACT, "KEY")).toBe(true);
    expect(ledger.getContractData(CONTRACT, "KEY")).toBeNull();
  });

  test("deleteContractData returns false for non-existent key", () => {
    const ledger = new MockLedger();
    expect(ledger.deleteContractData(CONTRACT, "GHOST")).toBe(false);
  });

  test("complex object keys are supported", () => {
    const ledger = new MockLedger();
    const key = { type: "AllowanceKey", from: "alice", spender: "bob" };
    ledger.setContractData(CONTRACT, key, 999n);
    expect(ledger.getContractData(CONTRACT, key)!.value).toBe(999n);
  });

  test("overwriting an existing entry updates the value", () => {
    const ledger = new MockLedger();
    ledger.setContractData(CONTRACT, "TOKEN", 100n);
    ledger.setContractData(CONTRACT, "TOKEN", 200n);
    expect(ledger.getContractData(CONTRACT, "TOKEN")!.value).toBe(200n);
  });
});

// ─── Expiration — Persistent ──────────────────────────────────────────────────

describe("MockLedger — persistent expiration", () => {
  test("persistent entry is alive before expiry", () => {
    const ledger = new MockLedger({ startingSequence: 1_000 });
    ledger.setContractData(CONTRACT, "P", "data", "persistent", { expiresAt: 2_000 });
    ledger.advanceLedgers(500);
    const entry = ledger.getContractData(CONTRACT, "P");
    expect(entry!.isExpired).toBe(false);
    expect(entry!.expiration).toBe(2_000);
  });

  test("persistent entry is expired after expiry", () => {
    const ledger = new MockLedger({ startingSequence: 1_000 });
    ledger.setContractData(CONTRACT, "P", "data", "persistent", { expiresAt: 1_100 });
    ledger.advanceLedgers(200); // now at 1200, past 1100
    const entry = ledger.getContractData(CONTRACT, "P");
    expect(entry!.isExpired).toBe(true);
  });

  test("expired persistent entry is restorable within window", () => {
    const ledger = new MockLedger({ startingSequence: 1_000 });
    ledger.setContractData(CONTRACT, "P", "data", "persistent", { expiresAt: 1_100 });
    ledger.advanceLedgers(200); // expired, but within restore window
    const entry = ledger.getContractData(CONTRACT, "P");
    expect(entry!.isRestorable).toBe(true);
  });

  test("expired persistent entry NOT restorable past restore window", () => {
    const ledger = new MockLedger({ startingSequence: 1_000 });
    const expiresAt = 1_100;
    ledger.setContractData(CONTRACT, "P", "data", "persistent", { expiresAt });
    ledger.advanceLedgers(PERSISTENT_RESTORE_WINDOW_LEDGERS + 200); // way past window
    const entry = ledger.getContractData(CONTRACT, "P");
    expect(entry!.isExpired).toBe(true);
    expect(entry!.isRestorable).toBe(false);
  });

  test("default persistent TTL is MIN_PERSISTENT_TTL", () => {
    const ledger = new MockLedger({ startingSequence: 1_000 });
    ledger.setContractData(CONTRACT, "P", "data", "persistent");
    const entry = ledger.getContractData(CONTRACT, "P");
    expect(entry!.expiration).toBe(1_000 + MIN_PERSISTENT_TTL);
  });
});

// ─── Expiration — Temporary ───────────────────────────────────────────────────

describe("MockLedger — temporary expiration", () => {
  test("temporary entry is alive before expiry", () => {
    const ledger = new MockLedger({ startingSequence: 1_000 });
    ledger.setContractData(CONTRACT, "T", "session", "temporary", { expiresAt: 1_050 });
    ledger.advanceLedgers(10);
    const entry = ledger.getContractData(CONTRACT, "T");
    expect(entry!.isExpired).toBe(false);
  });

  test("temporary entry is expired after expiry", () => {
    const ledger = new MockLedger({ startingSequence: 1_000 });
    ledger.setContractData(CONTRACT, "T", "session", "temporary", { expiresAt: 1_017 });
    ledger.advanceLedgers(20);
    const entry = ledger.getContractData(CONTRACT, "T");
    expect(entry!.isExpired).toBe(true);
    expect(entry!.isRestorable).toBe(false); // NEVER restorable
  });

  test("temporary entry restoration throws an error", () => {
    const ledger = new MockLedger({ startingSequence: 1_000 });
    ledger.setContractData(CONTRACT, "T", "session", "temporary", { expiresAt: 1_010 });
    ledger.advanceLedgers(20);
    expect(() => ledger.restoreContractData(CONTRACT, "T")).toThrow(MockError);
  });

  test("default temporary TTL is MIN_TEMPORARY_TTL", () => {
    const ledger = new MockLedger({ startingSequence: 1_000 });
    ledger.setContractData(CONTRACT, "T", "data", "temporary");
    const entry = ledger.getContractData(CONTRACT, "T");
    expect(entry!.expiration).toBe(1_000 + MIN_TEMPORARY_TTL);
  });
});

// ─── TTL Bump ────────────────────────────────────────────────────────────────

describe("MockLedger — TTL bumping", () => {
  test("bumpContractDataTTL extends expiry", () => {
    const ledger = new MockLedger({ startingSequence: 1_000 });
    ledger.setContractData(CONTRACT, "K", "v", "persistent", { expiresAt: 1_100 });
    ledger.bumpContractDataTTL(CONTRACT, "K", 500);
    const entry = ledger.getContractData(CONTRACT, "K");
    expect(entry!.expiration).toBeGreaterThan(1_100);
  });

  test("bumping a non-existent key returns false", () => {
    const ledger = new MockLedger();
    expect(ledger.bumpContractDataTTL(CONTRACT, "GHOST", 1000)).toBe(false);
  });

  test("bumped entry survives past original expiry", () => {
    const ledger = new MockLedger({ startingSequence: 1_000 });
    ledger.setContractData(CONTRACT, "K", "v", "persistent", { expiresAt: 1_050 });
    ledger.bumpContractDataTTL(CONTRACT, "K", 2_000); // bump by 2000 ledgers
    ledger.advanceLedgers(200); // advance past original expiry
    expect(ledger.getContractData(CONTRACT, "K")!.isExpired).toBe(false);
  });
});

// ─── Restore ─────────────────────────────────────────────────────────────────

describe("MockLedger — restore", () => {
  test("restoreContractData succeeds for expired persistent entry", () => {
    const ledger = new MockLedger({ startingSequence: 1_000 });
    ledger.setContractData(CONTRACT, "R", "v", "persistent", { expiresAt: 1_010 });
    ledger.advanceLedgers(50);
    const restored = ledger.restoreContractData(CONTRACT, "R");
    expect(restored).toBe(true);
    expect(ledger.getContractData(CONTRACT, "R")!.isExpired).toBe(false);
  });

  test("restoreContractData is a no-op for alive entries", () => {
    const ledger = new MockLedger({ startingSequence: 1_000 });
    ledger.setContractData(CONTRACT, "R", "v", "persistent", { expiresAt: 5_000 });
    const restored = ledger.restoreContractData(CONTRACT, "R");
    expect(restored).toBe(false); // not expired, nothing to do
  });

  test("restoreContractData returns false for missing key", () => {
    const ledger = new MockLedger();
    expect(ledger.restoreContractData(CONTRACT, "MISSING")).toBe(false);
  });
});

// ─── Expiration Analysis Helpers ─────────────────────────────────────────────

describe("MockLedger — getExpiredEntries / getEntriesExpiringWithin", () => {
  test("getExpiredEntries returns only expired entries", () => {
    const ledger = new MockLedger({ startingSequence: 1_000 });
    ledger.setContractData(CONTRACT, "alive", "v", "persistent", { expiresAt: 5_000 });
    ledger.setContractData(CONTRACT, "dead", "v", "persistent", { expiresAt: 900 }); // already expired
    const expired = ledger.getExpiredEntries();
    expect(expired).toHaveLength(1);
    expect(JSON.parse(expired[0].key)).toBe("dead");
  });

  test("getEntriesExpiringWithin returns entries expiring soon", () => {
    const ledger = new MockLedger({ startingSequence: 1_000 });
    ledger.setContractData(CONTRACT, "soon", "v", "persistent", { expiresAt: 1_100 }); // 100 left
    ledger.setContractData(CONTRACT, "later", "v", "persistent", { expiresAt: 5_000 }); // 4000 left
    const expiring = ledger.getEntriesExpiringWithin(200);
    expect(expiring).toHaveLength(1);
    expect(JSON.parse(expiring[0].key)).toBe("soon");
  });

  test("getContractEntries returns all entries for a contract", () => {
    const ledger = new MockLedger({ startingSequence: 1_000 });
    ledger.setContractData(CONTRACT, "A", 1n);
    ledger.setContractData(CONTRACT, "B", 2n);
    ledger.setContractData(CONTRACT, "C", 3n);
    expect(ledger.getContractEntries(CONTRACT)).toHaveLength(3);
  });
});

// ─── Account Mocking ─────────────────────────────────────────────────────────

describe("MockLedger — accounts", () => {
  test("setAccount and getAccount round-trip", () => {
    const ledger = new MockLedger();
    ledger.setAccount("GABC", { balance: 1_000_000n, sequence: 5n });
    const acc = ledger.getAccount("GABC");
    expect(acc!.balance).toBe(1_000_000n);
    expect(acc!.sequence).toBe(5n);
  });

  test("getAccount returns null for unknown account", () => {
    const ledger = new MockLedger();
    expect(ledger.getAccount("GXYZ")).toBeNull();
  });

  test("default account balance is 1000 XLM equivalent", () => {
    const ledger = new MockLedger();
    ledger.setAccount("GABC");
    expect(ledger.getAccount("GABC")!.balance).toBe(10_000_000_000n);
  });
});

// ─── Event Logging ────────────────────────────────────────────────────────────

describe("MockLedger — events", () => {
  test("emitEvent and getEvents", () => {
    const ledger = new MockLedger({ startingSequence: 1_000 });
    ledger.emitEvent(CONTRACT, ["transfer", "alice", "bob"], { amount: 100n });
    const events = ledger.getEvents(CONTRACT);
    expect(events).toHaveLength(1);
    expect(events[0].topics).toEqual(["transfer", "alice", "bob"]);
    expect(events[0].ledger).toBe(1_000);
  });

  test("getEvents without filter returns all events", () => {
    const ledger = new MockLedger();
    ledger.emitEvent("C1", ["a"], null);
    ledger.emitEvent("C2", ["b"], null);
    expect(ledger.getEvents()).toHaveLength(2);
  });

  test("clearEvents empties the log", () => {
    const ledger = new MockLedger();
    ledger.emitEvent(CONTRACT, ["x"], null);
    ledger.clearEvents();
    expect(ledger.getEvents()).toHaveLength(0);
  });
});

// ─── Reset ───────────────────────────────────────────────────────────────────

describe("MockLedger — reset", () => {
  test("reset clears all entries and resets sequence", () => {
    const ledger = new MockLedger({ startingSequence: 5_000 });
    ledger.setContractData(CONTRACT, "K", "v");
    ledger.setAccount("GABC");
    ledger.emitEvent(CONTRACT, ["x"], null);
    ledger.reset({ startingSequence: 1_000 });
    expect(ledger.sequence).toBe(1_000);
    expect(ledger.getContractData(CONTRACT, "K")).toBeNull();
    expect(ledger.getAccount("GABC")).toBeNull();
    expect(ledger.getEvents()).toHaveLength(0);
  });
});

// ─── Expiration Report ───────────────────────────────────────────────────────

describe("MockLedger — expirationReport", () => {
  test("generates a non-empty report when entries exist", () => {
    const ledger = new MockLedger({ startingSequence: 1_000 });
    ledger.setContractData(CONTRACT, "A", "data", "persistent", { expiresAt: 2_000 });
    const report = ledger.expirationReport();
    expect(report).toContain("MockLedger Expiration Report");
    expect(report).toContain("ALIVE");
  });

  test("report shows EXPIRING SOON for entries close to expiry", () => {
    const ledger = new MockLedger({ startingSequence: 1_000 });
    ledger.setContractData(CONTRACT, "S", "data", "persistent", { expiresAt: 1_500 }); // 500 ledgers = < 1 day
    const report = ledger.expirationReport();
    expect(report).toContain("EXPIRING SOON");
  });

  test("report mentions EXPIRED for expired entries", () => {
    const ledger = new MockLedger({ startingSequence: 1_000 });
    ledger.setContractData(CONTRACT, "E", "data", "persistent", { expiresAt: 900 });
    const report = ledger.expirationReport();
    expect(report).toContain("EXPIRED");
  });

  test("no-entries report shows placeholder", () => {
    const ledger = new MockLedger();
    const report = ledger.expirationReport();
    expect(report).toContain("no entries");
  });
});
