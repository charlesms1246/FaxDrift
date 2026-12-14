import { gameAbi } from "./chain.ts";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { recoverTypedDataAddress, type Hex, type PublicClient, type WalletClient } from "viem";
import { Award, eip712Domain, modelBotsTypes, packWords, promptTypes, voteTypes } from "../../shared/src/codec.ts";
import { buildDictionary } from "../../shared/src/dictionary.ts";
import type { PromptVotes } from "./prompts.ts";
import type { ModelRooms } from "./model-rooms.ts";
import { moveAbi } from "./abi.ts";
import { BadRequest, address, bytes, move, object, uint } from "./parse.ts";
import type { Relayer } from "./relayer.ts";
import { DailyCap, networkKey, RateLimit, type Budget } from "./limits.ts";
import type { BlobStore, Reports } from "./store.ts";
import type { Votes } from "./votes.ts";
import type { Links } from "./links.ts";
import { dayOf, seasonOf, type Stats } from "./stats.ts";

const MAX_BODY = 32 * 1024;

export interface ServerDeps {
  relayer: Relayer;
  blobs: BlobStore;
  reports: Reports;
  votes: Votes;
  prompts: PromptVotes;
  modelRooms: ModelRooms;
  /** True when a hosted model is configured. */
  modelAvailable: boolean;
  links: Links;
  stats: Stats;
  budget: Budget;
  publicClient: PublicClient;
  walletClient: WalletClient;
  contract: Hex;
  chainId: number;
  /** RPC URL handed to browsers. Never the keyed one the relayer itself uses. */
  publicRpcUrl: string;
  allowedOrigins: string[];
  trustProxy: boolean;
}

async function readBody(req: IncomingMessage): Promise<unknown> {
  if (!req.headers["content-type"]?.startsWith("application/json")) throw new BadRequest("expected JSON");
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    size += (chunk as Buffer).length;
    if (size > MAX_BODY) throw new BadRequest("body too large");
    chunks.push(chunk as Buffer);
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } catch {
    throw new BadRequest("invalid JSON");
  }
}

const WORD_COUNT = buildDictionary().words.length;
const isWord = (i: number) => i >= 0 && i < WORD_COUNT;

