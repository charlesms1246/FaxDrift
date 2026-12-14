/**
 * Pairing a port device (Discord, Notion) with a player. The device shows a short one-time code; the
 * player enters it on the main site. Nothing here grants access by itself: the delegation still has to
 * be signed by both the player's wallet and the device key, and is checked on-chain.
 */
import { randomInt, randomUUID } from "node:crypto";
import type { Hex } from "viem";

export interface Link { id: string; sessionKey: Hex; expiresAt: number; player?: Hex; delegationExpiry?: bigint; sessionKeySig?: Hex }

export class Links {
  private byCode = new Map<string, Link>();
  private byId = new Map<string, Link>();
  private ttlMs: number;
  private max: number;

  constructor(ttlMs = 5 * 60_000, max = 2000) {
    this.ttlMs = ttlMs;
    this.max = max;
  }

  private sweep(now: number) {
    for (const [code, link] of this.byCode) if (link.expiresAt <= now) this.byCode.delete(code);
    for (const [id, link] of this.byId) if (link.expiresAt <= now) this.byId.delete(id);
  }

  start(sessionKey: Hex, now = Date.now()): { code: string; id: string } | null {
    this.sweep(now);
    if (this.byId.size >= this.max) return null;
    let code: string;
    do code = String(randomInt(1_000_000)).padStart(6, "0");
    while (this.byCode.has(code));
    const link: Link = { id: randomUUID(), sessionKey, expiresAt: now + this.ttlMs };
    this.byCode.set(code, link);
    this.byId.set(link.id, link);
    return { code, id: link.id };
  }

  /** A code works exactly once. */
  claim(code: string, player: Hex, delegationExpiry: bigint, now = Date.now()): Link | null {
    this.sweep(now);
    const link = this.byCode.get(code);
    if (!link) return null;
    this.byCode.delete(code);
    link.player = player;
    link.delegationExpiry = delegationExpiry;
    return link;
  }

  get(id: string, now = Date.now()): Link | null {
    this.sweep(now);
    return this.byId.get(id) ?? null;
  }

  sign(id: string, sessionKeySig: Hex, now = Date.now()): boolean {
    const link = this.get(id, now);
    if (!link?.player || link.sessionKeySig) return false;
    link.sessionKeySig = sessionKeySig;
    return true;
  }
}
