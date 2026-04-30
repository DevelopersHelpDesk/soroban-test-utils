/**
 * soroban-test-utils — Assertions
 *
 * A fluent assertion library tailored to Soroban contracts.
 * Works with any test runner (Jest, Mocha, Vitest, plain Node).
 *
 * Usage (standalone):
 *   import { expect } from 'soroban-test-utils';
 *   expect(result).toReturnValue(42n);
 *   expect(result).toHaveEmittedEvent({ topics: ['transfer'], data: { amount: 100n } });
 *
 * Usage (Jest integration):
 *   import 'soroban-test-utils/jest';  // registers custom matchers
 */

import { InvokeResult, ContractEvent, ResourceUsage, SimulationResult } from "../core/types";
import {
  MAX_CPU_INSTRUCTIONS,
  MAX_MEMORY_BYTES,
  MAX_LEDGER_READ_BYTES,
  MAX_LEDGER_WRITE_BYTES,
} from "../core/constants";
import { AssertionError } from "../utils/errors";

// ─── Result Wrapper ───────────────────────────────────────────────────────────

/**
 * Wraps an InvokeResult or SimulationResult in a fluent assertion chain.
 *
 * @example
 * const result = await client.invoke({ ... });
 * assertResult(result)
 *   .toReturnValue(42n)
 *   .toHaveEmittedEvent({ topics: ['transfer'] })
 *   .toUseFewerThanCpuInstructions(1_000_000);
 */
export function assertResult<T>(result: InvokeResult<T> | SimulationResult<T>): ResultAssertion<T> {
  return new ResultAssertion(result);
}

/** Alias for assertResult */
export const expect = assertResult;

// ─── ResultAssertion ─────────────────────────────────────────────────────────

export class ResultAssertion<T> {
  private readonly result: InvokeResult<T> | SimulationResult<T>;
  private readonly negated: boolean;

  constructor(result: InvokeResult<T> | SimulationResult<T>, negated = false) {
    this.result = result;
    this.negated = negated;
  }

  /** Negate the next assertion */
  get not(): ResultAssertion<T> {
    return new ResultAssertion(this.result, !this.negated);
  }

  // ─── Value Assertions ──────────────────────────────────────────────────────

  /**
   * Assert that the contract returned the expected value.
   * Uses deep equality via JSON for complex types.
   *
   * @example
   * assertResult(r).toReturnValue(100n);
   * assertResult(r).toReturnValue({ ok: true });
   */
  toReturnValue(expected: T): this {
    const actual = this.result.value;
    const passed = deepEqual(actual, expected);

    if (this.negated ? passed : !passed) {
      throw new AssertionError(
        `Expected return value ${this.negated ? "NOT " : ""}to equal:\n` +
        `  Expected: ${JSON.stringify(expected, jsonBigInt)}\n` +
        `  Actual:   ${JSON.stringify(actual, jsonBigInt)}`
      );
    }
    return this;
  }

  /**
   * Assert that the return value satisfies a predicate.
   *
   * @example
   * assertResult(r).toSatisfy(v => typeof v === 'bigint' && v > 0n);
   */
  toSatisfy(predicate: (value: T | undefined) => boolean, message?: string): this {
    const passed = predicate(this.result.value);
    if (this.negated ? passed : !passed) {
      throw new AssertionError(
        message ?? `Return value ${this.negated ? "" : "did not "}satisfy predicate.\nActual: ${JSON.stringify(this.result.value, jsonBigInt)}`
      );
    }
    return this;
  }

  /**
   * Assert the return value is a bigint equal to `expected`.
   * Accepts both bigint and number for convenience.
   */
  toReturnBigInt(expected: bigint | number): this {
    const exp = BigInt(expected);
    return this.toSatisfy(
      (v) => typeof v === "bigint" && v === exp,
      `Expected return value to be BigInt ${exp}, got: ${JSON.stringify(this.result.value, jsonBigInt)}`
    );
  }

  /**
   * Assert the contract returned a truthy value.
   */
  toBeTruthy(): this {
    const passed = !!this.result.value;
    if (this.negated ? passed : !passed) {
      throw new AssertionError(`Expected return value to be ${this.negated ? "falsy" : "truthy"}, got: ${JSON.stringify(this.result.value, jsonBigInt)}`);
    }
    return this;
  }

