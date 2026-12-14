import type { Point, Stroke } from "../../../shared/src/strokes.ts";

/** Original procedural scribbles for the practice bots. */
export function doodle(seed: number): Stroke[] {
  let s = seed >>> 0 || 1;
  const rand = (lo: number, hi: number) => {
    s ^= s << 13; s ^= s >>> 17; s ^= s << 5; s >>>= 0;
    return lo + (s % (hi - lo + 1));
  };
  const loop = (cx: number, cy: number, rx: number, ry: number, color: number): Stroke => ({
    color, size: 0, erase: false,
    points: Array.from({ length: 25 }, (_, i): Point => {
      const a = (i / 24) * Math.PI * 2;
      return [Math.round(cx + Math.cos(a) * rx + rand(0, 8) - 4), Math.round(cy + Math.sin(a) * ry + rand(0, 8) - 4)];
    }),
  });
  const color = rand(0, 3);
  const body = loop(256, 280, rand(90, 160), rand(60, 130), color);
  const head = loop(rand(150, 360), rand(120, 180), rand(40, 80), rand(40, 80), color);
  const legs = Array.from({ length: rand(2, 4) }, (_, i): Stroke => {
    const x = 160 + i * 60;
    return { color, size: 0, erase: false, points: [[x, 370], [x + rand(0, 30) - 15, 450]] };
  });
  return [body, head, ...legs, loop(rand(200, 300), 150, 8, 8, 0)];
}
