/** Ids of up to twelve distinct words starting with the query, skipping words already picked. */
export function matchWords(words: string[], query: string, picked: number[]): number[] {
  const wanted = query.trim().toLowerCase();
  if (!wanted) return [];
  const seen = new Set(picked.map((id) => words[id]));
  const found: number[] = [];
  for (let id = 0; id < words.length && found.length < 12; id++) {
    const word = words[id]!;
    if (word.startsWith(wanted) && !seen.has(word)) {
      seen.add(word);
      found.push(id);
    }
  }
  return found;
}
