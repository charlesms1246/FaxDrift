import { keccak256, toBytes, type Hex } from "viem";
import { BLOCKS, PACKS, type Pack } from "./dictionary-words.ts";

export { PACKS, type Pack };

export const DICT_SIZE = 4096;
export const BLOCK_SIZE = 16;
export const MAX_WORD = 24;
export const MAX_CUSTOM = 512;
const MIN_BLOCKS = 4;

export interface DictionaryFilters {
  packs: Pack[];
  /** 1 keeps everyday words only; 2 adds the harder ones. */
  level: 1 | 2;
  custom: string[];
}

export const DEFAULT_FILTERS: DictionaryFilters = { packs: [...PACKS], level: 2, custom: [] };

export interface Dictionary { words: string[]; hash: Hex }

/** Lower-cased letters, spaces and hyphens only; returns "" for anything else. */
export function sanitizeWord(input: string): string {
  const word = input.normalize("NFKC").trim().toLowerCase().replace(/\s+/g, " ");
  return word.length <= MAX_WORD && /^\p{L}[\p{L} -]*$/u.test(word) ? word : "";
}

export function buildDictionary(filters: DictionaryFilters = DEFAULT_FILTERS): Dictionary {
  const custom = [...new Set(filters.custom.map(sanitizeWord).filter(Boolean))].slice(0, MAX_CUSTOM);
  const blocks: string[][] = [];
  // Custom words go first so that they are repeated at least as often as pack words.
  if (custom.length) {
    const size = Math.ceil(custom.length / BLOCK_SIZE) * BLOCK_SIZE;
    for (let i = 0; i < size; i += BLOCK_SIZE) {
      blocks.push(Array.from({ length: BLOCK_SIZE }, (_, j) => custom[(i + j) % custom.length]!));
    }
  }
  for (const [pack, level, list] of BLOCKS) {
    if (filters.packs.includes(pack) && level <= filters.level) {
      blocks.push(list.split(" ").map((w) => w.replaceAll("_", " ")));
    }
  }
  if (blocks.length < MIN_BLOCKS) throw new Error("choose more word packs");
  const base = blocks.flat();
  const words = Array.from({ length: DICT_SIZE }, (_, i) => base[i % base.length]!);
  return { words, hash: keccak256(toBytes(JSON.stringify(words))) };
}
