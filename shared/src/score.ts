export interface Reading { player: string; words: number[] }
export interface Drawing {
  drawer: string;
  card: number[];
  /** Slot mask the drawer had to place the received words in; absent if none was dealt. */
  mask?: number;
  /** In submission order; the first one continued the chain. */
  readings: Reading[];
}
export interface ChainReveal {
  /** True when the contract wrote the prompt of a pool chain; its words were public, so relay never scores. */
  house?: boolean;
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
  const prompt = chain.house ? [] : onCard(chain.promptWords, chain.promptCard);
  let received = chain.promptWords;
  for (const drawing of chain.drawings) {
    // The received words had to sit, in order, in the mask's slots from the lowest up.
    const slots = drawing.mask ? [0, 1, 2, 3, 4, 5, 6, 7].filter((i) => (drawing.mask! >> i) & 1) : [];
    const honest = !slots.length || received.every((w, i) => drawing.card[slots[i]!] === w);
    // Mask slots left over were the drawer's to fill, so they never count.
    const counted = drawing.card.filter((_, i) => !slots.slice(received.length).includes(i));
    received = drawing.readings[0]?.words ?? [];
    if (!honest) continue;
    const picks = drawing.readings.map((r) => ({ player: r.player, words: onCard(r.words, counted) }));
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
