import { deflateSync, inflateSync } from "fflate";

export type Point = [number, number];
export interface Stroke { color: number; size: 0 | 1; erase: boolean; points: Point[] }

export const CANVAS = 512;
export const MAX_ENCODED = 1024;
export const MAX_SEALED = 1088;
const VERSION = 1;
const MAX_STROKES = 255;
const MAX_POINTS = 4000;
const MAX_RAW = 16 * 1024;

const clamp = (v: number) => Math.min(CANVAS - 1, Math.max(0, Math.round(v)));

/** Ramer-Douglas-Peucker, iterative so long strokes cannot overflow the stack. */
function simplify(points: Point[], tolerance: number): Point[] {
  if (points.length < 3) return points;
  const keep = new Uint8Array(points.length);
  keep[0] = keep[points.length - 1] = 1;
  const stack: [number, number][] = [[0, points.length - 1]];
  while (stack.length) {
    const [a, b] = stack.pop()!;
    const [ax, ay] = points[a]!;
    const [bx, by] = points[b]!;
    const dx = bx - ax, dy = by - ay;
    const len2 = dx * dx + dy * dy;
    let worst = 0, index = -1;
    for (let i = a + 1; i < b; i++) {
      const [px, py] = points[i]!;
      const t = len2 === 0 ? 0 : Math.min(1, Math.max(0, ((px - ax) * dx + (py - ay) * dy) / len2));
      const d = Math.hypot(px - ax - t * dx, py - ay - t * dy);
      if (d > worst) { worst = d; index = i; }
    }
    if (worst > tolerance) { keep[index] = 1; stack.push([a, index], [index, b]); }
  }
  return points.filter((_, i) => keep[i]);
}

function writeVarint(out: number[], v: number) {
  while (v >= 0x80) { out.push((v & 0x7f) | 0x80); v >>>= 7; }
  out.push(v);
}
const zigzag = (v: number) => (v << 1) ^ (v >> 31);
const unzigzag = (v: number) => (v >>> 1) ^ -(v & 1);

function serialize(strokes: Stroke[]): Uint8Array {
  const body: number[] = [];
  writeVarint(body, strokes.length);
  for (const s of strokes) {
    body.push((s.color & 7) | ((s.size & 1) << 3) | ((s.erase ? 1 : 0) << 4));
    writeVarint(body, s.points.length);
    let x = 0, y = 0;
    s.points.forEach(([px, py], i) => {
      if (i === 0) { writeVarint(body, px); writeVarint(body, py); }
      else { writeVarint(body, zigzag(px - x)); writeVarint(body, zigzag(py - y)); }
      x = px; y = py;
    });
  }
  const packed = deflateSync(Uint8Array.from(body), { level: 9 });
  const out = new Uint8Array(packed.length + 1);
  out[0] = VERSION;
  out.set(packed, 1);
  return out;
}

/** Quantise, simplify and encode. Coarsens the lines until the result fits in MAX_ENCODED. */
export function encodeStrokes(strokes: Stroke[]): Uint8Array {
  const clean = strokes
    .filter((s) => s.points.length > 0)
    .slice(0, MAX_STROKES)
    .map((s) => {
      const points: Point[] = [];
      for (const [x, y] of s.points) {
        const p: Point = [clamp(x), clamp(y)];
        const last = points[points.length - 1];
        if (!last || last[0] !== p[0] || last[1] !== p[1]) points.push(p);
      }
      return { ...s, points };
    });
  for (let tolerance = 2; tolerance <= 64; tolerance *= 1.5) {
    const simplified = clean.map((s) => ({ ...s, points: simplify(s.points, tolerance) }));
    if (simplified.reduce((n, s) => n + s.points.length, 0) > MAX_POINTS) continue;
    const bytes = serialize(simplified);
    if (bytes.length <= MAX_ENCODED) return bytes;
  }
  throw new Error("drawing is too detailed to fax");
}

/** Decode untrusted bytes. Throws on anything malformed or oversized. */
export function decodeStrokes(bytes: Uint8Array): Stroke[] {
  if (bytes.length < 2 || bytes.length > MAX_SEALED || bytes[0] !== VERSION) throw new Error("bad drawing");
  const body = inflateSync(bytes.subarray(1));
  if (body.length > MAX_RAW) throw new Error("bad drawing");
  let at = 0;
  const byte = () => {
    const b = body[at++];
    if (b === undefined) throw new Error("bad drawing");
    return b;
  };
  const varint = () => {
    const a = byte();
    if (a < 0x80) return a;
    const b = byte();
    if (b >= 0x80) throw new Error("bad drawing");
    return (a & 0x7f) | (b << 7);
  };
  const count = varint();
  if (count > MAX_STROKES) throw new Error("bad drawing");
  const strokes: Stroke[] = [];
  let total = 0;
  for (let i = 0; i < count; i++) {
    const head = byte();
    const n = varint();
    total += n;
    if (head > 0x1f || n === 0 || total > MAX_POINTS) throw new Error("bad drawing");
    const points: Point[] = [];
    let x = 0, y = 0;
    for (let j = 0; j < n; j++) {
      if (j === 0) { x = varint(); y = varint(); }
      else { x += unzigzag(varint()); y += unzigzag(varint()); }
      if (x < 0 || y < 0 || x >= CANVAS || y >= CANVAS) throw new Error("bad drawing");
      points.push([x, y]);
    }
    strokes.push({ color: head & 7, size: ((head >> 3) & 1) as 0 | 1, erase: (head & 16) !== 0, points });
  }
  if (at !== body.length) throw new Error("bad drawing");
  return strokes;
}
