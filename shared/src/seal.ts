import { MAX_SEALED } from "./strokes.ts";

/** AES-128-CTR with a fresh key per call, which is what makes the fixed counter block safe. */
async function ctr(key: bigint, data: Uint8Array): Promise<Uint8Array> {
  if (key < 0n || key >> 128n !== 0n) throw new Error("bad key");
  const raw = new Uint8Array(16);
  for (let i = 0; i < 16; i++) raw[i] = Number((key >> BigInt(8 * (15 - i))) & 0xffn);
  const k = await crypto.subtle.importKey("raw", raw, "AES-CTR", false, ["encrypt"]);
  const out = await crypto.subtle.encrypt({ name: "AES-CTR", counter: new Uint8Array(16), length: 64 }, k, data.slice());
  return new Uint8Array(out);
}

export async function seal(bytes: Uint8Array): Promise<{ key: bigint; sealed: Uint8Array }> {
  if (bytes.length === 0 || bytes.length > MAX_SEALED) throw new Error("bad drawing size");
  const key = crypto.getRandomValues(new Uint8Array(16)).reduce((n, b) => (n << 8n) | BigInt(b), 0n);
  return { key, sealed: await ctr(key, bytes) };
}

export async function open(key: bigint, sealed: Uint8Array): Promise<Uint8Array> {
  if (sealed.length === 0 || sealed.length > MAX_SEALED) throw new Error("bad drawing size");
  return ctr(key, sealed);
}
