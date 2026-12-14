import { buildDictionary, DEFAULT_FILTERS, MAX_CUSTOM, PACKS, sanitizeWord, type Dictionary, type DictionaryFilters } from "../../../shared/src/dictionary.ts";

const MAX_PARAM = 20_000;
const known = new Map<string, Dictionary>();

export function register(filters: DictionaryFilters): Dictionary {
  const dictionary = buildDictionary(filters);
  known.set(dictionary.hash, dictionary);
  return dictionary;
}
register(DEFAULT_FILTERS);

export function encodeFilters(filters: DictionaryFilters): string {
  return JSON.stringify({ p: filters.packs, l: filters.level, c: filters.custom });
}

/** Parses the attacker-controlled invite parameter; null for anything unexpected. */
export function decodeFilters(text: string): DictionaryFilters | null {
  if (text.length > MAX_PARAM) return null;
  try {
    const raw: unknown = JSON.parse(text);
    if (typeof raw !== "object" || raw === null) return null;
    const { p, l, c } = raw as Record<string, unknown>;
    if (!Array.isArray(p) || !Array.isArray(c) || (l !== 1 && l !== 2)) return null;
    return {
      packs: PACKS.filter((pack) => p.includes(pack)),
      level: l,
      custom: c.slice(0, MAX_CUSTOM).map((w) => (typeof w === "string" ? sanitizeWord(w) : "")).filter(Boolean),
    };
  } catch {
    return null;
  }
}

const key = (hash: string) => `faxdrift:dict:${hash}`;

/** Remembers a room's word list in this browser so reloads and the gallery can read it. */
export function remember(filters: DictionaryFilters): Dictionary {
  const dictionary = register(filters);
  try { localStorage.setItem(key(dictionary.hash), encodeFilters(filters)); } catch { /* private mode */ }
  return dictionary;
}

export function wordsFor(hash: string): string[] | null {
  const hit = known.get(hash);
  if (hit) return hit.words;
  let stored: string | null = null;
  try { stored = localStorage.getItem(key(hash)); } catch { return null; }
  const filters = stored ? decodeFilters(stored) : null;
  if (!filters) return null;
  try {
    const dictionary = register(filters);
    return dictionary.hash === hash ? dictionary.words : null;
  } catch {
    return null;
  }
}
