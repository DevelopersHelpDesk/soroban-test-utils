/**
 * soroban-test-utils — Usage Examples
 *
 * Annotated examples of the most common testing patterns.
 * These are illustrative — they reference a real testnet contract
 * that won't exist on your machine. Copy the patterns into your own tests.
 */

import {
  // Core client
  SorobanTestClient,

  // Mock environment
  MockLedger,

  // Assertions
  assertResult,
  assertContractData,
  registerJestMatchers,

  // Expiration
  ExpirationSimulator,
  ExpirationAnalyzer,
  buildExpirationScenario,
  ledgersToTime,
  timeToLedgers,
  isExpired,
  isRestorable,

  // Profiler
  ResourceProfiler,

  // Constants
  NETWORK,
  LEDGERS_PER_DAY,
  MIN_TEMPORARY_TTL,
  STROOPS_PER_XLM,
} from "../src/index";

// ─── 1. Testnet Integration Test (requires running testnet) ───────────────────
//
// This shows the full lifecycle: fund → deploy → invoke → assert.
// Skip in CI if no testnet access. Use MockLedger for pure unit tests.

async function example_integration() {
  // Create a client pointed at testnet
  const client = await SorobanTestClient.create("testnet");

  // Fund a fresh keypair via Friendbot
  const deployer = await client.generateFundedKeypair();
  console.log("Funded:", deployer.publicKey());

  // Deploy a contract (provide path to your compiled .wasm)
  const deployed = await client.deploy({
    wasm: "./target/wasm32-unknown-unknown/release/my_token.wasm",
    deployer,
    salt: "cafebabe00000000000000000000000000000000000000000000000000000000",
  });
  console.log("Contract ID:", deployed.contractId);
  console.log("Wasm Hash:", deployed.wasmHash);
  console.log("Deployed at ledger:", deployed.deployedAtLedger);

  // Invoke the contract
  const result = await client.invoke<bigint>({
    contractId: deployed.contractId,
    method: "balance",
    args: [deployer.publicKey()],
    caller: deployer,
  });

  // Fluent assertions on the result
  assertResult(result)
    .toReturnBigInt(0)                         // initial balance is 0
    .toHaveEmittedNoEvents()                   // no events on a balance read
    .toUseFewerThanCpuInstructions(5_000_000)  // cheap operation
    .toBeWithinResourceLimits(80);             // under 80% of all protocol limits

  // Read contract state directly
  const balanceEntry = await client.getContractData(
    deployed.contractId,
    { tag: "Balance", address: deployer.publicKey() },
    "persistent"
  );

  assertContractData(balanceEntry)
    .toExist()
    .toHaveValue(0n)
    .toHaveLedgersRemaining(1_000, await client.getCurrentLedger());

  console.log("All assertions passed!");
}

// ─── 2. Pure Offline Unit Tests with MockLedger ───────────────────────────────
//
// No network. No RPC. Fast. Deterministic.
// Use this pattern for testing your contract's state logic locally.

function example_mock_ledger_unit_tests() {
  // Describe("Token contract — state logic", () => {

  const CONTRACT = "CTEST0000000000000000000000000000000000000000000000000000";

  // it("stores balance correctly", () => {
  const ledger = new MockLedger({ startingSequence: 1_000 });

  // Simulate what your contract would write after a mint
  ledger.setContractData(CONTRACT, { tag: "Balance", address: "alice" }, 1_000n, "persistent");
  ledger.setContractData(CONTRACT, { tag: "Balance", address: "bob" }, 500n, "persistent");
  ledger.setContractData(CONTRACT, "TotalSupply", 1_500n, "persistent");

  const aliceBalance = ledger.getContractData(CONTRACT, { tag: "Balance", address: "alice" });
  assertContractData(aliceBalance).toExist().toHaveValue(1_000n);

  // Advance time and check that entries are still alive
  ledger.advanceLedgers(LEDGERS_PER_DAY * 30);
  const stillAlive = ledger.getContractData(CONTRACT, "TotalSupply");
  assertContractData(stillAlive).toExist(); // persistent entries survive 30 days

  console.log("Mock unit tests passed.");
}

// ─── 3. State Expiration Scenarios ────────────────────────────────────────────
//
// This is the most unique feature of soroban-test-utils — expiration testing.
// Use ExpirationSimulator for fast offline scenario validation.

function example_expiration_scenarios() {
  console.log("\n=== Expiration Scenarios ===\n");

  const sim = new ExpirationSimulator(100_000);

  // Scenario A: Temporary entry cliff — expires and is GONE forever
  const cliff = sim.temporaryExpiryCliff("CTEST", "SESSION_TOKEN", MIN_TEMPORARY_TTL);
  console.log("Scenario A — Temporary cliff:");
  console.log("  Was alive:", cliff.wasAlive);
  console.log("  Is gone forever:", cliff.isGoneForever);
  console.log("  Can restore:", cliff.canRestore);
  console.log(" ", cliff.summary);

  sim.reset(100_000);

  // Scenario B: Persistent restore window — expired but can be rescued
  const restore = sim.persistentRestoreWindow("CTEST", "USER_PROFILE", 200);
  console.log("\nScenario B — Persistent restore window:");
  console.log("  Expired at:", restore.expiresAt);
  console.log("  Restore window ends at:", restore.restoreWindowEndsAt);
  console.log("  Restored successfully:", restore.wasRestoredSuccessfully);
  console.log("  New expiry:", restore.newExpiresAt);
  console.log(" ", restore.summary);

  sim.reset(100_000);

  // Scenario C: TTL bump keeps an entry alive
  const bump = sim.ttlBumpKeepsAlive("CTEST", "CRITICAL_STATE", {
    ttl: 500,       // entry expires at 100_500
    bumpAt: 300,    // we bump at 100_300
    bumpBy: 5_000,  // extending by 5000 ledgers
    checkAfter: 2_000, // check at 102_300 — would have died without bump
  });
  console.log("\nScenario C — TTL bump:");
  console.log("  Original expiry:", bump.originalExpiry);
  console.log("  Bumped expiry:", bump.bumpedExpiry);
  console.log("  Is alive at end:", bump.isAliveAtEnd);
  console.log(" ", bump.summary);
}

