/**
 * Tests: Assertions
 */

import { assertResult, assertContractData, ResultAssertion } from "../src/assertions/index";
import { InvokeResult, SimulationResult } from "../src/core/types";
import { AssertionError } from "../src/utils/errors";

// ─── Helpers ──────────────────────────────────────────────────────────────────

function makeResult<T>(value: T, overrides: Partial<InvokeResult<T>> = {}): InvokeResult<T> {
  return {
    value,
    rawReturnValue: "",
    ledger: 1000,
    resources: {
      cpuInstructions: 1_000_000,
      memoryBytes: 500_000,
      ledgerReadsBytes: 1_000,
      ledgerWritesBytes: 500,
      ledgerReadEntries: 2,
      ledgerWriteEntries: 1,
      transactionSizeBytes: 200,
      fees: {
        total: 1_000,
        base: 100,
        refundable: 450,
        nonRefundable: 450,
        computeFee: 0,
        ledgerAccessFee: 0,
        historyFee: 0,
        networkFee: 0,
      },
    },
    txHash: "abc123",
    events: [],
    ...overrides,
  };
}

function makeSim<T>(value: T, success = true): SimulationResult<T> {
  return {
    success,
    value: success ? value : undefined,
    error: success ? undefined : "Contract execution failed",
    resources: {
      cpuInstructions: 500_000,
      memoryBytes: 200_000,
      ledgerReadsBytes: 500,
      ledgerWritesBytes: 200,
      ledgerReadEntries: 1,
      ledgerWriteEntries: 0,
      transactionSizeBytes: 100,
      fees: {
        total: 500, base: 100, refundable: 200, nonRefundable: 200,
        computeFee: 0, ledgerAccessFee: 0, historyFee: 0, networkFee: 0,
      },
    },
    authEntries: [],
    stateChanges: [],
  };
}

// ─── Return Value Assertions ──────────────────────────────────────────────────

describe("assertResult — return value", () => {
  test("toReturnValue passes for matching value", () => {
    expect(() => assertResult(makeResult(42n)).toReturnValue(42n)).not.toThrow();
  });

  test("toReturnValue throws for mismatched value", () => {
    expect(() => assertResult(makeResult(42n)).toReturnValue(99n)).toThrow(AssertionError);
  });

  test("toReturnValue passes for object deep equality", () => {
    const obj = { name: "alice", balance: 1000n };
    expect(() => assertResult(makeResult(obj)).toReturnValue({ name: "alice", balance: 1000n })).not.toThrow();
  });

  test("toReturnBigInt passes for matching bigint", () => {
    expect(() => assertResult(makeResult(500n)).toReturnBigInt(500)).not.toThrow();
  });

  test("toReturnBigInt fails for wrong bigint", () => {
    expect(() => assertResult(makeResult(500n)).toReturnBigInt(999)).toThrow(AssertionError);
  });

  test("toBeTruthy passes for truthy value", () => {
    expect(() => assertResult(makeResult("hello")).toBeTruthy()).not.toThrow();
  });

  test("toBeTruthy fails for falsy value", () => {
    expect(() => assertResult(makeResult(null as unknown)).toBeTruthy()).toThrow(AssertionError);
  });

  test("toBeEmpty passes for null", () => {
    expect(() => assertResult(makeResult(null as unknown)).toBeEmpty()).not.toThrow();
  });

  test("not.toReturnValue passes for different value", () => {
    expect(() => assertResult(makeResult(1n)).not.toReturnValue(2n)).not.toThrow();
  });

  test("not.toReturnValue throws for same value", () => {
    expect(() => assertResult(makeResult(1n)).not.toReturnValue(1n)).toThrow(AssertionError);
  });

  test("toSatisfy passes when predicate returns true", () => {
    expect(() =>
      assertResult(makeResult(50n)).toSatisfy((v) => typeof v === "bigint" && v > 0n)
    ).not.toThrow();
  });
});

// ─── Simulation Assertions ────────────────────────────────────────────────────

describe("assertResult — simulation", () => {
  test("toSucceed passes for successful simulation", () => {
    expect(() => assertResult(makeSim(42n, true)).toSucceed()).not.toThrow();
  });

  test("toSucceed throws for failed simulation", () => {
    expect(() => assertResult(makeSim(42n, false)).toSucceed()).toThrow(AssertionError);
  });

  test("toFail passes for failed simulation", () => {
    expect(() => assertResult(makeSim(null, false)).toFail()).not.toThrow();
  });

  test("toFail with error substring passes", () => {
    expect(() => assertResult(makeSim(null, false)).toFail("execution failed")).not.toThrow();
  });

  test("toFail with wrong error substring fails", () => {
    expect(() => assertResult(makeSim(null, false)).toFail("auth error")).toThrow(AssertionError);
  });
});

// ─── Event Assertions ────────────────────────────────────────────────────────

