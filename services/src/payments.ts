/**
 * Drives the permissionless second half of paid and staked rooms: deliver the public "did it pay"
 * proofs, close tables, and push payouts. Every call here is open to anyone and pays only the
 * address the contract already recorded.
 */
import { parseAbi, type Hex, type PublicClient } from "viem";

export const paymentEvents = parseAbi([
  "event RewardEarned(address indexed player, uint256 amount)",
  "event PaymentRequested(uint256 indexed roomId, bytes32 paid)",
  "event RoomActivated(uint256 indexed roomId)",
  "event StakedRoomCreated(uint256 indexed roomId, address indexed host, uint64 stake)",
  "event StakeRequested(uint256 indexed roomId, address indexed player, bytes32 paid)",
  "event StakeResolved(uint256 indexed roomId, address indexed player, bool paid, bool seated)",
  "event Cancelled(uint256 indexed roomId)",
  "event Settled(uint256 indexed roomId, uint256 bestScore, uint256 winners)",
  "event Claimed(uint256 indexed roomId, address indexed player, uint64 amount)",
]);

export const stakedAbi = parseAbi([
  "function activateRoom(uint256 roomId, bytes cleartext, bytes proof)",
  "function confirm(uint256 roomId, address player, bytes cleartext, bytes proof)",
  "function cancel(uint256 roomId)",
  "function settle(uint256 roomId)",
  "function refundStuck(uint256 roomId)",
  "function claim(uint256 roomId, address player)",
  "function claimReward(address player)",
  "function tables(uint256 roomId) view returns (uint8 status, uint8 seats, uint8 seated, uint40 createdAt, uint40 filledAt, uint64 stake)",
  "function owed(uint256 roomId, address player) view returns (uint256)",
  "function seatsOf(uint256 roomId) view returns (address[])",
]);

export interface Table { status: number; seats: number; seated: number; createdAt: number; filledAt: number }
export interface PaymentLog { eventName: string; args: { roomId: bigint; player?: Hex; paid?: Hex | boolean; amount?: bigint } }

export interface PaymentsDeps {
  logs(): Promise<PaymentLog[]>;
  table(roomId: bigint): Promise<Table>;
  owed(roomId: bigint, player: Hex): Promise<bigint>;
  seatsOf(roomId: bigint): Promise<readonly Hex[]>;
  publicDecrypt(handles: Hex[]): Promise<{ cleartexts: Hex; proof: Hex }>;
  /** Simulates first, so a call that is not yet allowed throws without spending gas. */
  write(target: "game" | "staked", functionName: string, args: readonly unknown[]): Promise<void>;
}

const OPEN = 1;
const CLOSED = 2;

export class Payments {
  private activations = new Map<bigint, Hex>();
  private stakes = new Map<string, { roomId: bigint; player: Hex; paid: Hex }>();
  private tables = new Set<bigint>();
  /** Players with earnings nobody has pushed to them yet. */
  private earners = new Set<Hex>();
  private busy = false;
  private deps: PaymentsDeps;

  constructor(deps: PaymentsDeps) {
    this.deps = deps;
  }

  private apply({ eventName, args }: PaymentLog) {
    const { roomId, player, paid } = args;
    const key = `${roomId}:${player}`;
    if (eventName === "PaymentRequested") this.activations.set(roomId, paid as Hex);
    else if (eventName === "RoomActivated") this.activations.delete(roomId);
    else if (eventName === "StakedRoomCreated") this.tables.add(roomId);
    else if (eventName === "StakeRequested") this.stakes.set(key, { roomId, player: player!, paid: paid as Hex });
    else if (eventName === "StakeResolved") this.stakes.delete(key);
    else if (eventName === "RewardEarned") this.earners.add(player!);
  }

  private async attempt(label: string, fn: () => Promise<void>) {
    try {
      await fn();
    } catch (e) {
      console.error(`payments: ${label} failed:`, (e as { shortMessage?: string }).shortMessage ?? e);
    }
  }

  async tick(now = Math.floor(Date.now() / 1000)): Promise<void> {
    if (this.busy) return;
    this.busy = true;
    try {
      for (const log of await this.deps.logs()) this.apply(log);
      for (const [roomId, paid] of this.activations) {
        await this.attempt(`activate ${roomId}`, async () => {
          const r = await this.deps.publicDecrypt([paid]);
          await this.deps.write("game", "activateRoom", [roomId, r.cleartexts, r.proof]);
          this.activations.delete(roomId);
        });
      }
      for (const [key, s] of this.stakes) {
        await this.attempt(`confirm ${key}`, async () => {
          const r = await this.deps.publicDecrypt([s.paid]);
          await this.deps.write("staked", "confirm", [s.roomId, s.player, r.cleartexts, r.proof]);
          this.stakes.delete(key);
        });
      }
      // A daily limit may hold part back; the player can claim the rest, and new earnings push it too.
      for (const player of this.earners) {
        await this.attempt(`reward ${player}`, async () => {
          await this.deps.write("game", "claimReward", [player]);
          this.earners.delete(player);
        });
      }
      for (const roomId of this.tables) await this.attempt(`table ${roomId}`, () => this.close(roomId, now));
    } finally {
      this.busy = false;
    }
  }

  private async close(roomId: bigint, now: number) {
    const t = await this.deps.table(roomId);
    if (t.status === OPEN) {
      const full = t.seated === t.seats;
      if (!full && now > t.createdAt + 86_400) await this.deps.write("staked", "cancel", [roomId]);
      else if (full) {
        // Not ready yet is the normal case, so a refused settlement is not an error.
        const settled = await this.deps.write("staked", "settle", [roomId]).then(() => true, () => false);
        if (!settled && now > t.filledAt + (t.seats + 7) * 86_400) await this.deps.write("staked", "refundStuck", [roomId]);
      }
      return;
    }
    if (t.status !== CLOSED) return;
    let owing = false;
    for (const player of await this.deps.seatsOf(roomId)) {
      if ((await this.deps.owed(roomId, player)) === 0n) continue;
      await this.deps.write("staked", "claim", [roomId, player]).catch(() => (owing = true));
    }
    // Late confirmations can still create a debt, so keep watching while any stake is unresolved.
    if (!owing && ![...this.stakes.values()].some((s) => s.roomId === roomId)) this.tables.delete(roomId);
  }
}

/** New payment events since the last call, from both contracts, a few blocks behind the head. */
export function paymentLogs(client: PublicClient, addresses: Hex[], fromBlock: bigint, confirmations: bigint) {
  let next = fromBlock;
  const out: PaymentLog[] = [];
  return async (): Promise<PaymentLog[]> => {
    const head = (await client.getBlockNumber({ cacheTime: 0 })) - confirmations;
    // 'out' outlives a failed call, so ranges already read are not lost.
    while (next <= head) {
      const toBlock = next + 1999n < head ? next + 1999n : head;
      out.push(...((await client.getLogs({ address: addresses, events: paymentEvents, fromBlock: next, toBlock, strict: true })) as unknown as PaymentLog[]));
      next = toBlock + 1n;
    }
    return out.splice(0);
  };
}
