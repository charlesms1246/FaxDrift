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
  /** Upper bounds per batch, beside the FHE compute budget and the gas estimate. */
  maxMoves?: number;
  maxDrawings?: number;
  maxQueue?: number;
  /** Batches sent and not yet mined. */
  maxInFlight?: number;
}

const MAX_STATUSES = 20_000;
/** Per-transaction gas cap on Sepolia (EIP-7825). */
const TX_GAS_CAP = 16_700_000n;

const MAX_QUEUED_PER_PLAYER = 24;
/**
 * A transaction has 20M FHE compute units. Past that a move fails inside an otherwise successful batch,
 * which no gas estimate shows, so batches are filled by the measured cost of each kind.
 */
const HCU_BUDGET = 19_000_000;
const HCU: Partial<Record<number, number>> = {
  [MoveKind.SubmitDrawing]: 2_900_000,
  [MoveKind.SubmitCode]: 3_300_000,
  [MoveKind.SubmitWords]: 1_150_000,
  [MoveKind.TakeTurn]: 960_000,
  [MoveKind.JoinRoom]: 200_000,
};
/** Unused gas is refunded. The flat part covers a move that costs more once an earlier batch has landed. */
const GAS_HEADROOM = 1_500_000n;

type Item = { id: string; move: Move; retried?: boolean };

export class Relayer {
  private queue: Item[] = [];
  private statuses = new Map<string, MoveStatus>();
  private pending = new Set<string>();
  private busy = false;
  private inFlight = new Set<Promise<void>>();
  private opts: Required<RelayerOptions>;

  constructor(options: RelayerOptions) {
    this.opts = { maxMoves: 12, maxDrawings: 6, maxQueue: 500, maxInFlight: 8, ...options };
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

  private take(): Item[] {
    const batch: Item[] = [];
    let drawings = 0;
    let units = 0;
    while (this.queue.length && batch.length < this.opts.maxMoves) {
      const { kind } = this.queue[0]!.move;
      units += HCU[kind] ?? 0;
      if (units > HCU_BUDGET && batch.length) break;
      if (kind === MoveKind.SubmitDrawing && ++drawings > this.opts.maxDrawings) break;
      batch.push(this.queue.shift()!);
    }
    return batch;
  }

  private finish(item: { id: string; move: Move }, status: MoveStatus) {
    this.pending.delete(`${item.move.player}:${item.move.nonce}`);
    this.setStatus(item.id, status);
  }

  /**
   * Send what is waiting, without waiting for any of it to be mined. Sending never overlaps, which keeps
   * the account nonce in order; several batches may await their receipts at once.
   */
  async flush(): Promise<void> {
    if (this.busy) return;
    this.busy = true;
    try {
      // Only what was waiting at the start: a move coming back for its retry goes with a later call.
      let waiting = this.queue.length;
      while (waiting > 0 && this.queue.length && this.inFlight.size < this.opts.maxInFlight) {
        waiting -= await this.sendBatch();
      }
    } finally {
      this.busy = false;
    }
  }

  /** Sends the next batch and says how many moves left the queue. */
  private async sendBatch(): Promise<number> {
    const items = this.take();
    let cutBack = 0;
    const unsettled = new Set(items);
    const settle = (item: Item, status: MoveStatus) => {
      unsettled.delete(item);
      this.finish(item, status);
    };
    try {
      const good: Item[] = [];
      // Checked together: one at a time added seconds to a full batch.
      const errors = await Promise.all(items.map((item) => this.simulate(item.move)));
      items.forEach((item, i) => {
        if (errors[i]) settle(item, { status: "failed", error: errors[i]! });
        else good.push(item);
      });
      if (!good.length) return items.length;
      const { publicClient, walletClient, contract, budget, blobs } = this.opts;
      const callFor = (list: Item[]) => ({
        address: contract, abi: moveAbi, functionName: "submitBatch" as const,
        args: [list.map((g) => g.move)] as const, account: walletClient.account!,
      });
      // Halve until the batch fits in one transaction; what is cut goes first in the next one. Halving,
      // because every estimate is a round trip and some nodes put large FHE batches far over their real cost.
      let gas: bigint;
      for (;;) {
        try {
          gas = await publicClient.estimateContractGas(callFor(good));
          if (gas <= TX_GAS_CAP) break;
          if (good.length === 1) throw new Error("move does not fit in a transaction");
        } catch (e) {
          if (good.length === 1) throw e;
        }
        const cut = good.splice(Math.ceil(good.length / 2));
        cutBack += cut.length;
        for (const item of cut) unsettled.delete(item);
        this.queue.unshift(...cut);
      }
      // A failed move is caught inside the contract, so estimates can run low: leave head room.
      const limit = (gas * 13n) / 10n + GAS_HEADROOM;
      gas = limit > TX_GAS_CAP ? TX_GAS_CAP : limit;
      const call = callFor(good);
      const { maxFeePerGas } = await publicClient.estimateFeesPerGas();
      if (!budget.allows(gas * maxFeePerGas)) {
        for (const g of good) settle(g, { status: "failed", error: "daily gas budget reached" });
        return items.length - cutBack;
      }
      for (const g of good) if (g.move.sealedDrawing !== "0x") await blobs.put(g.move.sealedDrawing);
      const reserved = gas * maxFeePerGas;
      budget.record(reserved);
      const hash = await walletClient.writeContract({ ...call, gas, chain: walletClient.chain });
      for (const g of good) {
        unsettled.delete(g);
        this.setStatus(g.id, { status: "sent", txHash: hash });
      }
      const flight: Promise<void> = this.confirm(hash, good, reserved).finally(() => this.inFlight.delete(flight));
      this.inFlight.add(flight);
    } catch (e) {
      console.error("batch failed:", e instanceof BaseError ? e.shortMessage : e);
      for (const item of unsettled) settle(item, { status: "failed", error: "could not send, try again" });
    }
    return items.length - cutBack;
  }

  /** Resolves when every batch sent so far has been accounted for. */
  async idle(): Promise<void> {
    await Promise.all(this.inFlight);
  }

  /** Reads one batch's receipt and gives each of its moves a result. Never rejects. */
  private async confirm(hash: Hex, sent: Item[], reserved: bigint): Promise<void> {
    const { publicClient, contract, budget } = this.opts;
    try {
      const receipt = await publicClient.waitForTransactionReceipt({ hash, timeout: 180_000 });
      budget.record(receipt.gasUsed * receipt.effectiveGasPrice - reserved);
      const results = parseEventLogs({
        abi: moveAbi, eventName: "MoveResult",
        logs: receipt.logs.filter((l) => l.address.toLowerCase() === contract.toLowerCase()),
      });
      const again: Item[] = [];
      sent.forEach((g, i) => {
        const ok = receipt.status === "success" && results.find((r) => r.args.index === BigInt(i))?.args.ok === true;
        if (ok) this.finish(g, { status: "applied", txHash: hash });
        // It passed on its own, so the batch is the likely cause: compute, or gas after an earlier batch.
        else if (!g.retried) again.push({ ...g, retried: true });
        else this.finish(g, { status: "failed", txHash: hash, error: "rejected on-chain" });
      });
      for (const g of again) this.setStatus(g.id, { status: "queued" });
      this.queue.unshift(...again);
    } catch (e) {
      console.error("receipt failed:", e instanceof BaseError ? e.shortMessage : e);
      for (const g of sent) this.finish(g, { status: "failed", txHash: hash, error: "could not confirm, check the game" });
    }
  }
}
