import { randomUUID } from "node:crypto";
import { BaseError, ContractFunctionRevertedError, parseEventLogs, recoverTypedDataAddress, type Hex, type PublicClient, type WalletClient } from "viem";
import { eip712Domain, MoveKind, moveMessage, moveTypes, type Move } from "../../shared/src/codec.ts";
import { moveAbi } from "./abi.ts";
import { BadRequest } from "./parse.ts";
import type { Budget } from "./limits.ts";
import type { BlobStore } from "./store.ts";

export interface MoveStatus { status: "queued" | "sent" | "applied" | "failed"; txHash?: Hex; error?: string }

export interface RelayerOptions {
  contract: Hex;
  chainId: number;
  publicClient: PublicClient;
  walletClient: WalletClient;
  budget: Budget;
  blobs: BlobStore;
  /** Upper bounds per batch. Drawing moves are the expensive ones in FHE compute units. */
  maxMoves?: number;
  maxDrawings?: number;
  maxQueue?: number;
}

const MAX_STATUSES = 20_000;
/** Per-transaction gas cap on Sepolia (EIP-7825). */
const TX_GAS_CAP = 16_700_000n;

const MAX_QUEUED_PER_PLAYER = 24;

export class Relayer {
  private queue: { id: string; move: Move; retried?: boolean }[] = [];
  private statuses = new Map<string, MoveStatus>();
  private pending = new Set<string>();
  private busy = false;
  private opts: Required<RelayerOptions>;

  constructor(options: RelayerOptions) {
    this.opts = { maxMoves: 12, maxDrawings: 3, maxQueue: 500, ...options };
  }

  status(id: string): MoveStatus | undefined {
    return this.statuses.get(id);
  }

  private setStatus(id: string, status: MoveStatus) {
    this.statuses.set(id, status);
    if (this.statuses.size > MAX_STATUSES) this.statuses.delete(this.statuses.keys().next().value!);
  }

  /** Accept a session-signed move. Anything unsigned or forged is refused before it can cost gas. */
  async enqueue(move: Move, now = Math.floor(Date.now() / 1000)): Promise<string> {
    if (move.deadline < BigInt(now)) throw new BadRequest("move expired");
    let signer: Hex;
    try {
      signer = await recoverTypedDataAddress({
        domain: eip712Domain(this.opts.chainId, this.opts.contract),
        types: moveTypes,
        primaryType: "Move",
        message: moveMessage(move),
        signature: move.sig,
      });
    } catch {
      throw new BadRequest("bad signature");
    }
    if (signer !== move.sessionKey) throw new BadRequest("bad signature");
    // The contract skips the signature check when the sender is the player, which here is the relayer.
    if (move.player.toLowerCase() === this.opts.walletClient.account!.address.toLowerCase()) throw new BadRequest("bad player");
    if (this.queue.filter((q) => q.move.player === move.player).length >= MAX_QUEUED_PER_PLAYER) {
      throw new BadRequest("too many moves waiting");
    }
    const key = `${move.player}:${move.nonce}`;
    if (this.pending.has(key)) throw new BadRequest("move already queued");
    if (this.queue.length >= this.opts.maxQueue) throw new BadRequest("relayer is busy, try again");
    const id = randomUUID();
    this.pending.add(key);
    this.queue.push({ id, move });
    this.setStatus(id, { status: "queued" });
    return id;
  }

  /** Why a move would fail on its own, or null if it would apply. */
  private async simulate(move: Move): Promise<string | null> {
    try {
      await this.opts.publicClient.simulateContract({
        address: this.opts.contract, abi: moveAbi, functionName: "applyMove",
        args: [move], account: this.opts.walletClient.account!,
      });
      return null;
    } catch (e) {
      const revert = e instanceof BaseError ? e.walk((x) => x instanceof ContractFunctionRevertedError) : null;
      if (revert instanceof ContractFunctionRevertedError) return revert.data?.errorName ?? revert.signature ?? "reverted";
      throw e;
    }
  }

