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

export class Relayer {
  private queue: { id: string; move: Move }[] = [];
  private statuses = new Map<string, MoveStatus>();
  private pending = new Set<string>();
  private busy = false;
  private opts: Required<RelayerOptions>;

  constructor(options: RelayerOptions) {
    this.opts = { maxMoves: 12, maxDrawings: 4, maxQueue: 500, ...options };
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

  private take(): { id: string; move: Move }[] {
    const batch: { id: string; move: Move }[] = [];
    let drawings = 0;
    while (this.queue.length && batch.length < this.opts.maxMoves) {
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
      for (const item of items) {
        const error = await this.simulate(item.move);
        if (error) settle(item, { status: "failed", error });
        else good.push(item);
      }
      if (!good.length) return;
      const { publicClient, walletClient, contract, budget, blobs } = this.opts;
      const call = {
        address: contract, abi: moveAbi, functionName: "submitBatch",
        args: [good.map((g) => g.move)], account: walletClient.account!,
      } as const;
      // A failed move is caught inside the contract, so estimates can run low: leave head room.
      const gas = ((await publicClient.estimateContractGas(call)) * 13n) / 10n;
      const { maxFeePerGas } = await publicClient.estimateFeesPerGas();
      if (!budget.allows(gas * maxFeePerGas)) {
        for (const g of good) settle(g, { status: "failed", error: "daily gas budget reached" });
        return;
      }
      for (const g of good) if (g.move.sealedDrawing !== "0x") await blobs.put(g.move.sealedDrawing);
      const hash = await walletClient.writeContract({ ...call, gas, chain: walletClient.chain });
      for (const g of good) this.setStatus(g.id, { status: "sent", txHash: hash });
      const receipt = await publicClient.waitForTransactionReceipt({ hash, timeout: 180_000 });
      budget.record(receipt.gasUsed * receipt.effectiveGasPrice);
      const results = parseEventLogs({
        abi: moveAbi, eventName: "MoveResult",
        logs: receipt.logs.filter((l) => l.address.toLowerCase() === contract.toLowerCase()),
      });
      good.forEach((g, i) => {
        const ok = receipt.status === "success" && results.find((r) => r.args.index === BigInt(i))?.args.ok === true;
        settle(g, ok ? { status: "applied", txHash: hash } : { status: "failed", txHash: hash, error: "rejected on-chain" });
      });
    } catch (e) {
      console.error("batch failed:", e instanceof BaseError ? e.shortMessage : e);
      for (const item of unsettled) settle(item, { status: "failed", error: "could not send, try again" });
    } finally {
      this.busy = false;
    }
  }
}
