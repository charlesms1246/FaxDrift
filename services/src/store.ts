/** Sealed drawings cached by their keccak hash, and drawing reports. Plain files, no database. */
import { appendFile, mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { keccak256, type Hex } from "viem";

const HASH = /^0x[0-9a-f]{64}$/;

export class BlobStore {
  private dir: string;
  constructor(dir: string) {
    this.dir = dir;
  }

  async put(data: Hex): Promise<Hex> {
    const hash = keccak256(data);
    await mkdir(this.dir, { recursive: true });
    const tmp = join(this.dir, `${hash}.tmp`);
    await writeFile(tmp, data);
    await rename(tmp, join(this.dir, hash));
    return hash;
  }

  async get(hash: string): Promise<Hex | null> {
    if (!HASH.test(hash)) return null;
    try {
      return (await readFile(join(this.dir, hash), "utf8")) as Hex;
    } catch {
      return null;
    }
  }
}

/** A page is hidden once enough distinct sources report it. */
export class Reports {
  private seen = new Map<string, Set<string>>();
  private file: string;
  private threshold: number;

  constructor(file: string, threshold = 3) {
    this.file = file;
    this.threshold = threshold;
  }

  async load() {
    const text = await readFile(this.file, "utf8").catch(() => "");
    for (const line of text.split("\n")) {
      if (!line) continue;
      const { page, source } = JSON.parse(line) as { page: string; source: string };
      this.note(page, source);
    }
  }

  private note(page: string, source: string): boolean {
    let sources = this.seen.get(page);
    if (!sources && this.seen.size >= 5000) return false;
    if (!sources) this.seen.set(page, (sources = new Set()));
    if (sources.has(source) || sources.size >= this.threshold) return false;
    sources.add(source);
    return true;
  }

  async add(page: string, source: string, reason: string) {
    if (!this.note(page, source)) return;
    await appendFile(this.file, JSON.stringify({ page, source, reason, at: new Date().toISOString() }) + "\n");
  }

  hidden(): string[] {
    return [...this.seen].filter(([, s]) => s.size >= this.threshold).map(([page]) => page);
  }
}