describe("assertResult — events", () => {
  const resultWithEvents = makeResult("ok", {
    events: [
      {
        contractId: "CTEST",
        topics: ["transfer", "alice", "bob"],
        data: { amount: 100n },
        rawXdr: "raw",
        ledger: 1000,
      },
      {
        contractId: "CTEST",
        topics: ["mint"],
        data: { amount: 50n },
        rawXdr: "raw2",
        ledger: 1000,
      },
    ],
  });

  test("toHaveEmittedEvent passes for matching event", () => {
    expect(() =>
      assertResult(resultWithEvents).toHaveEmittedEvent({ topics: ["transfer", "alice", "bob"] })
    ).not.toThrow();
  });

  test("toHaveEmittedEvent fails for non-matching event", () => {
    expect(() =>
      assertResult(resultWithEvents).toHaveEmittedEvent({ topics: ["burn"] })
    ).toThrow(AssertionError);
  });

  test("toHaveEmittedEventCount passes for correct count", () => {
    expect(() => assertResult(resultWithEvents).toHaveEmittedEventCount(2)).not.toThrow();
  });

  test("toHaveEmittedEventCount fails for wrong count", () => {
    expect(() => assertResult(resultWithEvents).toHaveEmittedEventCount(5)).toThrow(AssertionError);
  });

  test("toHaveEmittedNoEvents passes for empty events", () => {
    expect(() => assertResult(makeResult("ok")).toHaveEmittedNoEvents()).not.toThrow();
  });

  test("toHaveEmittedNoEvents fails when events exist", () => {
    expect(() => assertResult(resultWithEvents).toHaveEmittedNoEvents()).toThrow(AssertionError);
  });
});

// ─── Resource Assertions ──────────────────────────────────────────────────────

describe("assertResult — resources", () => {
  test("toUseFewerThanCpuInstructions passes when under limit", () => {
    expect(() =>
      assertResult(makeResult("ok")).toUseFewerThanCpuInstructions(5_000_000)
    ).not.toThrow();
  });

  test("toUseFewerThanCpuInstructions fails when over limit", () => {
    expect(() =>
      assertResult(makeResult("ok")).toUseFewerThanCpuInstructions(500_000)
    ).toThrow(AssertionError);
  });

  test("toPayFewerThanStroops passes when fee is lower", () => {
    expect(() =>
      assertResult(makeResult("ok")).toPayFewerThanStroops(5_000)
    ).not.toThrow();
  });

  test("toBeWithinResourceLimits passes well within limits", () => {
    expect(() =>
      assertResult(makeResult("ok")).toBeWithinResourceLimits(90)
    ).not.toThrow();
  });
});

// ─── Contract Data Assertions ────────────────────────────────────────────────

describe("assertContractData", () => {
  test("toExist passes for non-null entry", () => {
    expect(() =>
      assertContractData({ value: 100n, expiration: 2000 }).toExist()
    ).not.toThrow();
  });

  test("toExist throws for null entry", () => {
    expect(() => assertContractData(null).toExist()).toThrow(AssertionError);
  });

  test("toNotExist passes for null", () => {
    expect(() => assertContractData(null).toNotExist()).not.toThrow();
  });

  test("toHaveValue passes for matching value", () => {
    expect(() =>
      assertContractData({ value: 42n }).toHaveValue(42n)
    ).not.toThrow();
  });

  test("toHaveValue fails for mismatched value", () => {
    expect(() =>
      assertContractData({ value: 42n }).toHaveValue(99n)
    ).toThrow(AssertionError);
  });

  test("toExpireAfterLedger passes when expiry is after ledger", () => {
    expect(() =>
      assertContractData({ value: "data", expiration: 5000 }).toExpireAfterLedger(4000)
    ).not.toThrow();
  });

  test("toExpireAfterLedger fails when expiry is before ledger", () => {
    expect(() =>
      assertContractData({ value: "data", expiration: 3000 }).toExpireAfterLedger(4000)
    ).toThrow(AssertionError);
  });

  test("toBeExpiredBy passes when expiry is before given ledger", () => {
    expect(() =>
      assertContractData({ value: "data", expiration: 1000 }).toBeExpiredBy(2000)
    ).not.toThrow();
  });

  test("toHaveLedgersRemaining passes when enough ledgers remain", () => {
    expect(() =>
      assertContractData({ value: "x", expiration: 2000 }).toHaveLedgersRemaining(500, 1000)
    ).not.toThrow();
  });

  test("toHaveLedgersRemaining fails when too few remain", () => {
    expect(() =>
      assertContractData({ value: "x", expiration: 1100 }).toHaveLedgersRemaining(500, 1000)
    ).toThrow(AssertionError);
  });
});

// ─── Chaining ────────────────────────────────────────────────────────────────

describe("assertResult — chaining", () => {
  test("multiple assertions can be chained", () => {
    const result = makeResult(100n, {
      events: [{ contractId: "C1", topics: ["event"], data: null, rawXdr: "", ledger: 1000 }],
    });

    expect(() =>
      assertResult(result)
        .toReturnBigInt(100)
        .toHaveEmittedEventCount(1)
        .toUseFewerThanCpuInstructions(10_000_000)
        .toBeTruthy()
    ).not.toThrow();
  });
});