  private take(): { id: string; move: Move; retried?: boolean }[] {
    const batch: { id: string; move: Move; retried?: boolean }[] = [];
    let drawings = 0;
    let codes = 0;
    while (this.queue.length && batch.length < this.opts.maxMoves) {
      // An encrypted drawing code costs about 3.3M of the 20M compute units a transaction has.
      if (this.queue[0]!.move.kind === MoveKind.SubmitCode) {
        if (codes === 2) break;
        codes++;
      }
      if (this.queue[0]!.move.kind === MoveKind.SubmitDrawing) {
        if (drawings === this.opts.maxDrawings) break;
        drawings++;
      }
      batch.push(this.queue.shift()!);
    }
    return batch;
  }

  private finish(item: { id: string; move: Move }, status: MoveStatus) {
    this.pending.delete(`${item.move.player}:${item.move.nonce}`);
    this.setStatus(item.id, status);
  }

  /** Send at most one batch. Calls never overlap, which keeps the account nonce in order. */
  async flush(): Promise<void> {
    if (this.busy || !this.queue.length) return;
    this.busy = true;
    const items = this.take();
    const unsettled = new Set(items);
    const settle = (item: (typeof items)[number], status: MoveStatus) => {
      unsettled.delete(item);
      this.finish(item, status);
    };
    try {
      const good: typeof items = [];
      // Checked together: one at a time added seconds to a full batch.
      const errors = await Promise.all(items.map((item) => this.simulate(item.move)));
      items.forEach((item, i) => {
        if (errors[i]) settle(item, { status: "failed", error: errors[i]! });
        else good.push(item);
      });
      if (!good.length) return;
      const { publicClient, walletClient, contract, budget, blobs } = this.opts;
      const callFor = (list: typeof good) => ({
        address: contract, abi: moveAbi, functionName: "submitBatch" as const,
        args: [list.map((g) => g.move)] as const, account: walletClient.account!,
      });
      // Shrink until the batch fits in one transaction; what is cut goes first in the next one.
      let gas: bigint;
      for (;;) {
        try {
          gas = await publicClient.estimateContractGas(callFor(good));
          if (gas <= TX_GAS_CAP) break;
          if (good.length === 1) throw new Error("move does not fit in a transaction");
        } catch (e) {
          if (good.length === 1) throw e;
        }
        const cut = good.pop()!;
        unsettled.delete(cut);
        this.queue.unshift(cut);
      }
      // A failed move is caught inside the contract, so estimates can run low: leave head room.
      const limit = (gas * 13n) / 10n;
      gas = limit > TX_GAS_CAP ? TX_GAS_CAP : limit;
      const call = callFor(good);
      const { maxFeePerGas } = await publicClient.estimateFeesPerGas();
      if (!budget.allows(gas * maxFeePerGas)) {
        for (const g of good) settle(g, { status: "failed", error: "daily gas budget reached" });
        return;
      }
      for (const g of good) if (g.move.sealedDrawing !== "0x") await blobs.put(g.move.sealedDrawing);
      const reserved = gas * maxFeePerGas;
      budget.record(reserved);
      const hash = await walletClient.writeContract({ ...call, gas, chain: walletClient.chain });
      for (const g of good) this.setStatus(g.id, { status: "sent", txHash: hash });
      const receipt = await publicClient.waitForTransactionReceipt({ hash, timeout: 180_000 });
      budget.record(receipt.gasUsed * receipt.effectiveGasPrice - reserved);
      const results = parseEventLogs({
        abi: moveAbi, eventName: "MoveResult",
        logs: receipt.logs.filter((l) => l.address.toLowerCase() === contract.toLowerCase()),
      });
      good.forEach((g, i) => {
        const ok = receipt.status === "success" && results.find((r) => r.args.index === BigInt(i))?.args.ok === true;
        if (ok) settle(g, { status: "applied", txHash: hash });
        else if (!g.retried && receipt.status === "success") {
          // It passed on its own, so it most likely ran into the batch's FHE compute limit.
          unsettled.delete(g);
          this.queue.unshift({ ...g, retried: true });
          this.setStatus(g.id, { status: "queued" });
        } else settle(g, { status: "failed", txHash: hash, error: "rejected on-chain" });
      });
    } catch (e) {
      console.error("batch failed:", e instanceof BaseError ? e.shortMessage : e);
      for (const item of unsettled) settle(item, { status: "failed", error: "could not send, try again" });
    } finally {
      this.busy = false;
    }
  }
}