  /**
   * Assert the return value is null or undefined.
   */
  toBeEmpty(): this {
    const v = this.result.value;
    const passed = v === null || v === undefined;
    if (this.negated ? passed : !passed) {
      throw new AssertionError(`Expected return value to be ${this.negated ? "non-null" : "null/undefined"}, got: ${JSON.stringify(v, jsonBigInt)}`);
    }
    return this;
  }

  // ─── Simulation-specific ───────────────────────────────────────────────────

  /**
   * Assert the simulation succeeded.
   */
  toSucceed(): this {
    if ("success" in this.result) {
      const passed = this.result.success;
      if (this.negated ? passed : !passed) {
        throw new AssertionError(
          `Expected simulation to ${this.negated ? "fail" : "succeed"}` +
          (!passed && this.result.error ? `: ${this.result.error}` : "")
        );
      }
    }
    return this;
  }

  /**
   * Assert the simulation failed with an optional error substring match.
   */
  toFail(errorContains?: string): this {
    if ("success" in this.result) {
      const simResult = this.result as SimulationResult<T>;
      const failed = !simResult.success;
      const errorMatches = errorContains
        ? simResult.error?.includes(errorContains) ?? false
        : true;

      const passed = failed && errorMatches;
      if (this.negated ? passed : !passed) {
        throw new AssertionError(
          `Expected simulation to ${this.negated ? "succeed" : `fail${errorContains ? ` with "${errorContains}"` : ""}`}.\n` +
          `Actual error: ${simResult.error ?? "(none)"}`
        );
      }
    }
    return this;
  }

  // ─── Event Assertions ──────────────────────────────────────────────────────

  /**
   * Assert at least one event was emitted matching the given shape.
   * Partial matching — only the provided fields are checked.
   *
   * @example
   * assertResult(r).toHaveEmittedEvent({ topics: ['transfer', senderAddr] });
   * assertResult(r).toHaveEmittedEvent({ contractId: 'CXX...', data: { amount: 100n } });
   */
  toHaveEmittedEvent(shape: Partial<ContractEvent>): this {
    const events = (this.result as InvokeResult<T>).events ?? [];
    const matched = events.some((e) => eventMatches(e, shape));

    if (this.negated ? matched : !matched) {
      throw new AssertionError(
        `Expected ${this.negated ? "no" : "an"} event matching:\n` +
        `  ${JSON.stringify(shape, jsonBigInt)}\n` +
        `Emitted events (${events.length}):\n` +
        events.map((e, i) => `  [${i}] ${JSON.stringify(e, jsonBigInt)}`).join("\n")
      );
    }
    return this;
  }

  /**
   * Assert that exactly `count` events were emitted.
   */
  toHaveEmittedEventCount(count: number): this {
    const events = (this.result as InvokeResult<T>).events ?? [];
    const passed = events.length === count;
    if (this.negated ? passed : !passed) {
      throw new AssertionError(`Expected ${this.negated ? "not " : ""}${count} event(s), got ${events.length}`);
    }
    return this;
  }

  /**
   * Assert no events were emitted.
   */
  toHaveEmittedNoEvents(): this {
    return this.toHaveEmittedEventCount(0);
  }

  // ─── Resource Assertions ───────────────────────────────────────────────────

  /**
   * Assert CPU instruction usage is below a threshold.
   *
   * @example
   * assertResult(r).toUseFewerThanCpuInstructions(5_000_000);
   */
  toUseFewerThanCpuInstructions(max: number): this {
    const actual = this.result.resources.cpuInstructions;
    const passed = actual < max;
    if (this.negated ? passed : !passed) {
      throw new AssertionError(
        `Expected CPU instructions ${this.negated ? ">=" : "<"} ${max.toLocaleString()}.\nActual: ${actual.toLocaleString()} (${pct(actual, MAX_CPU_INSTRUCTIONS)}% of protocol max)`
      );
    }
    return this;
  }

  /**
   * Assert memory usage is below a threshold (bytes).
   */
  toUseFewerThanMemoryBytes(max: number): this {
    const actual = this.result.resources.memoryBytes;
    const passed = actual < max;
    if (this.negated ? passed : !passed) {
      throw new AssertionError(
        `Expected memory bytes ${this.negated ? ">=" : "<"} ${max.toLocaleString()}.\nActual: ${actual.toLocaleString()} (${pct(actual, MAX_MEMORY_BYTES)}% of protocol max)`
      );
    }
    return this;
  }

