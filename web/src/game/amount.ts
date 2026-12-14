/** Parses a token amount with up to six decimals into units; null for anything else, including zero. */
export function parseAmount(text: string): bigint | null {
  const match = /^(\d{1,7})(?:\.(\d{1,6}))?$/.exec(text.trim());
  if (!match) return null;
  const units = BigInt(match[1]!) * 1_000_000n + BigInt((match[2] ?? "").padEnd(6, "0"));
  return units > 0n ? units : null;
}
