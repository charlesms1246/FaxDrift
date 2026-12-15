/**
 * Moves finished work forward: advances late rounds, prints finished chains and finalizes them.
 * Every action is permissionless on-chain, so this holds no special authority.
 */
import type { Hex } from "viem";
import type { GameReader } from "./chain.ts";

export interface KeeperDeps {
  game: GameReader;
  write(functionName: "advance" | "printChain" | "finalize", args: readonly unknown[]): Promise<void>;
  publicDecrypt(handles: Hex[]): Promise<{ cleartexts: Hex; proof: Hex }>;
  now?: () => number;
  /** Chains per finalize transaction. */
  batch?: number;
}

export class Keeper {
  private deps: KeeperDeps;
  private doneRooms = new Set<bigint>();
  private doneChains = new Set<bigint>();
  private busy = false;

  constructor(deps: KeeperDeps) {
    this.deps = deps;
  }

  private async attempt(label: string, fn: () => Promise<void>) {
    try {
      await fn();
    } catch (e) {
      console.error(`keeper: ${label} failed:`, (e as { shortMessage?: string }).shortMessage ?? e);
    }
  }

  async tick(): Promise<void> {
    if (this.busy) return;
    this.busy = true;
    try {
      await this.advanceRooms();
      await this.settleChains();
    } finally {
      this.busy = false;
    }
  }

  private async advanceRooms() {
    const { game, write } = this.deps;
    const now = BigInt(Math.floor((this.deps.now?.() ?? Date.now()) / 1000));
    const count = await game.roomCount();
    for (let id = 1n; id <= count; id++) {
      if (this.doneRooms.has(id)) continue;
      await this.attempt(`room ${id}`, async () => {
        const room = await game.room(id);
        if (room.joined < room.seats) return;
        if (room.round >= (await game.roomShape(id))[1]) this.doneRooms.add(id);
        else if (now > room.deadline) await write("advance", [id]);
      });
    }
  }

  /** A full table finishes many chains at once, so they are printed and decrypted together. */
  private async settleChains() {
    const { game, write, publicDecrypt, batch = 12 } = this.deps;
    const count = await game.chainCount();
    const ready: { id: bigint; cleartexts: Hex; proof: Hex }[] = [];
    const work: Promise<void>[] = [];
    let decrypting = 0;
    for (let id = 1n; id <= count && decrypting < batch; id++) {
      if (this.doneChains.has(id)) continue;
      await this.attempt(`chain ${id}`, async () => {
        const chain = await game.chain(id);
        if (chain.settled) { this.doneChains.add(id); return; }
        if (!chain.printed) {
          if (await game.printable(id)) work.push(this.attempt(`print ${id}`, () => write("printChain", [id])));
          return;
        }
        decrypting++;
        work.push(this.attempt(`decrypt ${id}`, async () => {
          const handles = [...(await game.handlesOf(id))];
          // A chain where every page was missed has nothing to decrypt.
          const revealed = handles.length ? await publicDecrypt(handles) : { cleartexts: "0x" as Hex, proof: "0x" as Hex };
          ready.push({ id, ...revealed });
        }));
      });
    }
    await Promise.all(work);
    await this.finalize(ready.sort((a, b) => (a.id < b.id ? -1 : 1)));
  }

  /** One transaction if it fits; otherwise split, so a single bad chain cannot hold back the rest. */
  private async finalize(ready: { id: bigint; cleartexts: Hex; proof: Hex }[]): Promise<void> {
    if (!ready.length) return;
    try {
      await this.deps.write("finalize", [ready.map((r) => r.id), ready.map((r) => r.cleartexts), ready.map((r) => r.proof)]);
      for (const r of ready) this.doneChains.add(r.id);
    } catch (e) {
      if (ready.length === 1) {
        console.error(`keeper: finalize ${ready[0]!.id} failed:`, (e as { shortMessage?: string }).shortMessage ?? e);
        return;
      }
      const half = Math.ceil(ready.length / 2);
      await this.finalize(ready.slice(0, half));
      await this.finalize(ready.slice(half));
    }
  }
}
