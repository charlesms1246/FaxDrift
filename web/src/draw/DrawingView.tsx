import { Button } from "../components/ui/button.tsx";
import { useEffect, useRef, useState } from "react";
import { CANVAS, type Stroke } from "../../../shared/src/strokes.ts";
import { drawStroke, paint } from "./render.ts";

/** Renders to canvas only; drawing data never touches the DOM as markup. */
export function DrawingView({ strokes, label, replayable = false, autoplay = false }: { strokes: Stroke[]; label: string; replayable?: boolean; autoplay?: boolean }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const [run, setRun] = useState(0);

  // Draws itself the first time it scrolls into view, so a printed roll unfolds as it is read.
  useEffect(() => {
    const canvas = ref.current;
    if (!autoplay || !canvas || typeof IntersectionObserver === "undefined" || matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const seen = new IntersectionObserver(([entry]) => {
      if (entry?.isIntersecting) { setRun((r) => r + 1); seen.disconnect(); }
    }, { threshold: 0.6 });
    seen.observe(canvas);
    return () => seen.disconnect();
  }, [autoplay]);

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
      {replayable && <Button variant="outline" size="sm" onClick={() => setRun((r) => r + 1)}>▶ Replay</Button>}
    </figure>
  );
}
