import { isHex, type Hex } from "viem";
import type { Move } from "../../../shared/src/codec.ts";

export interface MoveStatus { status: "queued" | "sent" | "applied" | "failed"; txHash?: Hex; error?: string }

export type RelayerApi = ReturnType<typeof relayerApi>;

/** Client for the move relayer. Every response is treated as untrusted. */
export function relayerApi(base: string, fetcher: typeof fetch = (...args) => fetch(...args)) {
  async function call(path: string, body?: unknown): Promise<Record<string, unknown>> {
    const init: RequestInit = body === undefined ? {} : {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body, (_, v) => (typeof v === "bigint" ? v.toString() : v)),
    };
    const res = await fetcher(base.replace(/\/$/, "") + path, { ...init, signal: AbortSignal.timeout(20_000) });
    const json: unknown = await res.json().catch(() => null);
    if (typeof json !== "object" || json === null) throw new Error("The relayer sent nonsense");
    const out = json as Record<string, unknown>;
    if (!res.ok) throw new Error(typeof out.error === "string" ? out.error : "The relayer refused");
    return out;
  }
  const text = (v: unknown) => {
    if (typeof v !== "string") throw new Error("The relayer sent nonsense");
    return v;
  };
  const hex = (v: unknown): Hex => {
    const s = text(v);
    if (!isHex(s)) throw new Error("The relayer sent nonsense");
    return s;
  };

  return {
    config: () => call("/v1/config"),
    delegate: async (body: unknown) => hex((await call("/v1/delegate", body)).txHash),
    revoke: async (body: unknown) => hex((await call("/v1/revoke", body)).txHash),
    move: async (move: Move) => text((await call("/v1/moves", { move })).id),
    status: async (id: string) => (await call(`/v1/moves/${encodeURIComponent(id)}`)) as unknown as MoveStatus,
    blob: async (hash: Hex) => hex((await call(`/v1/blobs/${hash}`)).sealed),
    leaderboard: (season: "current" | "all") => call(season === "all" ? "/v1/leaderboard?season=all" : "/v1/leaderboard"),
    player: (player: string) => call(`/v1/players/${encodeURIComponent(player)}`),
    prompts: () => call("/v1/prompts"),
    votePrompt: (body: unknown) => call("/v1/prompts", body),
    /** Kept copies of public decryptions; the caller checks the KMS signature before believing one. */
    reveals: async (handles: Hex[]) => {
      const out = await call("/v1/reveals", { handles });
      return { cleartexts: hex(out.cleartexts), proof: hex(out.proof) };
    },
    modelRoom: (roomId: string) => call(`/v1/rooms/model/${encodeURIComponent(roomId)}`),
    allowModelBots: (body: unknown) => call("/v1/rooms/model", body),
    vote: async (body: unknown) => { await call("/v1/votes", body); },
    votes: async (chainId: string) => call(`/v1/votes/${encodeURIComponent(chainId)}`),
    report: async (body: unknown) => { await call("/v1/reports", body); },
    hidden: async () => {
      const pages = (await call("/v1/reports/hidden")).pages;
      return new Set(Array.isArray(pages) ? pages.filter((p): p is string => typeof p === "string") : []);
    },
  };
}
