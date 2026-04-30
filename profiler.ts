/**
 * soroban-test-utils — ResourceProfiler
 *
 * Profile and compare resource consumption across contract invocations.
 * Useful for: regression testing, optimization tracking, and catching
 * fee explosions before they hit production.
 *
 * Usage:
 *   const profiler = new ResourceProfiler();
 *   const result = await client.invoke({ ... });
 *   profiler.record('transfer_v1', result.resources);
 *   profiler.record('transfer_v2', result2.resources);
 *   console.log(profiler.compare('transfer_v1', 'transfer_v2'));
 */

import { ResourceUsage } from "../core/types";
import {
  MAX_CPU_INSTRUCTIONS,
  MAX_MEMORY_BYTES,
  MAX_LEDGER_READ_BYTES,
  MAX_LEDGER_WRITE_BYTES,
  STROOPS_PER_XLM,
} from "../core/constants";

// ─── Types ────────────────────────────────────────────────────────────────────

export interface ProfileRecord {
  label: string;
  resources: ResourceUsage;
  timestamp: number;
}

export interface ComparisonResult {
  baseline: string;
  comparison: string;
  deltas: ResourceDelta[];
  verdict: "improved" | "regressed" | "neutral";
  summary: string;
}

export interface ResourceDelta {
  metric: string;
  baseline: number;
  comparison: number;
  delta: number;
  deltaPercent: number;
  direction: "better" | "worse" | "neutral";
}

// ─── ResourceProfiler ─────────────────────────────────────────────────────────

export class ResourceProfiler {
  private readonly records = new Map<string, ProfileRecord>();

  /**
   * Record resource usage under a label.
   *
   * @example
   * profiler.record('mint_v1', result.resources);
   */
  record(label: string, resources: ResourceUsage): this {
    this.records.set(label, { label, resources, timestamp: Date.now() });
    return this;
  }

  /**
   * Get a recorded profile by label.
   */
  get(label: string): ProfileRecord | undefined {
    return this.records.get(label);
  }

  /**
   * Compare two recorded profiles.
   * Negative delta = fewer resources = improvement.
   *
   * @example
   * const diff = profiler.compare('mint_v1', 'mint_v2');
   * console.log(diff.summary);
   */
  compare(baselineLabel: string, comparisonLabel: string): ComparisonResult {
    const baseline = this.records.get(baselineLabel);
    const comparison = this.records.get(comparisonLabel);

    if (!baseline) throw new Error(`No profile recorded for label: ${baselineLabel}`);
    if (!comparison) throw new Error(`No profile recorded for label: ${comparisonLabel}`);

    const metrics: Array<{ name: string; key: keyof Omit<ResourceUsage, "fees">; lowerIsBetter: boolean }> = [
      { name: "CPU Instructions", key: "cpuInstructions", lowerIsBetter: true },
      { name: "Memory Bytes", key: "memoryBytes", lowerIsBetter: true },
      { name: "Ledger Read Bytes", key: "ledgerReadsBytes", lowerIsBetter: true },
      { name: "Ledger Write Bytes", key: "ledgerWritesBytes", lowerIsBetter: true },
      { name: "Ledger Read Entries", key: "ledgerReadEntries", lowerIsBetter: true },
      { name: "Ledger Write Entries", key: "ledgerWriteEntries", lowerIsBetter: true },
    ];

    const deltas: ResourceDelta[] = metrics.map(({ name, key, lowerIsBetter }) => {
      const b = baseline.resources[key] as number;
      const c = comparison.resources[key] as number;
      const delta = c - b;
      const deltaPercent = b === 0 ? 0 : Math.round((delta / b) * 100);
      const direction: ResourceDelta["direction"] =
        delta === 0
          ? "neutral"
          : (delta < 0 && lowerIsBetter) || (delta > 0 && !lowerIsBetter)
          ? "better"
          : "worse";

      return { metric: name, baseline: b, comparison: c, delta, deltaPercent, direction };
    });

    // Also compare fees
    const bFee = baseline.resources.fees.total;
    const cFee = comparison.resources.fees.total;
    deltas.push({
      metric: "Total Fee (stroops)",
      baseline: bFee,
      comparison: cFee,
      delta: cFee - bFee,
      deltaPercent: bFee === 0 ? 0 : Math.round(((cFee - bFee) / bFee) * 100),
      direction: cFee < bFee ? "better" : cFee > bFee ? "worse" : "neutral",
    });

    const improvements = deltas.filter((d) => d.direction === "better").length;
    const regressions = deltas.filter((d) => d.direction === "worse").length;
    const verdict: ComparisonResult["verdict"] =
      improvements > regressions ? "improved" : regressions > improvements ? "regressed" : "neutral";

    const summary = this._formatComparison(baselineLabel, comparisonLabel, deltas, verdict);

    return { baseline: baselineLabel, comparison: comparisonLabel, deltas, verdict, summary };
  }

