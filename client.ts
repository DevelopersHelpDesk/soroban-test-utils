/**
 * soroban-test-utils — SorobanTestClient
 *
 * The primary entry point for test environments. Wraps the Stellar SDK's
 * SorobanRpc.Server with convenience methods for: deploying contracts,
 * invoking functions, reading state, waiting on transactions, and funding
 * test accounts via Friendbot.
 *
 * Usage:
 *   const client = await SorobanTestClient.create({ network: 'testnet' });
 *   const contract = await client.deploy({ wasm: './my_contract.wasm', deployer });
 *   const result = await client.invoke({ contractId: contract.contractId, method: 'hello', args: [] });
 */

import {
  Keypair,
  rpc as SorobanRpc,
  TransactionBuilder,
  BASE_FEE,
  xdr,
  Address,
  nativeToScVal,
  scValToNative,
  Operation,
  hash,
} from "@stellar/stellar-sdk";
import * as fs from "fs";
import {
  SorobanTestConfig,
  DeployOptions,
  DeployedContract,
  InvokeOptions,
  InvokeResult,
  SimulationResult,
  ResourceUsage,
  ContractEvent,
  LedgerEntryMeta,
  KeypairLike,
} from "./types";
import {
  NETWORK,
  RPC_URLS,
  FRIENDBOT_URL,
  FRIENDBOT_FUTURENET_URL,
  DEFAULT_TX_TIMEOUT_SECONDS,
  TX_POLL_INTERVAL_MS,
  TX_MAX_POLL_ATTEMPTS,
  LEDGER_CLOSE_TIME_MS,
} from "./constants";
import { decodeResourceUsage, decodeContractEvents, parseLedgerEntryMeta } from "../utils/xdr-helpers";
import { SorobanTestError, DeployError, InvokeError, FundingError } from "../utils/errors";

// ─── Preset Configs ───────────────────────────────────────────────────────────

type NetworkPreset = "testnet" | "mainnet" | "futurenet";

const PRESET_CONFIGS: Record<NetworkPreset, Pick<SorobanTestConfig, "rpcUrl" | "network">> = {
  testnet: { rpcUrl: RPC_URLS.TESTNET, network: NETWORK.TESTNET },
  mainnet: { rpcUrl: RPC_URLS.MAINNET, network: NETWORK.MAINNET },
  futurenet: { rpcUrl: RPC_URLS.FUTURENET, network: NETWORK.FUTURENET },
};

// ─── Main Class ───────────────────────────────────────────────────────────────

export class SorobanTestClient {
  readonly rpcUrl: string;
  readonly network: string;
  readonly server: SorobanRpc.Server;
  private readonly verbose: boolean;
  private readonly txTimeout: number;

  private constructor(config: SorobanTestConfig) {
    this.rpcUrl = config.rpcUrl;
    this.network = config.network;
    this.server = new SorobanRpc.Server(config.rpcUrl, { allowHttp: config.rpcUrl.startsWith("http://") });
    this.verbose = config.verbose ?? false;
    this.txTimeout = config.txTimeout ?? DEFAULT_TX_TIMEOUT_SECONDS * 1000;
  }

  // ─── Factory ────────────────────────────────────────────────────────────────

  /**
   * Create a SorobanTestClient from a NetworkPreset or full config.
   *
   * @example
   * const client = await SorobanTestClient.create('testnet');
   * const client = await SorobanTestClient.create({ rpcUrl: 'http://localhost:8000', network: NETWORK.STANDALONE });
   */
  static async create(
    configOrPreset: NetworkPreset | SorobanTestConfig
  ): Promise<SorobanTestClient> {
    let config: SorobanTestConfig;
    if (typeof configOrPreset === "string") {
      const preset = PRESET_CONFIGS[configOrPreset];
      if (!preset) throw new SorobanTestError(`Unknown network preset: ${configOrPreset}`);
      config = { ...preset };
    } else {
      config = configOrPreset;
    }
    const client = new SorobanTestClient(config);
    return client;
  }

  // ─── Account Funding ────────────────────────────────────────────────────────

  /**
   * Fund an account with test XLM via Friendbot (testnet/futurenet only).
   * Safe to call even if the account already exists — it will just return.
   */
  async fundAccount(publicKey: string): Promise<void> {
    const isFuturenet = this.network === NETWORK.FUTURENET;
    const friendbotUrl = isFuturenet ? FRIENDBOT_FUTURENET_URL : FRIENDBOT_URL;

    this.log(`Funding account ${publicKey} via Friendbot...`);

    const res = await fetch(`${friendbotUrl}?addr=${publicKey}`);

    if (!res.ok) {
      const body = await res.text().catch(() => "(unreadable)");
      // Account may already exist — that's fine
      if (body.includes("createAccountAlreadyExist") || body.includes("400")) {
        this.log(`Account ${publicKey} already exists, skipping Friendbot.`);
        return;
      }
      throw new FundingError(`Friendbot failed for ${publicKey}: ${res.status} ${body}`);
    }

    this.log(`Account ${publicKey} funded.`);
  }

