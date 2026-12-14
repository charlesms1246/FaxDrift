import { encodeAbiParameters, getAddress, isAddress, keccak256, parseEventLogs, type Hex } from "viem";
import { delegateTypes, revokeTypes } from "../../../shared/src/codec.ts";
import { gameAbi, stakedAbi, tokenAbi, usdtAbi } from "./abi.ts";
import type { ChainDeps, Wallet } from "./chain.ts";
import type {
  Address, Board, LinkRequest, Live, PlayerStats, Progress, RoomSettings, RoomStatus, StakedTable, Standing,
} from "./types.ts";

const ZERO32 = `0x${"0".repeat(64)}` as const;
const LINK_SECS = 30 * 86400;
const OPERATOR_SECS = 3600;
const FAUCET_AMOUNT = 100_000_000n; // 100 test cUSDT
const LINK_WAIT_MS = 4 * 60_000;

export function roomData(settings: RoomSettings): Hex {
  return encodeAbiParameters(
    [{ type: "uint8" }, { type: "uint32" }, { type: "uint32" }, { type: "bytes32" }, { type: "bytes32" }, { type: "bool" }],
    [
      settings.seats, settings.drawSecs, settings.readSecs, settings.dictHash,
      settings.inviteSecret ? keccak256(settings.inviteSecret as Hex) : ZERO32, settings.botsAllowed,
    ],
  );
}

const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) && v >= 0 ? v : 0);
function standing(raw: unknown): Standing {
  const r = (typeof raw === "object" && raw ? raw : {}) as Record<string, unknown>;
  return {
    player: typeof r.player === "string" && isAddress(r.player, { strict: false }) ? getAddress(r.player) : "",
    relay: num(r.relay), rarity: num(r.rarity), total: num(r.total), turns: num(r.turns),
  };
}

/** Money, rankings and device linking. Everything that spends goes through the player's own wallet. */
export class LiveChain implements Live {
  constructor(
    private readonly deps: ChainDeps,
    private readonly wallet: () => Wallet,
    private readonly domain: () => { name: string; version: string; chainId: number; verifyingContract: Hex },
  ) {}

  private async token(): Promise<Address> {
    const [token] = (await this.deps.read("reward")) as [Address];
    if (/^0x0{40}$/.test(token)) throw new Error("This game has no token configured");
    return token;
  }
  private staking = async () => (await this.deps.read("stakedRooms")) as Address;
  private escrow = async <T>(functionName: string, args: readonly unknown[]) =>
    (await this.deps.readAt(await this.staking(), stakedAbi, functionName, args)) as T;

  /** Lets one contract pull from the player's balance for an hour, and no longer. */
  private async allow(spender: Address, progress: Progress) {
    const wallet = this.wallet();
    const token = await this.token();
    if (await this.deps.readAt(token, tokenAbi, "isOperator", [wallet.address, spender])) return;
    progress("Approve the transfer in your wallet");
    await wallet.write(token, tokenAbi, "setOperator", [spender, Math.floor(Date.now() / 1000) + OPERATOR_SECS]);
  }

  async roomStatus(roomId: string): Promise<RoomStatus> {
    const [active, staked, fee, paid] = (await this.deps.read("roomStatus", [BigInt(roomId)])) as [boolean, boolean, bigint, Hex];
    return { active, staked, fee, paymentPending: paid !== ZERO32 };
  }

  async payRoom(roomId: string, progress: Progress) {
    const n = BigInt(roomId);
    const wallet = this.wallet();
    if (!(await this.roomStatus(roomId)).paymentPending) {
      await this.allow(this.deps.contract, progress);
      progress("Paying the host fee");
      await wallet.write(this.deps.contract, gameAbi, "payRoom", [n]);
    }
    progress("Proving the payment moved");
    await this.resolve(
      async () => ((await this.deps.read("roomStatus", [n])) as [boolean, boolean, bigint, Hex])[3],
      (out) => wallet.write(this.deps.contract, gameAbi, "activateRoom", [n, out.encoded, out.proof]),
    );
    if (!(await this.roomStatus(roomId)).active) throw new Error("No tokens moved. Get test cUSDT under Account and try again");
  }