// ─── 4. TTL Math Utilities ───────────────────────────────────────────────────

function example_ttl_math() {
  console.log("\n=== TTL Math ===\n");

  // How long is MIN_TEMPORARY_TTL in human time?
  const tempTime = ledgersToTime(MIN_TEMPORARY_TTL);
  console.log(`MIN_TEMPORARY_TTL = ${MIN_TEMPORARY_TTL} ledgers = ${tempTime.description}`);
  // → ~85 seconds

  // How many ledgers is 7 days?
  const sevenDays = timeToLedgers({ days: 7 });
  console.log(`7 days = ${sevenDays} ledgers`);

  // Is entry at ledger 5000 expired when current is 6000?
  console.log("isExpired(6000, 5000):", isExpired(6000, 5000)); // true
  console.log("isRestorable(6000, 5000):", isRestorable(6000, 5000)); // true (within 7-day window)

  // Estimate rent fee
  const entryBytes = 2_000; // 2 KB entry
  const days30 = timeToLedgers({ days: 30 });
  const rentStroops = entryBytes * days30 * 1; // 1 stroop/byte/ledger estimate
  const rentXlm = rentStroops / STROOPS_PER_XLM;
  console.log(`Estimated rent for 2KB entry for 30 days: ${rentStroops} stroops (~${rentXlm.toFixed(4)} XLM)`);
}

// ─── 5. Resource Profiling ───────────────────────────────────────────────────
//
// Track and compare resource usage across contract versions.
// Integrate into CI to catch fee regressions.

async function example_resource_profiling() {
  console.log("\n=== Resource Profiling ===\n");

  const profiler = new ResourceProfiler();
  const client = await SorobanTestClient.create("testnet");

  // Profile v1
  const resultV1 = await client.simulate({
    contractId: "CXXX", method: "transfer", args: [],
  });
  profiler.record("transfer_v1", resultV1.resources);

  // Profile v2 (after optimization)
  const resultV2 = await client.simulate({
    contractId: "CYYY", method: "transfer", args: [],
  });
  profiler.record("transfer_v2", resultV2.resources);

  // Print individual reports
  console.log(profiler.report("transfer_v1"));

  // Compare
  const comparison = profiler.compare("transfer_v1", "transfer_v2");
  console.log(comparison.summary);
  console.log("Verdict:", comparison.verdict);

  // Assert v2 stays within 80% of protocol limits
  profiler.assertWithinLimits("transfer_v2", 80);
}

// ─── 6. Pre-built Scenario for Test Fixtures ─────────────────────────────────
//
// Use buildExpirationScenario() to create a fully populated test fixture
// with entries in all 5 expiration states for comprehensive test coverage.

function example_built_scenario() {
  console.log("\n=== Built Expiration Scenario ===\n");

  const { ledger, contractId, entries } = buildExpirationScenario(50_000);

  console.log("Current ledger:", ledger.sequence);
  console.log("Contract:", contractId);

  // Verify each state
  const alive = ledger.getContractData(contractId, entries.alive)!;
  console.log("alive — isExpired:", alive.isExpired, "| expiry:", alive.expiration);

  const soon = ledger.getContractData(contractId, entries.expiringSoon)!;
  console.log("expiringSoon — isExpired:", soon.isExpired, "| expiry:", soon.expiration);

  const restorable = ledger.getContractData(contractId, entries.expiredRestorable)!;
  console.log("expiredRestorable — isExpired:", restorable.isExpired, "| isRestorable:", restorable.isRestorable);

  const gone = ledger.getContractData(contractId, entries.expiredGone)!;
  console.log("expiredGone — isExpired:", gone.isExpired, "| isRestorable:", gone.isRestorable);

  // Print the expiration report
  console.log("\n" + ledger.expirationReport());
}

// ─── 7. Jest Custom Matchers ──────────────────────────────────────────────────
//
// In your jest.setup.ts:
//   import { registerJestMatchers } from 'soroban-test-utils';
//   registerJestMatchers();
//
// Then in tests:
//   expect(result).toReturnSorobanValue(42n);
//   expect(result).toHaveEmittedSorobanEvent({ topics: ['transfer'] });
//   expect(result).toHaveCpuInstructionsBelow(5_000_000);

// ─── Run examples ─────────────────────────────────────────────────────────────

(async () => {
  try {
    example_mock_ledger_unit_tests();
    example_expiration_scenarios();
    example_ttl_math();
    example_built_scenario();
    console.log("\n✅ All offline examples ran successfully.");
    console.log("📡 Testnet examples (integration, profiling) require --testnet flag.");
  } catch (err) {
    console.error("Example failed:", err);
    process.exit(1);
  }
})();
