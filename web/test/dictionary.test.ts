import { describe, expect, it } from "vitest";
import { BLOCKS } from "../../shared/src/dictionary-words.ts";
import { buildDictionary, DEFAULT_FILTERS, sanitizeWord } from "../../shared/src/dictionary.ts";

describe("dictionary", () => {
  it("has 64 blocks of 16 unique drawable words", () => {
    const all = BLOCKS.flatMap(([, , list]) => {
      const words = list.split(" ");
      expect(words).toHaveLength(16);
      return words;
    });
    expect(BLOCKS).toHaveLength(64);
    const seen = new Set<string>();
    expect(all.filter((w) => seen.size === seen.add(w).size)).toEqual([]);
    for (const w of all) expect(sanitizeWord(w.replaceAll("_", " "))).not.toBe("");
  });

  it("fills 4096 ids deterministically", () => {
    const a = buildDictionary();
    expect(a.words).toHaveLength(4096);
    expect(a.words[1024]).toBe(a.words[0]);
    expect(buildDictionary(DEFAULT_FILTERS).hash).toBe(a.hash);
    expect(buildDictionary({ ...DEFAULT_FILTERS, level: 1 }).hash).not.toBe(a.hash);
  });

  it("sanitises custom words", () => {
    expect(sanitizeWord("  Space   Cat ")).toBe("space cat");
    for (const bad of ["<img src=x>", "a".repeat(25), "r2d2", "", "-x"]) expect(sanitizeWord(bad)).toBe("");
    const d = buildDictionary({ packs: ["animals"], level: 1, custom: ["zorp", "<b>"] });
    expect(d.words.slice(0, 16)).toEqual(Array(16).fill("zorp"));
    expect(d.words).not.toContain("<b>");
  });

  it("refuses a tiny selection", () => {
    expect(() => buildDictionary({ packs: [], level: 2, custom: [] })).toThrow();
  });
});