  /**
   * Submits the decryption proof for a pending payment. The keeper does the same, so whoever is second
   * finds the payment already resolved; that is success, not an error.
   */
  private async resolve(
    pending: () => Promise<Hex>,
    submit: (out: { encoded: Hex; proof: Hex }) => Promise<unknown>,
  ) {
    const handle = await pending();
    if (handle === ZERO32) return;
    try {
      await submit(await this.deps.fhe.publicDecrypt([handle]));
    } catch (error) {
      if ((await pending()) !== ZERO32) throw error;
    }
  }

  async createStakedRoom(settings: RoomSettings, stake: bigint, progress: Progress): Promise<string> {
    const wallet = this.wallet();
    const staking = await this.staking();
    progress("Opening the table in your wallet");
    const logs = await wallet.write(staking, stakedAbi, "create", [roomData({ ...settings, botsAllowed: false }), stake]);
    const mine = parseEventLogs({ abi: stakedAbi, eventName: "StakedRoomCreated", logs })
      .filter((l) => l.address.toLowerCase() === staking.toLowerCase()).at(-1);
    if (!mine) throw new Error("The room was not created");
    return mine.args.roomId.toString();
  }

  async stakedTable(roomId: string): Promise<StakedTable> {
    const n = BigInt(roomId);
    const me = this.wallet().address;
    const [table, entry, seated, owed] = await Promise.all([
      this.escrow<[number, number, number, number, number, bigint, Hex]>("tables", [n]),
      this.escrow<[Hex, Hex]>("entries", [n, me]),
      this.escrow<boolean>("seated", [n, me]),
      this.escrow<bigint>("owed", [n, me]),
    ]);
    return { open: table[0] === 1, createdAt: table[3], stake: table[5], seated, pending: entry[0] !== ZERO32, owed };
  }

  async stake(roomId: string, inviteSecret: string, progress: Progress) {
    const n = BigInt(roomId);
    const wallet = this.wallet();
    const staking = await this.staking();
    if (!(await this.stakedTable(roomId)).pending) {
      await this.allow(staking, progress);
      progress("Staking");
      await wallet.write(staking, stakedAbi, "enter", [n, inviteSecret || ZERO32]);
    }
    progress("Proving the stake moved");
    await this.resolve(
      async () => (await this.escrow<[Hex, Hex]>("entries", [n, wallet.address]))[0],
      (out) => wallet.write(staking, stakedAbi, "confirm", [n, wallet.address, out.encoded, out.proof]),
    );
    const after = await this.stakedTable(roomId);
    if (!after.seated) {
      throw new Error(after.owed ? "The table was already full. Your stake is waiting to be claimed" : "No tokens moved. Get test cUSDT under Account and try again");
    }
  }

  private async escrowWrite(functionName: string, args: readonly unknown[], progress: Progress) {
    progress("Confirm in your wallet");
    await this.wallet().write(await this.staking(), stakedAbi, functionName, args);
  }
  settleStake(roomId: string, progress: Progress) { return this.escrowWrite("settle", [BigInt(roomId)], progress); }
  claimStake(roomId: string, progress: Progress) { return this.escrowWrite("claim", [BigInt(roomId), this.wallet().address], progress); }
  cancelStake(roomId: string, progress: Progress) { return this.escrowWrite("cancel", [BigInt(roomId)], progress); }

  async balance(progress: Progress): Promise<bigint> {
    const token = await this.token();
    const handle = (await this.deps.readAt(token, tokenAbi, "confidentialBalanceOf", [this.wallet().address])) as Hex;
    if (handle === ZERO32) return 0n;
    progress("Decrypting your balance");
    const [value] = await this.deps.fhe.userDecrypt([handle], token);
    return value!;
  }

  /** Test tokens only: the public wrapper mints and wraps, a local mock mints directly. */
  async faucet(progress: Progress) {
    const wallet = this.wallet();
    const token = await this.token();
    const underlying = (await this.deps.readAt(token, tokenAbi, "underlying").catch(() => null)) as Address | null;
    if (!underlying) {
      progress("Minting test tokens");
      await wallet.write(token, tokenAbi, "mint", [wallet.address, FAUCET_AMOUNT]);
      return;
    }
    progress("Minting test USDT (1 of 3)");
    await wallet.write(underlying, usdtAbi, "mint", [wallet.address, FAUCET_AMOUNT]);
    progress("Approving the wrapper (2 of 3)");
    await wallet.write(underlying, usdtAbi, "approve", [token, FAUCET_AMOUNT]);
    progress("Wrapping into cUSDT (3 of 3)");
    await wallet.write(token, tokenAbi, "wrap", [wallet.address, FAUCET_AMOUNT]);
  }

