/** Strict parsers for untrusted request bodies. */
import { getAddress, isAddress, isHex, size, type Hex } from "viem";
import type { Move } from "../../shared/src/codec.ts";

export class BadRequest extends Error {}

function fail(field: string): never {
  throw new BadRequest(`invalid ${field}`);
}

export function object(v: unknown, field = "body"): Record<string, unknown> {
  if (typeof v !== "object" || v === null || Array.isArray(v)) fail(field);
  return v as Record<string, unknown>;
}

export function address(v: unknown, field: string): Hex {
  if (typeof v !== "string" || !isAddress(v, { strict: false })) fail(field);
  return getAddress(v);
}

export function bytes(v: unknown, field: string, maxBytes: number): Hex {
  if (typeof v !== "string" || v.length > 2 + maxBytes * 2 || v.length % 2 !== 0 || !isHex(v, { strict: true })) fail(field);
  return v as Hex;
}

export function uint(v: unknown, field: string, bits: number): bigint {
  if (typeof v !== "string" && typeof v !== "number") fail(field);
  if (typeof v === "number" && !Number.isSafeInteger(v)) fail(field);
  if (!/^(0|[1-9]\d{0,77})$/.test(String(v))) fail(field);
  const n = BigInt(v);
  if (n >> BigInt(bits) !== 0n) fail(field);
  return n;
}

export function move(v: unknown): Move {
  const m = object(v, "move");
  if (!Array.isArray(m.handles) || m.handles.length > 3) fail("handles");
  const handles = m.handles.map((h) => {
    const hex = bytes(h, "handles", 32);
    if (size(hex) !== 32) fail("handles");
    return hex;
  });
  const kind = Number(uint(m.kind, "kind", 8));
  if (kind < 1 || kind > 7) fail("kind");
  return {
    player: address(m.player, "player"),
    sessionKey: address(m.sessionKey, "sessionKey"),
    nonce: uint(m.nonce, "nonce", 64),
    deadline: uint(m.deadline, "deadline", 64),
    kind,
    target: uint(m.target, "target", 256),
    step: Number(uint(m.step, "step", 32)),
    data: bytes(m.data, "data", 512),
    handles,
    inputProof: bytes(m.inputProof, "inputProof", 8192),
    sealedDrawing: bytes(m.sealedDrawing, "sealedDrawing", 1088),
    sig: bytes(m.sig, "sig", 65),
  };
}
