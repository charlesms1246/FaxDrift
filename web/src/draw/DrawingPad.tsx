import { Eraser, Highlighter, Pencil, Undo2 } from "lucide-react";
import { Btn, FaxFrame, Panel, Plate } from "../ui/kit.tsx";
import { useEffect, useRef, useState, type PointerEvent, type ReactNode } from "react";
import { CANVAS, type Point, type Stroke } from "../../../shared/src/strokes.ts";
import { isEnough } from "./effort.ts";
import { LossyView } from "./LossyView.tsx";
import { drawStroke, INKS, paint } from "./render.ts";
import { lossyCodec } from "../game/lossy.ts";

const MAX_LIVE_STROKES = 255;

/** Two pieces for the turn grid: the paper to draw on, and the tools beside it. */
export function DrawingPad({ onSend, onChange, blurred = false, page, skip }: { onSend: (strokes: Stroke[]) => void; onChange?: (strokes: Stroke[]) => void; blurred?: boolean; page: string; skip?: ReactNode }) {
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
    <>
      <FaxFrame title="Fax feed" page={`Page ${page}`} className="pad">
        <canvas
          ref={ref} width={CANVAS} height={CANVAS} aria-label="Drawing canvas"
          onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up}
        />
      </FaxFrame>
      <Panel className="tight tools-panel">
        <Plate as="h3" className="tab-plate">Tools</Plate>
        <div className="tool-grid" role="toolbar" aria-label="Drawing tools">
          {INKS.slice(0, 4).map((ink, i) => (
            <button key={ink} className={`ink ink${i}`} aria-label={`Ink ${i + 1}`} aria-pressed={!erase && color === i}
              onClick={() => { setColor(i); setErase(false); }} />
          ))}
          <Btn tone="steel" className="t-fine" aria-pressed={size === 0} onClick={() => setSize(0)}><Pencil aria-hidden="true" />Fine</Btn>
          <Btn tone="steel" className="t-bold" aria-pressed={size === 1} onClick={() => setSize(1)}><Highlighter aria-hidden="true" />Bold</Btn>
          <Btn tone="steel" className="t-erase" aria-pressed={erase} onClick={() => setErase((v) => !v)}><Eraser aria-hidden="true" />Eraser</Btn>
          <Btn tone="steel" className="t-undo" disabled={!strokes.length} onClick={() => setStrokes((all) => all.slice(0, -1))}><Undo2 aria-hidden="true" />Undo</Btn>
          {skip}
        </div>
        {blurred && (
          <div className="preview">
            <p>Lossy Fax: your drawing arrives blurred, without colour. Big simple shapes survive best.</p>
            {preview && <LossyView code={preview} label="Preview of what the reader will receive" />}
          </div>
        )}
        <Btn disabled={!isEnough(strokes)} onClick={() => onSend(strokes)}>
          {isEnough(strokes) ? "Send fax" : "Draw a bit more"}
        </Btn>
      </Panel>
    </>
  );
}
