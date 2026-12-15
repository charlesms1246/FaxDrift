/**
 * Public decryptions, kept on disk. A printed roll never changes, and the keeper has already decrypted it
 * to finalize it, so readers need not wait on the FHE network again.
 */
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { keccak256, type Hex } from "viem";

export interface Reveal { cleartexts: Hex; proof: Hex }

export class Reveals {
  private dir: string;
  private decrypt: (handles: Hex[]) => Promise<Reveal>;
  private inFlight = new Map<Hex, Promise<Reveal>>();

  constructor(dir: string, decrypt: (handles: Hex[]) => Promise<Reveal>) {
    this.dir = dir;
    this.decrypt = decrypt;
  }

  /** The FHE network refuses handles that are not publicly decryptable, so asking here grants nothing. */
  get(handles: Hex[]): Promise<Reveal> {
    const key = keccak256(`0x${handles.map((h) => h.slice(2)).join("")}`);
    let work = this.inFlight.get(key);
    if (!work) {
      work = this.load(key, handles).finally(() => this.inFlight.delete(key));
      this.inFlight.set(key, work);
    }
    return work;
  }

  private async load(key: Hex, handles: Hex[]): Promise<Reveal> {
    const file = join(this.dir, key);
    const saved = await readFile(file, "utf8").catch(() => null);
    if (saved) return JSON.parse(saved) as Reveal;
    const { cleartexts, proof } = await this.decrypt(handles);
    await mkdir(this.dir, { recursive: true });
    await writeFile(`${file}.tmp`, JSON.stringify({ cleartexts, proof }));
    await rename(`${file}.tmp`, file);
    return { cleartexts, proof };
  }
}