  /**
   * Generate a fresh funded Keypair in one call. Convenience for test setup.
   */
  async generateFundedKeypair(): Promise<Keypair> {
    const kp = Keypair.random();
    await this.fundAccount(kp.publicKey());
    return kp;
  }

  // ─── Contract Deployment ────────────────────────────────────────────────────

  /**
   * Deploy a Soroban contract to the network.
   * Handles upload (install) → deploy in two transactions if needed.
   *
   * @example
   * const deployed = await client.deploy({
   *   wasm: './target/wasm32-unknown-unknown/release/my_contract.wasm',
   *   deployer: myKeypair,
   * });
   */
  async deploy(opts: DeployOptions): Promise<DeployedContract> {
    const { deployer, salt } = opts;

    // 1. Load wasm bytes
    let wasmBytes: Buffer;
    if (typeof opts.wasm === "string") {
      if (!fs.existsSync(opts.wasm)) {
        throw new DeployError(`Wasm file not found: ${opts.wasm}`);
      }
      wasmBytes = fs.readFileSync(opts.wasm);
    } else {
      wasmBytes = Buffer.from(opts.wasm);
    }

    const account = await this.server.getAccount(deployer.publicKey());

    // 2. Upload (install) the wasm
    const wasmHash = await this._uploadWasm(wasmBytes, deployer, account);
    this.log(`Wasm uploaded. Hash: ${wasmHash}`);

    // 3. Deploy (create contract instance)
    const saltBytes = salt
      ? Buffer.from(salt, "hex")
      : crypto.getRandomValues(new Uint8Array(32));

    const { contractId, ledger } = await this._deployWasm(
      wasmHash,
      Buffer.from(saltBytes),
      deployer
    );

    this.log(`Contract deployed: ${contractId} at ledger ${ledger}`);

    return {
      contractId,
      wasmHash,
      deployedAtLedger: ledger,
      deployer: deployer.publicKey(),
    };
  }

  // ─── Contract Invocation ────────────────────────────────────────────────────

  /**
   * Invoke a contract function, submit the transaction, and return the result.
   *
   * @example
   * const result = await client.invoke({
   *   contractId: 'CXXX...',
   *   method: 'transfer',
   *   args: [sender, recipient, amount],
   *   caller: myKeypair,
   * });
   * console.log(result.value); // decoded return value
   */
  async invoke<T = unknown>(opts: InvokeOptions): Promise<InvokeResult<T>> {
    const { contractId, method, args = [], caller, fee = 100 } = opts;

    const account = await this.server.getAccount(caller.publicKey());

    const contract = new (await this._getContractClass())(contractId);
    const invokeOp = contract.call(method, ...args.map((a) => this._toScVal(a)));

    const txBuilder = new TransactionBuilder(account, {
      fee: String(fee),
      networkPassphrase: this.network,
    })
      .addOperation(invokeOp)
      .setTimeout(DEFAULT_TX_TIMEOUT_SECONDS);

    const builtTx = txBuilder.build();

    // Simulate first to get resource footprint
    const simResult = await this.server.simulateTransaction(builtTx);
    if (SorobanRpc.Api.isSimulationError(simResult)) {
      throw new InvokeError(`Simulation failed for ${method}: ${simResult.error}`);
    }

    // Assemble and submit
    const preparedTx = SorobanRpc.assembleTransaction(builtTx, simResult).build();
    preparedTx.sign(caller as Keypair);

    const txHash = preparedTx.hash().toString("hex");
    const sendResult = await this.server.sendTransaction(preparedTx);

    if (sendResult.status === "ERROR") {
      throw new InvokeError(`Transaction error for ${method}: ${JSON.stringify(sendResult.errorResult)}`);
    }

    // Poll for confirmation
    const confirmed = await this._waitForTransaction(sendResult.hash);

    if (confirmed.status !== "SUCCESS") {
      throw new InvokeError(`Transaction failed with status ${confirmed.status} for ${method}`);
    }

    // Decode return value
    const rawReturnValue = (confirmed as SorobanRpc.Api.GetSuccessfulTransactionResponse).returnValue;
    const value = rawReturnValue ? (scValToNative(rawReturnValue) as T) : (undefined as T);

    const resources = decodeResourceUsage(simResult);
    const events = decodeContractEvents(confirmed, this.network);

    return {
      value,
      rawReturnValue: rawReturnValue?.toXDR("base64") ?? "",
      ledger: (confirmed as SorobanRpc.Api.GetSuccessfulTransactionResponse).ledger,
      resources,
      txHash,
      events,
    };
  }

