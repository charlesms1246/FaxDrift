/** Community prompts: one vote per player per day, the winner seeded on-chain before that day starts. */
import { appendFile, readFile } from "node:fs/promises";
import { packWords } from "../../shared/src/codec.ts";

export interface PromptRow { words: number[]; votes: number }

export class PromptVotes {
  private days = new Map<number, Map<string, string>>();
  private file: string;
  private maxVoters: number;

  constructor(file: string, maxVoters = 2000) {
    this.file = file;
    this.maxVoters = maxVoters;
  }

  async load() {
    const text = await readFile(this.file, "utf8").catch(() => "");
    for (const line of text.split("\n")) {
      if (!line) continue;
      const { day, voter, words } = JSON.parse(line) as { day: number; voter: string; words: number[] };
      this.apply(day, voter, words);
    }
  }

  private apply(day: number, voter: string, words: number[]): boolean {
    let votes = this.days.get(day);
    if (!votes) {
      this.days.set(day, (votes = new Map()));
      for (const old of this.days.keys()) if (old < day - 1) this.days.delete(old);
    }
    const choice = words.join(",");
    if (votes.get(voter) === choice || (!votes.has(voter) && votes.size >= this.maxVoters)) return false;
    votes.set(voter, choice);
    return true;
  }

  async cast(day: number, voter: string, words: number[]) {
    if (this.apply(day, voter, words)) await appendFile(this.file, JSON.stringify({ day, voter, words }) + "\n");
  }

  /** Most voted first; ties go to the choice that was voted for earliest. */
  top(day: number, limit: number): PromptRow[] {
    const count = new Map<string, number>();
    for (const choice of this.days.get(day)?.values() ?? []) count.set(choice, (count.get(choice) ?? 0) + 1);
    return [...count].sort((a, b) => b[1] - a[1]).slice(0, limit).map(([choice, votes]) => ({ words: choice.split(",").map(Number), votes }));
  }
}

/** Seeds the winner in the last hour of the day, again only if the lead changes. */
export class PromptSeeder {
  private seeded = "";
  private votes: PromptVotes;
  private write: (day: bigint, words: bigint) => Promise<void>;

  constructor(votes: PromptVotes, write: (day: bigint, words: bigint) => Promise<void>) {
    this.votes = votes;
    this.write = write;
  }

  async tick(now = Math.floor(Date.now() / 1000)) {
    if (now % 86_400 < 82_800) return;
    const day = Math.floor(now / 86_400) + 1;
    const [best] = this.votes.top(day, 1);
    if (!best) return;
    const key = `${day}:${best.words.join(",")}`;
    if (key === this.seeded) return;
    await this.write(BigInt(day), packWords(best.words));
    this.seeded = key;
  }
}
