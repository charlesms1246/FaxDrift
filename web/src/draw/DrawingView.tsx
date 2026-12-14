import { useEffect, useRef, useState } from "react";
import { CANVAS, type Stroke } from "../../../shared/src/strokes.ts";
import { drawStroke, paint } from "./render.ts";

/** Renders to canvas only; drawing data never touches the DOM as markup. */
export function DrawingView({ strokes, label, replayable = false }: { strokes: Stroke[]; label: string; replayable?: boolean }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const [run, setRun] = useState(0);

  useEffect(() => {
    const ctx = ref.current?.getContext("2d");
    if (!ctx) return;
    if (run === 0) { paint(ctx, strokes); return; }
    paint(ctx, []);
    const total = strokes.reduce((n, s) => n + s.points.length, 0);
    const perFrame = Math.max(1, Math.ceil(total / 150));
    let stroke = 0, point = 1, frame = 0;
    const tick = () => {
      for (let budget = perFrame; budget > 0 && stroke < strokes.length; budget--) {
        const s = strokes[stroke]!;
        drawStroke(ctx, s, point);
        if (++point > s.points.length) { stroke++; point = 1; }
      }
      if (stroke < strokes.length) frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [strokes, run]);

  return (
    <figure className="drawing">
      <canvas ref={ref} width={CANVAS} height={CANVAS} role="img" aria-label={label} />
      {replayable && <button className="ghost" onClick={() => setRun((r) => r + 1)}>▶ Replay</button>}
    </figure>
  );
}
