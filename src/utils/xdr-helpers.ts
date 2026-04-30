/**
 * soroban-test-utils — XDR Helpers
 *
 * Decoding utilities for Soroban RPC responses. The Stellar SDK speaks XDR,
 * but test code needs plain JS objects. These helpers bridge the gap.
 */

import {
  rpc as SorobanRpc,
  scValToNative,
  xdr,
  Address,
} from "@stellar/stellar-sdk";
import { ResourceUsage, ContractEvent, LedgerEntryMeta } from "../core/types";
import {
  PERSISTENT_RESTORE_WINDOW_LEDGERS,
} from "../core/constants";

// ─── Resource Decoding ────────────────────────────────────────────────────────

export function decodeResourceUsage(
  simResult: SorobanRpc.Api.SimulateTransactionResponse
): ResourceUsage {
  const empty: ResourceUsage = {
    cpuInstructions: 0,
    memoryBytes: 0,
    ledgerReadsBytes: 0,
    ledgerWritesBytes: 0,
    ledgerReadEntries: 0,
    ledgerWriteEntries: 0,
    transactionSizeBytes: 0,
    fees: {
      total: 0,
      base: 0,
      refundable: 0,
      nonRefundable: 0,
      computeFee: 0,
      ledgerAccessFee: 0,
      historyFee: 0,
      networkFee: 0,
    },
  };

  if (SorobanRpc.Api.isSimulationError(simResult)) return empty;

  const successSim = simResult as SorobanRpc.Api.SimulateTransactionSuccessResponse;

  try {
    const resources = successSim.transactionData?.build().resources();
    if (!resources) return empty;

    const footprint = resources.footprint();
    const readOnly = footprint.readOnly() ?? [];
    const readWrite = footprint.readWrite() ?? [];

    return {
      cpuInstructions: Number(resources.instructions()),
      memoryBytes: Number(resources.readBytes()) + Number(resources.writeBytes()),
      ledgerReadsBytes: Number(resources.readBytes()),
      ledgerWritesBytes: Number(resources.writeBytes()),
      ledgerReadEntries: readOnly.length + readWrite.length,
      ledgerWriteEntries: readWrite.length,
      transactionSizeBytes: 0, // Computed after assembly
      fees: decodeFees(successSim),
    };
  } catch {
    return empty;
  }
}

function decodeFees(sim: SorobanRpc.Api.SimulateTransactionSuccessResponse): ResourceUsage["fees"] {
  try {
    const minFee = Number(sim.minResourceFee ?? 0);
    return {
      total: minFee + 100, // base fee
      base: 100,
      refundable: Math.floor(minFee * 0.5),
      nonRefundable: Math.ceil(minFee * 0.5),
      computeFee: 0,
      ledgerAccessFee: 0,
      historyFee: 0,
      networkFee: 0,
    };
  } catch {
    return {
      total: 0, base: 0, refundable: 0, nonRefundable: 0,
      computeFee: 0, ledgerAccessFee: 0, historyFee: 0, networkFee: 0,
    };
  }
}

// ─── Event Decoding ───────────────────────────────────────────────────────────

export function decodeContractEvents(
  txResponse: SorobanRpc.Api.GetTransactionResponse,
  _networkPassphrase: string
): ContractEvent[] {
  const events: ContractEvent[] = [];

  try {
    const successResponse = txResponse as SorobanRpc.Api.GetSuccessfulTransactionResponse;
    const resultMeta = successResponse.resultMetaXdr;
    if (!resultMeta) return events;

    const meta = xdr.TransactionMeta.fromXDR(resultMeta, "base64");
    const v3 = meta.v3?.();
    if (!v3) return events;

    const sorobanMeta = v3.sorobanMeta?.();
    if (!sorobanMeta) return events;

    for (const event of sorobanMeta.events()) {
      try {
        const contractId = Address.fromScAddress(
          xdr.ScAddress.scAddressTypeContract(event.contractId())
        ).toString();

        const topics = event
          .body()
          .v0()
          .topics()
          .map((t: xdr.ScVal) => {
            try { return scValToNative(t); } catch { return t.toXDR("base64"); }
          });

        const data = (() => {
          try { return scValToNative(event.body().v0().data()); }
          catch { return event.body().v0().data().toXDR("base64"); }
        })();

        events.push({
          contractId,
          topics,
          data,
          rawXdr: event.toXDR("base64"),
          ledger: successResponse.ledger,
        });
      } catch {
        // Skip malformed events
      }
    }
  } catch {
    // No events or unparseable
  }

  return events;
}

// ─── Ledger Entry Decoding ────────────────────────────────────────────────────

export function parseLedgerEntryMeta(
  entry: SorobanRpc.Api.LedgerEntryResult,
  currentLedger: number
): LedgerEntryMeta {
  const liveUntil = entry.liveUntilLedgerSeq ?? 0;
  const isExpired = liveUntil > 0 && currentLedger >= liveUntil;

  const ledgerKey = entry.key;
  let entryType: LedgerEntryMeta["type"] = "contract_data";

  try {
    const keyType = ledgerKey.switch().name;
    switch (keyType) {
      case "contractData": entryType = "contract_data"; break;
      case "contractCode": entryType = "contract_code"; break;
      case "account": entryType = "account"; break;
      case "trustline": entryType = "trustline"; break;
      case "offer": entryType = "offer"; break;
      default: entryType = "contract_data";
    }
  } catch {
    // fallback
  }

  const hasExpiration = liveUntil > 0;
  const remaining = Math.max(0, liveUntil - currentLedger);

  // Determine durability from ledger key
  let durability: "persistent" | "temporary" = "persistent";
  try {
    const contractData = ledgerKey.contractData?.();
    if (contractData) {
      durability = contractData.durability().name === "temporary" ? "temporary" : "persistent";
    }
  } catch {
    // Default to persistent
  }

  const isRestorable =
    durability === "persistent" &&
    isExpired &&
    currentLedger < liveUntil + PERSISTENT_RESTORE_WINDOW_LEDGERS;

  return {
    type: entryType,
    key: entry.key.toXDR("base64"),
    value: entry.val.toXDR("base64"),
    lastModifiedLedger: entry.lastModifiedLedgerSeq,
    expiration: hasExpiration
      ? {
          expiresAt: liveUntil,
          durability,
          ledgersRemaining: remaining,
          isExpired,
          isRestorable,
        }
      : undefined,
  };
}

// ─── ScVal Helpers ────────────────────────────────────────────────────────────

/**
 * Safely decode an XDR ScVal to a native JS value.
 * Returns the raw base64 string on failure instead of throwing.
 */
export function safeScValToNative(scVal: xdr.ScVal): unknown {
  try {
    return scValToNative(scVal);
  } catch {
    return scVal.toXDR("base64");
  }
}

/**
 * Describe an ScVal's type for debugging.
 */
export function describeScValType(scVal: xdr.ScVal): string {
  try {
    return scVal.switch().name;
  } catch {
    return "unknown";
  }
}
