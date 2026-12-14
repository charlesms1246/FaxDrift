/** Leaderboard, weekly seasons and day streaks, rebuilt from contract events after any restart. */
import { parseAbi, type Hex, type PublicClient } from "viem";

const events = parseAbi([
  "event PageSubmitted(uint256 indexed chainId, uint8 step, address indexed player, uint8 kind)",
  "event Points(uint256 indexed chainId, address indexed player, uint32 relay, uint32 rarity)",
]);

const DAY = 86_400;
/** Days since the epoch; weeks start on Monday (1970-01-01 was a Thursday). */
export const dayOf = (timestamp: number) => Math.floor(timestamp / DAY);
export const seasonOf = (day: number) => Math.floor((day + 3) / 7);

export interface Row { player: Hex; relay: number; rarity: number; total: number; turns: number }

export class Stats {
  private seasons = new Map<number, Map<Hex, Row>>();
  private allTime = new Map<Hex, Row>();
  private days = new Map<Hex, Set<number>>();

  private row(table: Map<Hex, Row>, player: Hex): Row {
    let r = table.get(player);
    if (!r) table.set(player, (r = { player, relay: 0, rarity: 0, total: 0, turns: 0 }));
    return r;
  }

  private tables(day: number) {
    const season = seasonOf(day);
    let current = this.seasons.get(season);
    if (!current) this.seasons.set(season, (current = new Map()));
    return [this.allTime, current];
  }

  turn(player: Hex, timestamp: number) {
    const day = dayOf(timestamp);
    for (const t of this.tables(day)) this.row(t, player).turns++;
    let days = this.days.get(player);
    if (!days) this.days.set(player, (days = new Set()));
    days.add(day);
  }

  points(player: Hex, relay: number, rarity: number, timestamp: number) {
    for (const t of this.tables(dayOf(timestamp))) {
      const r = this.row(t, player);
      r.relay += relay;
      r.rarity += rarity;
      r.total += relay + rarity;
    }
  }

  /** Consecutive days with at least one turn, ending today or yesterday. */
  streak(player: Hex, now: number): number {
    const days = this.days.get(player);
    if (!days) return 0;
    let day = dayOf(now);
    if (!days.has(day)) day--;
    let n = 0;
    while (days.has(day - n)) n++;
    return n;
  }

  leaderboard(season: number | "all", limit = 50): Row[] {
    const table = season === "all" ? this.allTime : this.seasons.get(season);
    return [...(table?.values() ?? [])]
      .sort((a, b) => b.total - a.total || b.turns - a.turns || (a.player < b.player ? -1 : 1))
      .slice(0, limit);
  }

  player(player: Hex, now: number) {
    const empty = { player, relay: 0, rarity: 0, total: 0, turns: 0 };
    return {
      allTime: this.allTime.get(player) ?? empty,
      season: this.seasons.get(seasonOf(dayOf(now)))?.get(player) ?? empty,
      streak: this.streak(player, now),
    };
  }
}

/** Follows the contract's logs in bounded ranges, a few blocks behind the head to avoid reorgs. */
export class Indexer {
  private next: bigint;
  private busy = false;
  private client: PublicClient;
  private address: Hex;
  private stats: Stats;
  private confirmations: bigint;

  constructor(client: PublicClient, address: Hex, stats: Stats, fromBlock: bigint, confirmations = 2n) {
    this.client = client;
    this.address = address;
    this.stats = stats;
    this.next = fromBlock;
    this.confirmations = confirmations;
  }

  async tick(range = 2000n): Promise<void> {
    if (this.busy) return;
    this.busy = true;
    try {
      const head = (await this.client.getBlockNumber({ cacheTime: 0 })) - this.confirmations;
      while (this.next <= head) {
        const toBlock = this.next + range - 1n < head ? this.next + range - 1n : head;
        const logs = await this.client.getLogs({ address: this.address, events, fromBlock: this.next, toBlock, strict: true });
        const times = new Map<bigint, number>();
        for (const block of new Set(logs.map((l) => l.blockNumber!))) {
          times.set(block, Number((await this.client.getBlock({ blockNumber: block })).timestamp));
        }
        // Applied only once everything for the range has arrived, so a retry never counts twice.
        for (const log of logs) {
          const at = times.get(log.blockNumber!)!;
          if (log.eventName === "Points") this.stats.points(log.args.player, log.args.relay, log.args.rarity, at);
          else this.stats.turn(log.args.player, at);
        }
        this.next = toBlock + 1n;
      }
    } catch (e) {
      console.error("indexer:", (e as { shortMessage?: string }).shortMessage ?? e);
    } finally {
      this.busy = false;
    }
  }
}