  /**
   * Assert ledger write bytes are below threshold.
   */
  toWriteFewerThanBytes(max: number): this {
    const actual = this.result.resources.ledgerWritesBytes;
    const passed = actual < max;
    if (this.negated ? passed : !passed) {
      throw new AssertionError(
        `Expected ledger write bytes ${this.negated ? ">=" : "<"} ${max.toLocaleString()}.\nActual: ${actual.toLocaleString()} (${pct(actual, MAX_LEDGER_WRITE_BYTES)}% of protocol max)`
      );
    }
    return this;
  }

  /**
   * Assert total fee is below a given amount in stroops.
   */
  toPayFewerThanStroops(maxStroops: number): this {
    const actual = this.result.resources.fees.total;
    const passed = actual < maxStroops;
    if (this.negated ? passed : !passed) {
      throw new AssertionError(
        `Expected fee ${this.negated ? ">=" : "<"} ${maxStroops} stroops.\nActual: ${actual} stroops (${(actual / 1e7).toFixed(7)} XLM)`
      );
    }
    return this;
  }

  /**
   * Assert that resource usage is within a percentage of the protocol limits.
   * A safety net for production readiness checks.
   *
   * @example
   * assertResult(r).toBeWithinResourceLimits(80); // must stay under 80% of all limits
   */
  toBeWithinResourceLimits(maxPercent = 90): this {
    const { resources } = this.result;
    const checks = [
      { name: "CPU instructions", actual: resources.cpuInstructions, max: MAX_CPU_INSTRUCTIONS },
      { name: "Memory bytes", actual: resources.memoryBytes, max: MAX_MEMORY_BYTES },
      { name: "Ledger read bytes", actual: resources.ledgerReadsBytes, max: MAX_LEDGER_READ_BYTES },
      { name: "Ledger write bytes", actual: resources.ledgerWritesBytes, max: MAX_LEDGER_WRITE_BYTES },
    ];

    const violations = checks.filter(
      (c) => c.max > 0 && pct(c.actual, c.max) > maxPercent
    );

    const passed = violations.length === 0;
    if (this.negated ? passed : !passed) {
      const detail = violations
        .map((v) => `  ${v.name}: ${v.actual.toLocaleString()} / ${v.max.toLocaleString()} (${pct(v.actual, v.max)}%)`)
        .join("\n");
      throw new AssertionError(
        `Expected all resources to ${this.negated ? "exceed" : "stay within"} ${maxPercent}% of limits.\nViolations:\n${detail}`
      );
    }
    return this;
  }
}

// ─── Standalone Contract State Assertions ────────────────────────────────────

/**
 * Assert that a ledger entry value equals the expected value.
 * Intended for use with client.getContractData().
 *
 * @example
 * const entry = await client.getContractData(contractId, 'BALANCE', 'persistent');
 * assertContractData(entry).toHaveValue(1000n);
 */
export function assertContractData(entry: { value: unknown; expiration?: number } | null) {
  return new ContractDataAssertion(entry);
}

export class ContractDataAssertion {
  constructor(
    private readonly entry: { value: unknown; expiration?: number } | null
  ) {}

  toExist(): this {
    if (!this.entry) throw new AssertionError("Expected contract data entry to exist, got null");
    return this;
  }

  toNotExist(): this {
    if (this.entry !== null) {
      throw new AssertionError(`Expected contract data to not exist, got: ${JSON.stringify(this.entry?.value, jsonBigInt)}`);
    }
    return this;
  }

  toHaveValue(expected: unknown): this {
    this.toExist();
    if (!deepEqual(this.entry!.value, expected)) {
      throw new AssertionError(
        `Contract data value mismatch.\n  Expected: ${JSON.stringify(expected, jsonBigInt)}\n  Actual:   ${JSON.stringify(this.entry!.value, jsonBigInt)}`
      );
    }
    return this;
  }

  toExpireAfterLedger(ledger: number): this {
    this.toExist();
    if (!this.entry!.expiration) {
      throw new AssertionError("Entry has no expiration data.");
    }
    if (this.entry!.expiration <= ledger) {
      throw new AssertionError(
        `Expected entry to expire after ledger ${ledger}, but it expires at ${this.entry!.expiration}`
      );
    }
    return this;
  }

