/** Rooms whose host agreed that bots may show their drawings to a hosted model. Off unless listed. */
import { appendFile, readFile } from "node:fs/promises";

export class ModelRooms {
  private rooms = new Set<string>();
  private file: string;
  private max: number;

  constructor(file: string, max = 5000) {
    this.file = file;
    this.max = max;
  }

  async load() {
    const text = await readFile(this.file, "utf8").catch(() => "");
    for (const line of text.split("\n")) if (line) this.rooms.add(line);
  }

  has(roomId: bigint): boolean {
    return this.rooms.has(roomId.toString());
  }

  /** False when the list is full, so it cannot grow without bound. */
  async allow(roomId: bigint): Promise<boolean> {
    const id = roomId.toString();
    if (this.rooms.has(id)) return true;
    if (this.rooms.size >= this.max) return false;
    this.rooms.add(id);
    await appendFile(this.file, id + "\n");
    return true;
  }
}
