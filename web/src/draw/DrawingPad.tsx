import { Button } from "../components/ui/button.tsx";
import { useEffect, useRef, useState, type PointerEvent } from "react";
import { CANVAS, type Point, type Stroke } from "../../../shared/src/strokes.ts";
import { isEnough } from "./effort.ts";
import { LossyView } from "./LossyView.tsx";
import { drawStroke, INKS, paint } from "./render.ts";
import { lossyCodec } from "../game/lossy.ts";

const MAX_LIVE_STROKES = 255;

export function DrawingPad({ onSend, onChange, blurred = false }: { onSend: (strokes: Stroke[]) => void; onChange?: (strokes: Stroke[]) => void; blurred?: boolean }) {
  const [preview, setPreview] = useState<bigint[] | null>(null);
  const ref = useRef<HTMLCanvasElement>(null);
  const live = useRef<Stroke | null>(null);
  const [strokes, setStrokes] = useState<Stroke[]>([]);
  const [color, setColor] = useState(0);
  const [size, setSize] = useState<0 | 1>(0);
  const [erase, setErase] = useState(false);

  useEffect(() => {
    const ctx = ref.current?.getContext("2d");
    if (ctx) paint(ctx, strokes);
    onChange?.(strokes);
  }, [strokes]);

  useEffect(() => {
    if (!blurred || !strokes.length) { setPreview(null); return; }
    let current = true;
    void lossyCodec().then((codec) => { if (current) setPreview(codec.encodeDrawing(strokes)); }).catch(() => {});
    return () => { current = false; };
  }, [strokes, blurred]);

  const at = (e: PointerEvent): Point => {
    const box = ref.current!.getBoundingClientRect();
    const scale = (v: number, span: number) => Math.min(CANVAS - 1, Math.max(0, Math.round((v / span) * CANVAS)));
    return [scale(e.clientX - box.left, box.width), scale(e.clientY - box.top, box.height)];
  };

  const down = (e: PointerEvent<HTMLCanvasElement>) => {
    if (strokes.length >= MAX_LIVE_STROKES || live.current) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    live.current = { color, size, erase, points: [at(e)] };
    drawStroke(ref.current!.getContext("2d")!, live.current);
  };
  const move = (e: PointerEvent) => {
    const s = live.current;
    if (!s) return;
    const [x, y] = at(e);
    const [px, py] = s.points[s.points.length - 1]!;
    if (Math.hypot(x - px, y - py) < 2) return;
    s.points.push([x, y]);
    drawStroke(ref.current!.getContext("2d")!, { ...s, points: s.points.slice(-2) });
  };
  const up = () => {
    const s = live.current;
    live.current = null;
    if (s) setStrokes((all) => [...all, s]);
  };

  return (
    <div className="pad">
      <canvas
        ref={ref} width={CANVAS} height={CANVAS} aria-label="Drawing canvas"
        onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up}
      />
      <div className="tools" role="toolbar" aria-label="Drawing tools">
        {INKS.slice(0, 4).map((ink, i) => (
          <button key={ink} className={`ink ink${i}`} aria-label={`Ink ${i + 1}`} aria-pressed={!erase && color === i}
            onClick={() => { setColor(i); setErase(false); }} />
        ))}
        <Button variant="outline" aria-pressed={size === 0} onClick={() => setSize(0)}>Fine</Button>
        <Button variant="outline" aria-pressed={size === 1} onClick={() => setSize(1)}>Bold</Button>
        <Button variant="outline" aria-pressed={erase} onClick={() => setErase((v) => !v)}>Eraser</Button>
        <Button variant="outline" disabled={!strokes.length} onClick={() => setStrokes((all) => all.slice(0, -1))}>Undo</Button>
      </div>
      {blurred && (
        <div className="preview">
          <p>Lossy Fax: your drawing arrives blurred, without colour. Big simple shapes survive best.</p>
          {preview && <LossyView code={preview} label="Preview of what the reader will receive" />}
        </div>
      )}
      <Button disabled={!isEnough(strokes)} onClick={() => onSend(strokes)}>
        {isEnough(strokes) ? "Send fax" : "Draw a bit more"}
      </Button>
    </div>
  );
}