  // ─── Simulation (dry-run, no submission) ─────────────────────────────────────

  /**
   * Simulate a contract invocation without submitting a transaction.
   * Useful for estimating fees and resources, or for read-only queries.
   */
  async simulate<T = unknown>(opts: Omit<InvokeOptions, "caller"> & { caller?: KeypairLike }): Promise<SimulationResult<T>> {
    const { contractId, method, args = [] } = opts;

    // Use a random account for simulation if no caller provided
    const callerKey = opts.caller ?? Keypair.random();
    let account: SorobanRpc.Api.Account;
    try {
      account = await this.server.getAccount(callerKey.publicKey());
    } catch {
      // For pure simulation with a random key, build a synthetic account
      account = { id: callerKey.publicKey(), sequence: "0" } as SorobanRpc.Api.Account;
    }

    const contract = new (await this._getContractClass())(contractId);
    const invokeOp = contract.call(method, ...args.map((a) => this._toScVal(a)));

    const tx = new TransactionBuilder(account, {
      fee: BASE_FEE,
      networkPassphrase: this.network,
    })
      .addOperation(invokeOp)
      .setTimeout(DEFAULT_TX_TIMEOUT_SECONDS)
      .build();

    const simResult = await this.server.simulateTransaction(tx);

    if (SorobanRpc.Api.isSimulationError(simResult)) {
      return {
        success: false,
        error: simResult.error,
        resources: this._emptyResources(),
        authEntries: [],
        stateChanges: [],
      };
    }

    const returnValue = (simResult as SorobanRpc.Api.SimulateTransactionSuccessResponse).result?.retval;
    const value = returnValue ? (scValToNative(returnValue) as T) : undefined;

    return {
      success: true,
      value,
      resources: decodeResourceUsage(simResult),
      authEntries: (simResult.result as any)?.auth?.map((a: xdr.SorobanAuthorizationEntry) => a.toXDR("base64")) ?? [],
      stateChanges: [],
    };
  }

  // ─── Ledger State Inspection ──────────────────────────────────────────────────

  /**
   * Get the current ledger sequence number.
   */
  async getCurrentLedger(): Promise<number> {
    const info = await this.server.getLatestLedger();
    return info.sequence;
  }

  /**
   * Get the full ledger info (sequence, timestamp, fees).
   */
  async getLedgerInfo() {
    return this.server.getLatestLedger();
  }

  /**
   * Fetch raw ledger entries by LedgerKey XDR strings.
   * Returns an array of parsed entry metadata including expiration info.
   */
  async getLedgerEntries(keys: string[]): Promise<LedgerEntryMeta[]> {
    const xdrKeys = keys.map((k) => xdr.LedgerKey.fromXDR(k, "base64"));
    const result = await this.server.getLedgerEntries(...xdrKeys);
    const currentLedger = await this.getCurrentLedger();
    return result.entries.map((e) => parseLedgerEntryMeta(e, currentLedger));
  }

  /**
   * Convenience: read a specific Soroban contract data key.
   * Decodes both the key and value to native JS.
   */
  async getContractData(
    contractId: string,
    key: unknown,
    durability: "persistent" | "temporary" = "persistent"
  ): Promise<{ value: unknown; expiration?: number } | null> {
    const scKey = this._toScVal(key);
    const durXdr = durability === "persistent"
      ? xdr.ContractDataDurability.persistent()
      : xdr.ContractDataDurability.temporary();

    const ledgerKey = xdr.LedgerKey.contractData(
      new xdr.LedgerKeyContractData({
        contract: new Address(contractId).toScAddress(),
        key: scKey,
        durability: durXdr,
      })
    );

    try {
      const result = await this.server.getLedgerEntries(ledgerKey);
      if (!result.entries.length) return null;

      const entry = result.entries[0];
      const contractDataEntry = entry.val.contractData();
      const value = scValToNative(contractDataEntry.val());

      return {
        value,
        expiration: entry.liveUntilLedgerSeq,
      };
    } catch {
      return null;
    }
  }

  // ─── Helpers ─────────────────────────────────────────────────────────────────