  /**
   * Generate a full text report of a single recorded profile.
   *
   * @example
   * console.log(profiler.report('mint_v1'));
   */
  report(label: string): string {
    const record = this.records.get(label);
    if (!record) throw new Error(`No profile recorded for label: ${label}`);

    const { resources } = record;
    const lines = [
      `Resource Profile: ${label}`,
      "─".repeat(50),
      formatResourceLine("CPU Instructions", resources.cpuInstructions, MAX_CPU_INSTRUCTIONS),
      formatResourceLine("Memory Bytes", resources.memoryBytes, MAX_MEMORY_BYTES),
      formatResourceLine("Ledger Read Bytes", resources.ledgerReadsBytes, MAX_LEDGER_READ_BYTES),
      formatResourceLine("Ledger Write Bytes", resources.ledgerWritesBytes, MAX_LEDGER_WRITE_BYTES),
      formatResourceLine("Ledger Read Entries", resources.ledgerReadEntries, 40),
      formatResourceLine("Ledger Write Entries", resources.ledgerWriteEntries, 25),
      "",
      "Fees:",
      `  Total:        ${resources.fees.total} stroops (${(resources.fees.total / STROOPS_PER_XLM).toFixed(7)} XLM)`,
      `  Refundable:   ${resources.fees.refundable} stroops`,
      `  Non-refund:   ${resources.fees.nonRefundable} stroops`,
    ];

    return lines.join("\n");
  }

  /**
   * Report all recorded profiles as a table.
   */
  reportAll(): string {
    if (this.records.size === 0) return "(no profiles recorded)";
    return [...this.records.keys()].map((k) => this.report(k)).join("\n\n");
  }

  /**
   * Assert that a recorded profile stays within a percentage of protocol limits.
   * Throws if any resource exceeds the threshold.
   */
  assertWithinLimits(label: string, maxPercent = 80): void {
    const record = this.records.get(label);
    if (!record) throw new Error(`No profile recorded for label: ${label}`);

    const checks = [
      { name: "CPU Instructions", actual: record.resources.cpuInstructions, max: MAX_CPU_INSTRUCTIONS },
      { name: "Memory Bytes", actual: record.resources.memoryBytes, max: MAX_MEMORY_BYTES },
      { name: "Ledger Read Bytes", actual: record.resources.ledgerReadsBytes, max: MAX_LEDGER_READ_BYTES },
      { name: "Ledger Write Bytes", actual: record.resources.ledgerWritesBytes, max: MAX_LEDGER_WRITE_BYTES },
    ];

    const violations = checks.filter((c) => c.max > 0 && (c.actual / c.max) * 100 > maxPercent);

    if (violations.length > 0) {
      const detail = violations
        .map((v) => `  ${v.name}: ${v.actual.toLocaleString()} / ${v.max.toLocaleString()} (${Math.round((v.actual / v.max) * 100)}%)`)
        .join("\n");
      throw new Error(`Profile "${label}" exceeds ${maxPercent}% of protocol limits:\n${detail}`);
    }
  }

  /** Clear all recorded profiles */
  clear(): void {
    this.records.clear();
  }

  // ─── Internal ─────────────────────────────────────────────────────────────

  private _formatComparison(
    baselineLabel: string,
    comparisonLabel: string,
    deltas: ResourceDelta[],
    verdict: ComparisonResult["verdict"]
  ): string {
    const lines = [
      `Comparison: ${baselineLabel} → ${comparisonLabel}`,
      `Verdict: ${verdict === "improved" ? "✅ IMPROVED" : verdict === "regressed" ? "❌ REGRESSED" : "➖ NEUTRAL"}`,
      "─".repeat(60),
    ];

    for (const d of deltas) {
      const icon = d.direction === "better" ? "✅" : d.direction === "worse" ? "❌" : "➖";
      const sign = d.delta > 0 ? "+" : "";
      lines.push(
        `${icon} ${d.metric.padEnd(25)} ${d.baseline.toLocaleString().padStart(12)} → ${d.comparison.toLocaleString().padStart(12)}  (${sign}${d.deltaPercent}%)`
      );
    }

    return lines.join("\n");
  }
}

// ─── Helpers ──────────────────────────────────────────────────────────────────

function formatResourceLine(name: string, value: number, max: number): string {
  const pct = max > 0 ? Math.round((value / max) * 100) : 0;
  const bar = "█".repeat(Math.min(20, Math.round(pct / 5)));
  const paddedBar = bar.padEnd(20, "░");
  return `  ${name.padEnd(22)} ${value.toLocaleString().padStart(12)}  [${paddedBar}] ${pct}%`;
}