export function createRelayerServer(d: ServerDeps): Server {
  const reads = new RateLimit(120, 10);
  // Per-address limits fall to anyone with many addresses, so there are ceilings across all clients too.
  const allWrites = new RateLimit(60, 5);
  const allSponsored = new RateLimit(20, 1 / 30);
  const movesByPlayer = new DailyCap(200);
  const movesByNetwork = new DailyCap(600);
  const sponsoredByNetwork = new DailyCap(20);
  const writes = new RateLimit(20, 1);
  const sponsored = new RateLimit(4, 1 / 60);
  // Codes are six digits, so guessing has to stay slow.
  const claims = new RateLimit(5, 1 / 30);

  const clientIp = (req: IncomingMessage) => {
    // The last hop is the one appended by our own proxy; earlier entries are client-controlled.
    const forwarded = d.trustProxy ? String(req.headers["x-forwarded-for"] ?? "").split(",").pop()?.trim() : "";
    return networkKey(forwarded || req.socket.remoteAddress || "unknown");
  };

  /** Delegation and revocation cost gas, so they are rate limited harder and count against the budget. */
  async function sponsor(functionName: "delegate" | "revoke", args: readonly unknown[], ip: string) {
    if (!sponsored.take(ip) || !sponsoredByNetwork.take(ip) || !allSponsored.take("all")) return { status: 429, body: { error: "slow down" } };
    const call = { address: d.contract, abi: moveAbi, functionName, args, account: d.walletClient.account! } as never;
    let gas: bigint;
    try {
      gas = await d.publicClient.estimateContractGas(call);
    } catch {
      throw new BadRequest("the contract refused this request");
    }
    const { maxFeePerGas } = await d.publicClient.estimateFeesPerGas();
    if (!d.budget.allows(gas * maxFeePerGas)) return { status: 503, body: { error: "daily gas budget reached" } };
    d.budget.record(gas * maxFeePerGas);
    const txHash = await d.walletClient.writeContract({ ...(call as object), gas, chain: d.walletClient.chain } as never);
    return { status: 200, body: { txHash } };
  }

  const chainOf = (chainId: bigint) =>
    d.publicClient.readContract({ address: d.contract, abi: gameAbi, functionName: "chain", args: [chainId] }) as Promise<{ printed: boolean; length: number }>;

  async function castVote(raw: unknown) {
    const v = object(raw);
    const award = Object.values(Award).find((a) => a === Award[v.award as keyof typeof Award]);
    if (award === undefined) throw new BadRequest("invalid award");
    const chainId = uint(v.chainId, "chainId", 256);
    const step = Number(uint(v.step, "step", 8));
    const voter = address(v.voter, "voter");
    const sessionKey = address(v.sessionKey, "sessionKey");
    const signature = bytes(v.sig, "sig", 65);
    const signer = await recoverTypedDataAddress({
      domain: eip712Domain(d.chainId, d.contract), types: voteTypes, primaryType: "Vote",
      message: { voter, sessionKey, chainId, award, step }, signature,
    }).catch(() => null);
    if (signer !== sessionKey) throw new BadRequest("bad signature");
    const expiry = (await d.publicClient.readContract({
      address: d.contract, abi: moveAbi, functionName: "delegationExpiry", args: [voter, sessionKey],
    })) as bigint;
    if (expiry < BigInt(Math.floor(Date.now() / 1000))) throw new BadRequest("session expired");
    if (!(await chainOf(chainId)).printed) throw new BadRequest("this roll has not printed");
    await d.votes.cast({ chainId: chainId.toString(), award, step, voter });
    return { status: 200, body: { ok: true } };
  }

  async function votePrompt(raw: unknown) {
    const v = object(raw);
    const day = Number(uint(v.day, "day", 32));
    if (day !== dayOf(Math.floor(Date.now() / 1000)) + 1) throw new BadRequest("votes are for tomorrow");
    const ids = v.words;
    // Dictionary ids only, so a prompt can never carry free text.
    if (!Array.isArray(ids) || ids.length < 1 || ids.length > 3 || new Set(ids).size !== ids.length || !ids.every((i) => Number.isInteger(i) && isWord(i))) {
      throw new BadRequest("invalid words");
    }
    const voter = address(v.voter, "voter");
    const sessionKey = address(v.sessionKey, "sessionKey");
    const words = [...(ids as number[])].sort((a, b) => a - b);
    const signer = await recoverTypedDataAddress({
      domain: eip712Domain(d.chainId, d.contract), types: promptTypes, primaryType: "PromptVote",
      message: { voter, sessionKey, day, words: packWords(ids as number[]) }, signature: bytes(v.sig, "sig", 65),
    }).catch(() => null);
    if (signer !== sessionKey) throw new BadRequest("bad signature");
    const expiry = (await d.publicClient.readContract({
      address: d.contract, abi: moveAbi, functionName: "delegationExpiry", args: [voter, sessionKey],
    })) as bigint;
    if (expiry < BigInt(Math.floor(Date.now() / 1000))) throw new BadRequest("session expired");
    await d.prompts.cast(day, voter, words);
    return { status: 200, body: { ok: true } };
  }

  /** Only the room's creator, through a delegated play key, may let its drawings reach a model. */
  async function allowModel(raw: unknown) {
    const v = object(raw);
    const roomId = uint(v.roomId, "roomId", 64);
    const player = address(v.player, "player");
    const sessionKey = address(v.sessionKey, "sessionKey");
    const signer = await recoverTypedDataAddress({
      domain: eip712Domain(d.chainId, d.contract), types: modelBotsTypes, primaryType: "ModelBots",
      message: { player, sessionKey, roomId }, signature: bytes(v.sig, "sig", 65),
    }).catch(() => null);
    if (signer !== sessionKey) throw new BadRequest("bad signature");
    const expiry = (await d.publicClient.readContract({
      address: d.contract, abi: moveAbi, functionName: "delegationExpiry", args: [player, sessionKey],
    })) as bigint;
    if (expiry < BigInt(Math.floor(Date.now() / 1000))) throw new BadRequest("session expired");
    const room = (await d.publicClient.readContract({ address: d.contract, abi: gameAbi, functionName: "room", args: [roomId] })) as { creator: string };
    if (room.creator.toLowerCase() !== player.toLowerCase()) throw new BadRequest("only the host can allow this");
    if (!d.modelAvailable) throw new BadRequest("no model is configured");
    if (!(await d.modelRooms.allow(roomId))) return { status: 503, body: { error: "no more rooms can be listed" } };
    return { status: 200, body: { ok: true } };
  }

  async function route(req: IncomingMessage): Promise<{ status: number; body: unknown }> {
    const url = new URL(req.url ?? "/", "http://relayer");
    const ip = clientIp(req);
    const path = url.pathname;
    if (req.method === "GET") {
      if (!reads.take(ip)) return { status: 429, body: { error: "slow down" } };
      if (path === "/v1/config") {
        return { status: 200, body: { chainId: d.chainId, contract: d.contract, relayer: d.walletClient.account!.address, rpcUrl: d.publicRpcUrl } };
      }
      const model = /^\/v1\/rooms\/model\/(\d{1,19})$/.exec(path);
      if (model) return { status: 200, body: { allowed: d.modelRooms.has(BigInt(model[1]!)), available: d.modelAvailable } };
      if (path === "/v1/prompts") {
        const day = dayOf(Math.floor(Date.now() / 1000)) + 1;
        return { status: 200, body: { day, rows: d.prompts.top(day, 10) } };
      }
      if (path === "/v1/reports/hidden") return { status: 200, body: { pages: d.reports.hidden() } };
      let m = /^\/v1\/moves\/([0-9a-f-]{36})$/.exec(path);
      if (m) {
        const status = d.relayer.status(m[1]!);
        return status ? { status: 200, body: status } : { status: 404, body: { error: "unknown move" } };
      }
      const linked = /^\/v1\/link\/([0-9a-f-]{36})$/.exec(path);
      if (linked) {
        const link = d.links.get(linked[1]!);
        if (!link) return { status: 404, body: { error: "unknown or expired link" } };
        const { sessionKey, player, delegationExpiry, sessionKeySig } = link;
        return { status: 200, body: { sessionKey, player, expiry: delegationExpiry?.toString(), sessionKeySig } };
      }
      m = /^\/v1\/blobs\/(0x[0-9a-f]{64})$/.exec(path);
      if (m) {
        const sealed = await d.blobs.get(m[1]!);
        return sealed ? { status: 200, body: { sealed } } : { status: 404, body: { error: "unknown drawing" } };
      }
      m = /^\/v1\/votes\/(\d{1,20})$/.exec(path);
      if (m) return { status: 200, body: d.votes.tally(m[1]!) };
      const now = Math.floor(Date.now() / 1000);
      if (path === "/v1/leaderboard") {
        const current = seasonOf(dayOf(now));
        const asked = url.searchParams.get("season") ?? String(current);
        if (asked !== "all" && !/^\d{1,6}$/.test(asked)) throw new BadRequest("invalid season");
        const season = asked === "all" ? asked : Number(asked);
        return { status: 200, body: { season, current, rows: d.stats.leaderboard(season) } };
      }
      m = /^\/v1\/players\/(0x[0-9a-fA-F]{40})$/.exec(path);
      if (m) return { status: 200, body: d.stats.player(address(m[1], "player"), now) };
    }
    if (req.method === "POST") {
      if (!writes.take(ip) || !allWrites.take("all")) return { status: 429, body: { error: "slow down" } };
      const body = await readBody(req);
      if (path === "/v1/moves") {
        const signed = move(object(body).move);
        // Players act through delegated session keys; a throwaway key may not play for free as itself.
        if (signed.player === signed.sessionKey) throw new BadRequest("use a session key");
        const expiry = (await d.publicClient.readContract({
          address: d.contract, abi: moveAbi, functionName: "delegationExpiry", args: [signed.player, signed.sessionKey],
        })) as bigint;
        if (expiry < BigInt(Math.floor(Date.now() / 1000))) throw new BadRequest("session expired");
        if (!movesByNetwork.take(ip) || !movesByPlayer.take(signed.player)) return { status: 429, body: { error: "daily move limit reached" } };
        const id = await d.relayer.enqueue(signed);
        return { status: 200, body: { id } };
      }
      if (path === "/v1/votes") return castVote(body);
      if (path === "/v1/prompts") return votePrompt(body);
      if (path === "/v1/rooms/model") return allowModel(body);
      const b = object(body);
      if (path === "/v1/link") {
        const started = d.links.start(address(b.sessionKey, "sessionKey"));
        return started ? { status: 200, body: started } : { status: 503, body: { error: "try again shortly" } };
      }
      if (path === "/v1/link/claim") {
        if (!claims.take(ip)) return { status: 429, body: { error: "slow down" } };
        const code = typeof b.code === "string" && /^\d{6}$/.test(b.code) ? b.code : "";
        const link = code ? d.links.claim(code, address(b.player, "player"), uint(b.expiry, "expiry", 64)) : null;
        return link ? { status: 200, body: { id: link.id, sessionKey: link.sessionKey } } : { status: 404, body: { error: "unknown or expired code" } };
      }
      const signing = /^\/v1\/link\/([0-9a-f-]{36})$/.exec(path);
      if (signing) {
        const ok = d.links.sign(signing[1]!, bytes(b.sessionKeySig, "sessionKeySig", 65));
        return ok ? { status: 200, body: { ok } } : { status: 404, body: { error: "nothing to sign" } };
      }
      if (path === "/v1/delegate") {
        return sponsor("delegate", [
          address(b.player, "player"), address(b.sessionKey, "sessionKey"), uint(b.expiry, "expiry", 64),
          bytes(b.playerSig, "playerSig", 1024), bytes(b.sessionKeySig, "sessionKeySig", 65),
        ], ip);
      }
      if (path === "/v1/revoke") {
        return sponsor("revoke", [address(b.player, "player"), address(b.sessionKey, "sessionKey"), bytes(b.playerSig, "playerSig", 1024)], ip);
      }
      if (path === "/v1/reports") {
        const chainId = uint(b.chainId, "chainId", 64);
        const step = uint(b.step, "step", 8);
        const reason = typeof b.reason === "string" ? b.reason.slice(0, 200) : "";
        if (step >= BigInt((await chainOf(chainId)).length)) throw new BadRequest("unknown page");
        await d.reports.add(`${chainId}:${step}`, ip, reason);
        return { status: 200, body: { ok: true } };
      }
    }
    return { status: 404, body: { error: "not found" } };
  }

  function send(req: IncomingMessage, res: ServerResponse, status: number, body: unknown) {
    const origin = req.headers.origin;
    if (origin && d.allowedOrigins.includes(origin)) {
      res.setHeader("access-control-allow-origin", origin);
      res.setHeader("access-control-allow-headers", "content-type");
      res.setHeader("access-control-allow-methods", "GET, POST");
      res.setHeader("vary", "origin");
    }
    res.setHeader("x-content-type-options", "nosniff");
    res.setHeader("cross-origin-resource-policy", "cross-origin");
    res.setHeader("cache-control", "no-store");
    res.writeHead(status, { "content-type": "application/json" });
    res.end(body === null ? undefined : JSON.stringify(body));
  }

  const server = createServer((req, res) => {
    if (req.method === "OPTIONS") return send(req, res, 204, null);
    route(req).then(
      (r) => send(req, res, r.status, r.body),
      (e) => {
        if (!(e instanceof BadRequest)) console.error("request failed:", e?.shortMessage ?? e);
        send(req, res, e instanceof BadRequest ? 400 : 500, { error: e instanceof BadRequest ? e.message : "server error" });
      },
    );
  });
  server.requestTimeout = 15_000;
  server.headersTimeout = 10_000;
  return server;
}