  async rewardOwed() {
    return (await this.deps.read("rewardOwed", [this.wallet().address])) as bigint;
  }
  async claimReward(progress: Progress) {
    progress("Confirm in your wallet");
    await this.wallet().write(this.deps.contract, gameAbi, "claimReward", [this.wallet().address]);
  }

  async leaderboard(season: "current" | "all"): Promise<Board> {
    const raw = await this.deps.api.leaderboard(season);
    return {
      season: raw.season === "all" ? "all" : num(raw.season), current: num(raw.current),
      rows: Array.isArray(raw.rows) ? raw.rows.map(standing) : [],
    };
  }
  async playerStats(player: Address): Promise<PlayerStats> {
    const raw = await this.deps.api.player(player);
    return { allTime: standing(raw.allTime), season: standing(raw.season), streak: num(raw.streak) };
  }

  async claimLink(code: string): Promise<LinkRequest> {
    if (!/^\d{6}$/.test(code)) throw new Error("The code is six digits");
    const player = this.wallet().address;
    const expiry = Math.floor(Date.now() / 1000) + LINK_SECS;
    const raw = await this.deps.api.claimLink({ code, player, expiry });
    const { id, sessionKey } = raw as { id?: unknown; sessionKey?: unknown };
    if (typeof id !== "string" || typeof sessionKey !== "string" || !isAddress(sessionKey)) throw new Error("The relayer sent nonsense");
    if (sessionKey.toLowerCase() === player.toLowerCase()) throw new Error("That is not a device key");
    return { id, sessionKey: getAddress(sessionKey), expiry };
  }

  async authorizeLink({ id, sessionKey, expiry }: LinkRequest, progress: Progress) {
    const wallet = this.wallet();
    const message = { player: wallet.address, sessionKey, expiry: BigInt(expiry) };
    progress("Sign in your wallet");
    const playerSig = await wallet.signTypedData({ domain: this.domain(), types: delegateTypes, primaryType: "Delegate", message });
    progress("Waiting for the device to sign");
    let sessionKeySig: unknown;
    for (let waited = 0; !sessionKeySig && waited < LINK_WAIT_MS; waited += this.deps.pollMs ?? 2000) {
      sessionKeySig = (await this.deps.api.link(id)).sessionKeySig;
      if (!sessionKeySig) await new Promise((r) => setTimeout(r, this.deps.pollMs ?? 2000));
    }
    if (typeof sessionKeySig !== "string") throw new Error("The device never answered. Ask it for a new code");
    progress("Registering the device");
    const hash = await this.deps.api.delegate({ ...message, playerSig, sessionKeySig });
    await this.deps.receiptLogs(hash);
    this.saveLinks([...this.linkedKeys().filter((k) => k.sessionKey !== sessionKey), { id, sessionKey, expiry }]);
  }

  private linkKey() { return `faxdrift:links:${this.deps.chainId}:${this.deps.contract}:${this.wallet().address}`; }
  private saveLinks(links: LinkRequest[]) { this.deps.storage.setItem(this.linkKey(), JSON.stringify(links)); }
  linkedKeys(): LinkRequest[] {
    try {
      return JSON.parse(this.deps.storage.getItem(this.linkKey()) ?? "[]") as LinkRequest[];
    } catch {
      return [];
    }
  }

  async revokeLink(sessionKey: Address, progress: Progress) {
    const wallet = this.wallet();
    progress("Sign in your wallet");
    const playerSig = await wallet.signTypedData({
      domain: this.domain(), types: revokeTypes, primaryType: "Revoke", message: { player: wallet.address, sessionKey },
    });
    const hash = await this.deps.api.revoke({ player: wallet.address, sessionKey, playerSig });
    await this.deps.receiptLogs(hash);
    this.saveLinks(this.linkedKeys().filter((k) => k.sessionKey !== sessionKey));
  }
}
