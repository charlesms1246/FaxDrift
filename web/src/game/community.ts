import { keccak256, toBytes, type Hex } from "viem";

export const MIN_CODE = 6;
export const MAX_CODE = 32;

/** The canonical form of a community code, or null if it cannot be one. */
export function normalizeCode(raw: string): string | null {
  const code = raw.trim().toLowerCase().replace(/[\s_]+/g, "-");
  return new RegExp(`^[a-z0-9-]{${MIN_CODE},${MAX_CODE}}$`).test(code) ? code : null;
}

/**
 * Every room hosted under a code uses the same invite secret, so the chain itself keeps the history:
 * the rooms whose invite hash matches. No server holds the code.
 */
export const communitySecret = (code: string): Hex => keccak256(toBytes(`faxdrift:community:v1:${code}`));
