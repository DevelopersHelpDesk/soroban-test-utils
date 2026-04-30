/**
 * Tests: ResourceProfiler
 */

import { ResourceProfiler } from "../src/utils/profiler";
import { ResourceUsage } from "../src/core/types";

// ─── Helpers ──────────────────────────────────────────────────────────────────

function makeResources(overrides: Partial<ResourceUsage> = {}): ResourceUsage {
  return {
    cpuInstructions: 1_000_000,
    memoryBytes: 500_000,
    ledgerReadsBytes: 2_000,
    ledgerWritesBytes: 1_000,
    ledgerReadEntries: 3,
    ledgerWriteEntries: 1,
    transactionSizeBytes: 300,
    fees: {
      total: 2_000,
      base: 100,
      refundable: 950,
      nonRefundable: 950,
      computeFee: 0,
      ledgerAccessFee: 0,
      historyFee: 0,
      networkFee: 0,
    },
    ...overrides,
  };
}

// ─── record / get ─────────────────────────────────────────────────────────────

describe("ResourceProfiler — record / get", () => {
  test("records and retrieves a profile by label", () => {
    const profiler = new ResourceProfiler();
    const resources = makeResources();
    profiler.record("mint_v1", resources);
    const record = profiler.get("mint_v1");
    expect(record).not.toBeUndefined();
    expect(record!.label).toBe("mint_v1");
    expect(record!.resources.cpuInstructions).toBe(1_000_000);
  });

  test("get returns undefined for unknown label", () => {
    const profiler = new ResourceProfiler();
    expect(profiler.get("nonexistent")).toBeUndefined();
  });

  test("overwriting a label replaces the record", () => {
    const profiler = new ResourceProfiler();
    profiler.record("label", makeResources({ cpuInstructions: 100 }));
    profiler.record("label", makeResources({ cpuInstructions: 999 }));
    expect(profiler.get("label")!.resources.cpuInstructions).toBe(999);
  });

  test("record returns the profiler for chaining", () => {
    const profiler = new ResourceProfiler();
    const result = profiler.record("a", makeResources()).record("b", makeResources());
    expect(result).toBe(profiler);
  });

  test("timestamp is recorded approximately now", () => {
    const profiler = new ResourceProfiler();
    const before = Date.now();
    profiler.record("ts_test", makeResources());
    const after = Date.now();
    const ts = profiler.get("ts_test")!.timestamp;
    expect(ts).toBeGreaterThanOrEqual(before);
    expect(ts).toBeLessThanOrEqual(after);
  });
});

// ─── compare ─────────────────────────────────────────────────────────────────

describe("ResourceProfiler — compare", () => {
  test("throws if baseline label not found", () => {
    const profiler = new ResourceProfiler();
    profiler.record("b", makeResources());
    expect(() => profiler.compare("missing", "b")).toThrow("No profile recorded for label: missing");
  });

  test("throws if comparison label not found", () => {
    const profiler = new ResourceProfiler();
    profiler.record("a", makeResources());
    expect(() => profiler.compare("a", "missing")).toThrow("No profile recorded for label: missing");
  });

  test("verdict is improved when comparison uses fewer resources", () => {
    const profiler = new ResourceProfiler();
    profiler.record("v1", makeResources({ cpuInstructions: 5_000_000 }));
    profiler.record("v2", makeResources({ cpuInstructions: 1_000_000 }));
    const result = profiler.compare("v1", "v2");
    expect(result.verdict).toBe("improved");
  });

  test("verdict is regressed when comparison uses more resources", () => {
    const profiler = new ResourceProfiler();
    profiler.record("v1", makeResources({ cpuInstructions: 1_000_000 }));
    profiler.record("v2", makeResources({ cpuInstructions: 9_000_000 }));
    const result = profiler.compare("v1", "v2");
    expect(result.verdict).toBe("regressed");
  });

  test("verdict is neutral when resources are identical", () => {
    const profiler = new ResourceProfiler();
    const r = makeResources();
    profiler.record("v1", r);
    profiler.record("v2", { ...r });
    const result = profiler.compare("v1", "v2");
    expect(result.verdict).toBe("neutral");
  });

  test("deltas include all expected metrics", () => {
    const profiler = new ResourceProfiler();
    profiler.record("v1", makeResources());
    profiler.record("v2", makeResources());
    const result = profiler.compare("v1", "v2");
    const metricNames = result.deltas.map((d) => d.metric);
    expect(metricNames).toContain("CPU Instructions");
    expect(metricNames).toContain("Memory Bytes");
    expect(metricNames).toContain("Ledger Read Bytes");
    expect(metricNames).toContain("Ledger Write Bytes");
    expect(metricNames).toContain("Total Fee (stroops)");
  });

  test("delta values are correct", () => {
    const profiler = new ResourceProfiler();
    profiler.record("v1", makeResources({ cpuInstructions: 2_000_000 }));
    profiler.record("v2", makeResources({ cpuInstructions: 1_000_000 }));
    const result = profiler.compare("v1", "v2");
    const cpuDelta = result.deltas.find((d) => d.metric === "CPU Instructions")!;
    expect(cpuDelta.delta).toBe(-1_000_000);
    expect(cpuDelta.deltaPercent).toBe(-50);
    expect(cpuDelta.direction).toBe("better");
  });

  test("delta direction is worse when cpu increases", () => {
    const profiler = new ResourceProfiler();
    profiler.record("v1", makeResources({ cpuInstructions: 1_000_000 }));
    profiler.record("v2", makeResources({ cpuInstructions: 3_000_000 }));
    const result = profiler.compare("v1", "v2");
    const cpuDelta = result.deltas.find((d) => d.metric === "CPU Instructions")!;
    expect(cpuDelta.direction).toBe("worse");
  });

  test("summary string includes both labels and verdict", () => {
    const profiler = new ResourceProfiler();
    profiler.record("mint_v1", makeResources());
    profiler.record("mint_v2", makeResources({ cpuInstructions: 500_000 }));
    const result = profiler.compare("mint_v1", "mint_v2");
    expect(result.summary).toContain("mint_v1");
    expect(result.summary).toContain("mint_v2");
    expect(result.summary).toContain("IMPROVED");
  });

  test("fee regression is detected", () => {
    const profiler = new ResourceProfiler();
    profiler.record("cheap", makeResources({ fees: { total: 500, base: 100, refundable: 200, nonRefundable: 200, computeFee: 0, ledgerAccessFee: 0, historyFee: 0, networkFee: 0 } }));
    profiler.record("expensive", makeResources({ fees: { total: 50_000, base: 100, refundable: 24_950, nonRefundable: 24_950, computeFee: 0, ledgerAccessFee: 0, historyFee: 0, networkFee: 0 } }));
    const result = profiler.compare("cheap", "expensive");
    const feeDelta = result.deltas.find((d) => d.metric === "Total Fee (stroops)")!;
    expect(feeDelta.direction).toBe("worse");
  });
});

