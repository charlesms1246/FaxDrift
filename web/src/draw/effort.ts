import { CANVAS, type Stroke } from "../../../shared/src/strokes.ts";

const CELL = 8;
const GRID = CANVAS / CELL;
export const MIN_CELLS = 30;

/** Rough count of inked cells left after erasing; refuses blank pages and single dots. */
export function inkedCells(strokes: Stroke[]): number {
  const grid = new Uint8Array(GRID * GRID);
  const stamp = (x: number, y: number, radius: number, value: number) => {
    for (let gy = Math.floor((y - radius) / CELL); gy <= Math.floor((y + radius) / CELL); gy++) {
      for (let gx = Math.floor((x - radius) / CELL); gx <= Math.floor((x + radius) / CELL); gx++) {
        if (gx >= 0 && gy >= 0 && gx < GRID && gy < GRID) grid[gy * GRID + gx] = value;
      }
    }
  };
  for (const s of strokes) {
    const radius = s.erase ? (s.size ? 22 : 9) : 0;
    s.points.forEach(([x, y], i) => {
      const [px, py] = s.points[i - 1] ?? [x, y];
      const steps = Math.max(1, Math.ceil(Math.hypot(x - px, y - py) / (CELL / 2)));
      for (let k = 0; k <= steps; k++) {
        stamp(px + ((x - px) * k) / steps, py + ((y - py) * k) / steps, radius, s.erase ? 0 : 1);
      }
    });
  }
  return grid.reduce((n, v) => n + v, 0);
}

export const isEnough = (strokes: Stroke[]) => inkedCells(strokes) >= MIN_CELLS;
