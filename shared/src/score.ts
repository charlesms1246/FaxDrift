export interface Reading { player: string; words: number[] }
export interface Drawing {
  drawer: string;
  card: number[];
  /** In submission order; the first one continued the chain. */
  readings: Reading[];
}
export interface ChainReveal {
  promptCard: number[];
  promptWords: number[];
  drawings: Drawing[];
}
export interface Points { relay: number; rarity: number }

/** Off-chain recomputation of the contract's scoring. */
export function scoreChain(chain: ChainReveal): Map<string, Points> {
  const points = new Map<string, Points>();
  const of = (player: string) => {
    let p = points.get(player);
    if (!p) points.set(player, (p = { relay: 0, rarity: 0 }));
    return p;
  };
  const onCard = (words: number[], card: number[]) => [...new Set(words)].filter((w) => card.includes(w));
  const prompt = onCard(chain.promptWords, chain.promptCard);
  for (const drawing of chain.drawings) {
    const picks = drawing.readings.map((r) => ({ player: r.player, words: onCard(r.words, drawing.card) }));
    for (const reading of picks) {
      for (const word of reading.words) {
        if (prompt.includes(word)) { of(reading.player).relay++; of(drawing.drawer).relay++; }
        if (picks.length >= 2) {
          of(reading.player).rarity += picks.length - picks.filter((p) => p.words.includes(word)).length;
        }
      }
    }
  }
  return points;
}