// ─── report ──────────────────────────────────────────────────────────────────

describe("ResourceProfiler — report", () => {
  test("throws for unknown label", () => {
    const profiler = new ResourceProfiler();
    expect(() => profiler.report("nope")).toThrow("No profile recorded for label: nope");
  });

  test("report contains label and key metric names", () => {
    const profiler = new ResourceProfiler();
    profiler.record("transfer", makeResources());
    const output = profiler.report("transfer");
    expect(output).toContain("transfer");
    expect(output).toContain("CPU Instructions");
    expect(output).toContain("Memory Bytes");
    expect(output).toContain("Ledger Read Bytes");
    expect(output).toContain("Ledger Write Bytes");
    expect(output).toContain("Fees:");
  });

  test("report shows XLM equivalent for fees", () => {
    const profiler = new ResourceProfiler();
    profiler.record("op", makeResources());
    const output = profiler.report("op");
    expect(output).toContain("XLM");
  });

  test("report shows progress bars", () => {
    const profiler = new ResourceProfiler();
    profiler.record("op", makeResources());
    const output = profiler.report("op");
    expect(output).toMatch(/[█░]/); // bar characters
  });
});

// ─── reportAll ───────────────────────────────────────────────────────────────

describe("ResourceProfiler — reportAll", () => {
  test("returns placeholder when no profiles", () => {
    const profiler = new ResourceProfiler();
    expect(profiler.reportAll()).toContain("no profiles");
  });

  test("contains all recorded labels", () => {
    const profiler = new ResourceProfiler();
    profiler.record("alpha", makeResources());
    profiler.record("beta", makeResources());
    const output = profiler.reportAll();
    expect(output).toContain("alpha");
    expect(output).toContain("beta");
  });
});

// ─── assertWithinLimits ───────────────────────────────────────────────────────

describe("ResourceProfiler — assertWithinLimits", () => {
  test("does not throw when within limits", () => {
    const profiler = new ResourceProfiler();
    profiler.record("safe", makeResources()); // ~1% of limits
    expect(() => profiler.assertWithinLimits("safe", 80)).not.toThrow();
  });

  test("throws when CPU exceeds threshold", () => {
    const profiler = new ResourceProfiler();
    // MAX_CPU_INSTRUCTIONS = 100_000_000; 90% = 90_000_000
    profiler.record("heavy", makeResources({ cpuInstructions: 95_000_000 }));
    expect(() => profiler.assertWithinLimits("heavy", 80)).toThrow();
  });

  test("throws for unknown label", () => {
    const profiler = new ResourceProfiler();
    expect(() => profiler.assertWithinLimits("ghost")).toThrow("No profile recorded");
  });

  test("error message includes the violating metric", () => {
    const profiler = new ResourceProfiler();
    profiler.record("bad", makeResources({ cpuInstructions: 99_000_000 }));
    let msg = "";
    try {
      profiler.assertWithinLimits("bad", 80);
    } catch (e) {
      msg = (e as Error).message;
    }
    expect(msg).toContain("CPU Instructions");
  });
});

// ─── clear ───────────────────────────────────────────────────────────────────

describe("ResourceProfiler — clear", () => {
  test("clear removes all records", () => {
    const profiler = new ResourceProfiler();
    profiler.record("a", makeResources());
    profiler.record("b", makeResources());
    profiler.clear();
    expect(profiler.get("a")).toBeUndefined();
    expect(profiler.get("b")).toBeUndefined();
    expect(profiler.reportAll()).toContain("no profiles");
  });
});