  toBeExpiredBy(ledger: number): this {
    this.toExist();
    if (!this.entry!.expiration) {
      throw new AssertionError("Entry has no expiration data.");
    }
    if (this.entry!.expiration > ledger) {
      throw new AssertionError(
        `Expected entry to be expired by ledger ${ledger}, but it expires at ${this.entry!.expiration}`
      );
    }
    return this;
  }

  toHaveLedgersRemaining(atLeast: number, currentLedger: number): this {
    this.toExist();
    if (!this.entry!.expiration) {
      throw new AssertionError("Entry has no expiration data.");
    }
    const remaining = this.entry!.expiration - currentLedger;
    if (remaining < atLeast) {
      throw new AssertionError(
        `Expected at least ${atLeast} ledgers remaining, got ${remaining} (expires at ${this.entry!.expiration}, current: ${currentLedger})`
      );
    }
    return this;
  }
}

// ─── Jest Custom Matchers ─────────────────────────────────────────────────────

/**
 * Register custom Jest matchers.
 * Call this once in your Jest setup file:
 *   import { registerJestMatchers } from 'soroban-test-utils';
 *   registerJestMatchers();
 */
export function registerJestMatchers(): void {
  if (typeof expect === "undefined" || typeof (globalThis as any).expect?.extend !== "function") {
    console.warn("[soroban-test-utils] Jest `expect` not found. Matchers not registered.");
    return;
  }

  const jestExpect = (globalThis as any).expect;

  jestExpect.extend({
    toReturnSorobanValue(received: InvokeResult<unknown>, expected: unknown) {
      const passed = deepEqual(received.value, expected);
      return {
        pass: passed,
        message: () =>
          `Expected Soroban result to${passed ? " not" : ""} return ${JSON.stringify(expected, jsonBigInt)}\nReceived: ${JSON.stringify(received.value, jsonBigInt)}`,
      };
    },

    toHaveEmittedSorobanEvent(received: InvokeResult<unknown>, shape: Partial<ContractEvent>) {
      const matched = received.events?.some((e) => eventMatches(e, shape)) ?? false;
      return {
        pass: matched,
        message: () =>
          `Expected${matched ? " not" : ""} to have emitted event matching ${JSON.stringify(shape, jsonBigInt)}\nEvents: ${JSON.stringify(received.events, jsonBigInt)}`,
      };
    },

    toHaveCpuInstructionsBelow(received: InvokeResult<unknown> | SimulationResult<unknown>, max: number) {
      const actual = received.resources.cpuInstructions;
      const passed = actual < max;
      return {
        pass: passed,
        message: () => `Expected CPU instructions to${passed ? " not" : ""} be below ${max.toLocaleString()}, got ${actual.toLocaleString()}`,
      };
    },
  });
}

// ─── Internal Helpers ─────────────────────────────────────────────────────────

function deepEqual(a: unknown, b: unknown): boolean {
  // Handle bigint
  if (typeof a === "bigint" && typeof b === "bigint") return a === b;
  if (typeof a === "bigint" || typeof b === "bigint") return false;
  // Handle null/undefined
  if (a === b) return true;
  if (a === null || b === null || a === undefined || b === undefined) return false;
  // Handle objects
  if (typeof a === "object" && typeof b === "object") {
    const aJson = JSON.stringify(a, jsonBigInt);
    const bJson = JSON.stringify(b, jsonBigInt);
    return aJson === bJson;
  }
  return false;
}

function eventMatches(event: ContractEvent, shape: Partial<ContractEvent>): boolean {
  if (shape.contractId && event.contractId !== shape.contractId) return false;
  if (shape.ledger !== undefined && event.ledger !== shape.ledger) return false;
  if (shape.topics !== undefined) {
    if (!deepEqual(event.topics, shape.topics)) {
      // Partial topic prefix match
      const shapePrefixMatches = (shape.topics as unknown[]).every(
        (t, i) => deepEqual(event.topics[i], t)
      );
      if (!shapePrefixMatches) return false;
    }
  }
  if (shape.data !== undefined && !deepEqual(event.data, shape.data)) return false;
  return true;
}

function pct(value: number, max: number): number {
  if (max === 0) return 0;
  return Math.round((value / max) * 100);
}

function jsonBigInt(_key: string, value: unknown): unknown {
  if (typeof value === "bigint") return value.toString() + "n";
  return value;
}
