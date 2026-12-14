import { isAddress, type Hex } from "viem";

export function env(name: string, fallback?: string): string {
  const v = process.env[name] ?? fallback;
  if (v === undefined || v === "") throw new Error(`missing environment variable ${name}`);
  return v;
}

export function envAddress(name: string): Hex {
  const v = env(name);
  if (!isAddress(v)) throw new Error(`${name} is not an address`);
  return v;
}

export function envKey(name: string): Hex {
  const v = env(name);
  if (!/^0x[0-9a-fA-F]{64}$/.test(v)) throw new Error(`${name} is not a private key`);
  return v as Hex;
}