  private async _waitForTransaction(txHash: string): Promise<SorobanRpc.Api.GetTransactionResponse> {
    for (let i = 0; i < TX_MAX_POLL_ATTEMPTS; i++) {
      await this._sleep(TX_POLL_INTERVAL_MS);
      const status = await this.server.getTransaction(txHash);
      if (status.status !== SorobanRpc.Api.GetTransactionStatus.NOT_FOUND) {
        return status;
      }
    }
    throw new SorobanTestError(`Transaction ${txHash} not confirmed after ${TX_MAX_POLL_ATTEMPTS} polls`);
  }

  private async _uploadWasm(wasmBytes: Buffer, signer: KeypairLike, account: SorobanRpc.Api.Account): Promise<string> {
    const installOp = Operation.uploadContractWasm({ wasm: wasmBytes });

    const tx = new TransactionBuilder(account, {
      fee: BASE_FEE,
      networkPassphrase: this.network,
    })
      .addOperation(installOp)
      .setTimeout(DEFAULT_TX_TIMEOUT_SECONDS)
      .build();

    const simResult = await this.server.simulateTransaction(tx);
    if (SorobanRpc.Api.isSimulationError(simResult)) {
      throw new DeployError(`Wasm upload simulation failed: ${simResult.error}`);
    }

    const prepared = SorobanRpc.assembleTransaction(tx, simResult).build();
    prepared.sign(signer as Keypair);

    const sendResult = await this.server.sendTransaction(prepared);
    if (sendResult.status === "ERROR") {
      throw new DeployError(`Wasm upload tx failed: ${JSON.stringify(sendResult.errorResult)}`);
    }

    const confirmed = await this._waitForTransaction(sendResult.hash);
    if (confirmed.status !== "SUCCESS") {
      throw new DeployError(`Wasm upload tx status: ${confirmed.status}`);
    }

    // Derive the wasm hash from the bytes
    return hash(wasmBytes).toString("hex");
  }

  private async _deployWasm(
    wasmHash: string,
    salt: Buffer,
    signer: KeypairLike
  ): Promise<{ contractId: string; ledger: number }> {
    const account = await this.server.getAccount(signer.publicKey());

    const deployOp = Operation.createCustomContract({
      address: new Address(signer.publicKey()),
      wasmHash: Buffer.from(wasmHash, "hex"),
      salt,
    });

    const tx = new TransactionBuilder(account, {
      fee: BASE_FEE,
      networkPassphrase: this.network,
    })
      .addOperation(deployOp)
      .setTimeout(DEFAULT_TX_TIMEOUT_SECONDS)
      .build();

    const simResult = await this.server.simulateTransaction(tx);
    if (SorobanRpc.Api.isSimulationError(simResult)) {
      throw new DeployError(`Deployment simulation failed: ${simResult.error}`);
    }

    const prepared = SorobanRpc.assembleTransaction(tx, simResult).build();
    prepared.sign(signer as Keypair);

    const sendResult = await this.server.sendTransaction(prepared);
    if (sendResult.status === "ERROR") {
      throw new DeployError(`Deployment tx failed: ${JSON.stringify(sendResult.errorResult)}`);
    }

    const confirmed = await this._waitForTransaction(sendResult.hash);
    if (confirmed.status !== "SUCCESS") {
      throw new DeployError(`Deployment tx status: ${confirmed.status}`);
    }

    const successResponse = confirmed as SorobanRpc.Api.GetSuccessfulTransactionResponse;
    const contractId = this._extractContractIdFromDeployment(successResponse);

    return { contractId, ledger: successResponse.ledger };
  }

  private _extractContractIdFromDeployment(
    response: SorobanRpc.Api.GetSuccessfulTransactionResponse
  ): string {
    // The return value of createCustomContract is the contract address
    if (response.returnValue) {
      const addr = response.returnValue.address();
      if (addr) {
        return Address.fromScAddress(addr).toString();
      }
    }
    throw new DeployError("Could not extract contract ID from deployment response");
  }

  private async _getContractClass() {
    const { Contract } = await import("@stellar/stellar-sdk");
    return Contract;
  }

  private _toScVal(value: unknown): xdr.ScVal {
    if (value instanceof xdr.ScVal) return value;
    return nativeToScVal(value);
  }

  private _emptyResources(): ResourceUsage {
    return {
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
  }

  private _sleep(ms: number): Promise<void> {
    return new Promise((r) => setTimeout(r, ms));
  }

  private log(msg: string): void {
    if (this.verbose) console.log(`[soroban-test-utils] ${msg}`);
  }
}
