/**
 * Lossy Fax: a drawing squeezed to 1,024 bits by a small convolutional autoencoder. The bits travel as
 * four encrypted 256-bit words; whoever may read them rebuilds an approximation of the drawing.
 * The rasteriser must stay identical to the one the weights were trained with.
 */
import { HEADER, WEIGHTS } from "./lossy-weights.ts";
import { CANVAS, type Stroke } from "./strokes.ts";

export const LOSSY_SIZE = 64;
export const CODE_WORDS = 4;
const SCALE = LOSSY_SIZE / CANVAS;

interface Tensor { data: Float32Array; channels: number; size: number }
interface Layer { out: number; in: number; kernel: number; weights: Float32Array; bias: Float32Array }

/** Grey levels 0..255, ink high. A pixel's ink is how far inside the pen's radius its centre lies. */
export function rasterize(strokes: Stroke[]): Uint8Array {
  const ink = new Float32Array(LOSSY_SIZE * LOSSY_SIZE);
  for (const stroke of strokes) {
    const half = stroke.erase ? (stroke.size ? 3.5 : 2.2) : stroke.size ? 1.7 : 1.3;
    for (let i = 0; i < stroke.points.length; i++) {
      const [ax, ay] = stroke.points[Math.max(0, i - 1)]!.map((v) => v * SCALE) as [number, number];
      const [bx, by] = stroke.points[i]!.map((v) => v * SCALE) as [number, number];
      const vx = bx - ax, vy = by - ay, length = vx * vx + vy * vy;
      const x1 = Math.min(LOSSY_SIZE, Math.floor(Math.max(ax, bx) + 5)), y1 = Math.min(LOSSY_SIZE, Math.floor(Math.max(ay, by) + 5));
      for (let y = Math.max(0, Math.floor(Math.min(ay, by) - 4)); y < y1; y++) {
        for (let x = Math.max(0, Math.floor(Math.min(ax, bx) - 4)); x < x1; x++) {
          const px = x + 0.5, py = y + 0.5;
          const t = length ? Math.min(1, Math.max(0, ((px - ax) * vx + (py - ay) * vy) / length)) : 0;
          const value = Math.min(1, Math.max(0, half - Math.hypot(px - ax - t * vx, py - ay - t * vy)));
          const at = y * LOSSY_SIZE + x;
          ink[at] = stroke.erase ? Math.min(ink[at]!, 1 - value) : Math.max(ink[at]!, value);
        }
      }
    }
  }
  return Uint8Array.from(ink, (v) => Math.floor(v * 255));
}

let layers: { enc: Layer[]; dec: Layer[] } | undefined;
function load() {
  if (layers) return layers;
  const blob = Uint8Array.from(atob(WEIGHTS), (c) => c.charCodeAt(0));
  let at = 0;
  const out = { enc: [] as Layer[], dec: [] as Layer[] };
  for (const l of HEADER.layers) {
    const count = l.out * l.in * l.kernel * l.kernel;
    const weights = Float32Array.from(new Int8Array(blob.buffer, at, count), (v) => v * l.scale);
    at += count;
    const bias = new Float32Array(blob.slice(at, at + 4 * l.out).buffer);
    at += 4 * l.out;
    out[l.part as "enc" | "dec"].push({ out: l.out, in: l.in, kernel: l.kernel, weights, bias });
  }
  return (layers = out);
}

/** Convolution with a padding of one. */
function conv(input: Tensor, layer: Layer, stride: number): Tensor {
  const { kernel } = layer, n = input.size;
  const size = Math.floor((n + 2 - kernel) / stride) + 1;
  const data = new Float32Array(layer.out * size * size);
  for (let o = 0; o < layer.out; o++) {
    const base = o * size * size;
    data.fill(layer.bias[o]!, base, base + size * size);
    for (let i = 0; i < layer.in; i++) {
      const from = i * n * n;
      for (let ky = 0; ky < kernel; ky++) {
        for (let kx = 0; kx < kernel; kx++) {
          const w = layer.weights[((o * layer.in + i) * kernel + ky) * kernel + kx]!;
          if (w === 0) continue;
          // Output positions whose sample falls inside the input.
          const low = (k: number) => Math.max(0, Math.ceil((1 - k) / stride));
          const high = (k: number) => Math.min(size - 1, Math.floor((n - k) / stride));
          for (let y = low(ky); y <= high(ky); y++) {
            const row = from + (y * stride + ky - 1) * n + kx - 1;
            for (let x = low(kx); x <= high(kx); x++) data[base + y * size + x]! += w * input.data[row + x * stride]!;
          }
        }
      }
    }
  }
  return { data, channels: layer.out, size };
}

function relu(t: Tensor): Tensor {
  for (let i = 0; i < t.data.length; i++) if (t.data[i]! < 0) t.data[i] = 0;
  return t;
}

function upsample(t: Tensor): Tensor {
  const size = t.size * 2;
  const data = new Float32Array(t.channels * size * size);
  for (let c = 0; c < t.channels; c++) {
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) data[(c * size + y) * size + x] = t.data[(c * t.size + (y >> 1)) * t.size + (x >> 1)]!;
    }
  }
  return { data, channels: t.channels, size };
}

/** 1,024 bits as four words, lowest bit first. */
export function encodeImage(image: Uint8Array): bigint[] {
  if (image.length !== LOSSY_SIZE * LOSSY_SIZE) throw new Error("bad image size");
  let t: Tensor = { data: Float32Array.from(image, (v) => v / 255), channels: 1, size: LOSSY_SIZE };
  const { enc } = load();
  for (let i = 0; i < enc.length; i++) {
    t = conv(t, enc[i]!, i < 3 ? 2 : 1);
    if (i < enc.length - 1) t = relu(t);
  }
  const words = [0n, 0n, 0n, 0n];
  const cells = t.size * t.size;
  for (let i = 0; i < t.data.length; i++) {
    if (t.data[i]! > HEADER.threshold[Math.floor(i / cells)]!) words[i >> 8]! |= 1n << BigInt(i & 255);
  }
  return words;
}

export const encodeDrawing = (strokes: Stroke[]) => encodeImage(rasterize(strokes));

/** The rebuilt picture: LOSSY_SIZE squared values from 0 (paper) to 1 (ink). */
export function decodeCode(words: bigint[]): Float32Array {
  if (words.length !== CODE_WORDS) throw new Error("bad code");
  const { dec } = load();
  const side = 8, channels = dec[0]!.in;
  const data = Float32Array.from({ length: channels * side * side }, (_, i) => ((words[i >> 8]! >> BigInt(i & 255)) & 1n ? 1 : -1));
  let t: Tensor = { data, channels, size: side };
  for (let i = 0; i < dec.length; i++) {
    if (i >= 2 && i < 5) t = upsample(t);
    t = conv(t, dec[i]!, 1);
    if (i < dec.length - 1) t = relu(t);
  }
  return t.data.map((v) => 1 / (1 + Math.exp(-v)));
}
