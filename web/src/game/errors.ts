/** What a player may read about a failure. The raw error goes to the console, never to the screen. */
const TECHNICAL = /0x[0-9a-f]{6,}|revert|contract|handle|selector|ciphertext|decrypt|encrypt|signature|nonce|viem|abi\b|typeerror|undefined|rpc|relayer|on-chain|calldata|\bgas\b|session key|userdecrypt/i;

export const isEntitlement = (e: unknown) => /entitle|not authori[sz]ed|not allowed to decrypt|acl/i.test(e instanceof Error ? e.message : String(e ?? ""));

export function friendly(e: unknown): string {
  console.error("[fax drift]", e);
  const raw = e instanceof Error ? e.message : String(e ?? "");
  if (isEntitlement(e)) return "This card is taking a while. Try again.";
  if (/reject|denied|declin|cancel/i.test(raw)) return "You cancelled that. Try again when you are ready.";
  if (/timed out|timeout/i.test(raw)) return "That took too long. Try again.";
  if (/network|failed to fetch|load failed|offline/i.test(raw)) return "No connection. Check your network and try again.";
  const first = raw.split("\n")[0]!.trim();
  if (!first || first.length > 90 || TECHNICAL.test(first)) return "Something went wrong. Try again.";
  return first;
}
