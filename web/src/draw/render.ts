import { CANVAS, type Stroke } from "../../../shared/src/strokes.ts";

export const PAPER = "#f7f9f8";
export const INKS = ["#1d1b18", "#c8362b", "#1f5fbf", "#2c8a4b", "#e08a12", "#7b4bb3", "#8a5a33", "#e3609b"];
export const PEN_WIDTHS = [4, 12] as const;
export const ERASER_WIDTHS = [18, 44] as const;

export function drawStroke(ctx: CanvasRenderingContext2D, stroke: Stroke, upTo = stroke.points.length) {
  const points = stroke.points.slice(0, upTo);
  const first = points[0];
  if (!first) return;
  ctx.strokeStyle = stroke.erase ? PAPER : INKS[stroke.color & 7]!;
  ctx.lineWidth = (stroke.erase ? ERASER_WIDTHS : PEN_WIDTHS)[stroke.size];
  ctx.lineCap = ctx.lineJoin = "round";
  ctx.beginPath();
  ctx.moveTo(first[0], first[1]);
  if (points.length === 1) ctx.lineTo(first[0] + 0.01, first[1]);
  for (const [x, y] of points.slice(1)) ctx.lineTo(x, y);
  ctx.stroke();
}

export function paint(ctx: CanvasRenderingContext2D, strokes: Stroke[]) {
  ctx.fillStyle = PAPER;
  ctx.fillRect(0, 0, CANVAS, CANVAS);
  for (const s of strokes) drawStroke(ctx, s);
}
