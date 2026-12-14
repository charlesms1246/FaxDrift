/** Award votes on printed chains: off-chain, one per voter per award, last one wins. */
import { appendFile, readFile } from "node:fs/promises";

export interface Vote { chainId: string; award: number; step: number; voter: string }

export class Votes {
  private votes = new Map<string, Map<string, number>>();
  private file: string;
  constructor(file: string) {
    this.file = file;
  }

  async load() {
    const text = await readFile(this.file, "utf8").catch(() => "");
    for (const line of text.split("\n")) if (line) this.apply(JSON.parse(line) as Vote);
  }

  private apply(v: Vote): boolean {
    const key = `${v.chainId}:${v.award}`;
    let byVoter = this.votes.get(key);
    if (!byVoter) this.votes.set(key, (byVoter = new Map()));
    if (byVoter.get(v.voter) === v.step) return false;
    byVoter.set(v.voter, v.step);
    return true;
  }

  async cast(v: Vote) {
    if (this.apply(v)) await appendFile(this.file, JSON.stringify(v) + "\n");
  }

  tally(chainId: string) {
    const count = (award: number) => {
      const out: Record<string, number> = {};
      for (const step of this.votes.get(`${chainId}:${award}`)?.values() ?? []) out[step] = (out[step] ?? 0) + 1;
      return out;
    };
    return { drift: count(0), save: count(1), prompt: count(2) };
  }
}
