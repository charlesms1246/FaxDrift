import type { PrintedChain } from "./types.ts";

/** How many readings in a row, from the start of the chain, still hit a prompt word. */
export function hitStreak(chain: PrintedChain): number {
  let n = 0;
  for (const drawing of chain.drawings) {
    const reading = drawing.readings[0];
    if (!reading?.words.some((w) => chain.promptWords.includes(w) && drawing.card.includes(w))) break;
    n++;
  }
  return n;
}
