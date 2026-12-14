/**
 * Lets a bot read a drawing with a hosted vision model. The drawing and the eight card words leave our
 * server for this; nothing about the player or the room is sent, and the answer can only ever select
 * words that are already on the card.
 */
import { crc32, deflateSync } from "node:zlib";
import { CANVAS, type Stroke } from "../../shared/src/strokes.ts";

const PNG_SIZE = CANVAS / 2;

/** Grey-scale render; the colour of a line carries no meaning the model needs. */
export function renderPng(strokes: Stroke[]): Uint8Array {
  const pixels = new Uint8Array(PNG_SIZE * PNG_SIZE).fill(255);
  const dot = (x: number, y: number, r: number, value: number) => {
    for (let dy = -r; dy <= r; dy++) {
      for (let dx = -r; dx <= r; dx++) {
        const px = x + dx, py = y + dy;
        if (dx * dx + dy * dy <= r * r && px >= 0 && py >= 0 && px < PNG_SIZE && py < PNG_SIZE) pixels[py * PNG_SIZE + px] = value;
      }
    }
  };
  for (const s of strokes) {
    const radius = s.erase ? (s.size ? 8 : 4) : s.size ? 3 : 1;
    const value = s.erase ? 255 : 0;
    s.points.forEach(([x1, y1], i) => {
      const [x0, y0] = s.points[Math.max(0, i - 1)]!;
      const steps = Math.max(1, Math.ceil(Math.hypot(x1 - x0, y1 - y0) / 2));
      for (let t = 0; t <= steps; t++) {
        dot(Math.round((x0 + ((x1 - x0) * t) / steps) / 2), Math.round((y0 + ((y1 - y0) * t) / steps) / 2), radius, value);
      }
    });
  }
  return png(pixels, PNG_SIZE);
}

/** A grey picture (0 is black) as a PNG file. */
export function png(pixels: Uint8Array, side: number): Uint8Array {
  const rows = new Uint8Array(side * (side + 1)); // each row starts with filter byte 0
  for (let y = 0; y < side; y++) rows.set(pixels.subarray(y * side, (y + 1) * side), y * (side + 1) + 1);
  const chunk = (type: string, data: Uint8Array) => {
    const out = Buffer.alloc(data.length + 12);
    out.writeUInt32BE(data.length, 0);
    out.write(type, 4, "ascii");
    out.set(data, 8);
    out.writeUInt32BE(crc32(out.subarray(4, 8 + data.length)), 8 + data.length);
    return out;
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(side, 0);
  header.writeUInt32BE(side, 4);
  header[8] = 8; // bit depth; colour type 0 (grey) and the rest stay zero
  return Buffer.concat([Buffer.from("89504e470d0a1a0a", "hex"), chunk("IHDR", header), chunk("IDAT", deflateSync(rows)), chunk("IEND", new Uint8Array())]);
}

/** Card positions named in the reply, in the order named. A reply naming more than three is no answer. */
export function parseGuess(reply: string, card: string[]): number[] {
  const text = reply.toLowerCase();
  const found: { at: number; end: number; index: number }[] = [];
  // Longest first, so "dog" is not also found inside "hot dog".
  for (const [index, word] of [...card.entries()].sort((a, b) => b[1].length - a[1].length)) {
    const escaped = word.toLowerCase().replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    for (const m of text.matchAll(new RegExp(`(?<![a-z0-9])${escaped}(?![a-z0-9])`, "g"))) {
      if (found.some((f) => m.index < f.end && m.index + m[0].length > f.at)) continue;
      found.push({ at: m.index, end: m.index + m[0].length, index });
    }
  }
  const picks = [...new Set(found.sort((a, b) => a.at - b.at).map((f) => f.index))];
  return picks.length <= 3 ? picks : [];
}

export type Guesser = (picture: Uint8Array, card: string[]) => Promise<number[]>;

export function openRouterGuesser(apiKey: string, model: string, fetcher: typeof fetch = fetch): Guesser {
  return async (picture, card) => {
    const res = await fetcher("https://openrouter.ai/api/v1/chat/completions", {
      method: "POST",
      headers: { authorization: `Bearer ${apiKey}`, "content-type": "application/json" },
      signal: AbortSignal.timeout(30_000),
      body: JSON.stringify({
        model,
        max_tokens: 200,
        reasoning: { enabled: false },
        messages: [{
          role: "user",
          content: [
            { type: "text", text: `This is a quick line drawing from a guessing game. Which of these words does it show? ${card.join(", ")}. Reply with one to three of these words only, comma separated.` },
            { type: "image_url", image_url: { url: `data:image/png;base64,${Buffer.from(picture).toString("base64")}` } },
          ],
        }],
      }),
    });
    if (!res.ok) throw new Error(`model request failed with status ${res.status}`);
    const body = (await res.json()) as { choices?: { message?: { content?: unknown } }[] };
    const content = body.choices?.[0]?.message?.content;
    return typeof content === "string" ? parseGuess(content, card) : [];
  };
}
