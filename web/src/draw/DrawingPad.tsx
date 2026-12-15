import { Eraser, Highlighter, Pencil, Undo2 } from "lucide-react";
import { Card } from "../ui/kit.tsx";
import { Actions } from "../ui/parts.tsx";
import { useKeys } from "../ui/keys.ts";
import { useEffect, useRef, useState, type CSSProperties, type PointerEvent, type ReactNode } from "react";
import { CANVAS, type Point, type Stroke } from "../../../shared/src/strokes.ts";
import { isEnough } from "./effort.ts";
import { LossyView } from "./LossyView.tsx";
import { drawStroke, INKS, paint } from "./render.ts";
import { lossyCodec } from "../game/lossy.ts";

const MAX_LIVE_STROKES = 255;

/** Three rows for the play screen: the paper to draw on, a pill of tools, and the skip and send buttons. */
export function DrawingPad({ onSend, onChange, blurred = false, top, overlay, disabled = false, onSkip }: { onSend: (strokes: Stroke[]) => void; onChange?: (strokes: Stroke[]) => void; blurred?: boolean; top?: ReactNode; overlay?: ReactNode; disabled?: boolean; onSkip?: () => void }) {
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

  const ready = isEnough(strokes) && !disabled;
  const undo = () => setStrokes((all) => all.slice(0, -1));
  useKeys("draw", (a) => {
    if (a.type === "undo") { undo(); return true; }
    if (a.type === "eraser") { setErase((v) => !v); return true; }
    if (a.type === "bold") { setSize((v) => (v ? 0 : 1)); return true; }
    if (a.type === "colour") { setColor((c) => (c + a.dir + 4) % 4); setErase(false); return true; }
    if (a.type === "send" || a.type === "play") { if (ready) onSend(strokes); return true; }
    return false;
  });

  return (
    <>
      <Card className="pad" top={top} overlay={overlay}>
        <canvas
          ref={ref} width={CANVAS} height={CANVAS} aria-label="Drawing canvas"
          onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up}
        />
        {blurred && preview && <div className="blur-preview"><LossyView code={preview} label="Preview of what the reader will receive" /></div>}
      </Card>
      <div className="tools" role="toolbar" aria-label="Drawing tools">
        {INKS.slice(0, 4).map((ink, i) => (
          <button key={ink} type="button" className="ink" style={{ "--ink": ink } as CSSProperties} aria-label={`Colour ${i + 1}`} aria-pressed={!erase && color === i}
            onClick={() => { setColor(i); setErase(false); }} />
        ))}
        <span className="sep" aria-hidden="true" />
        <button type="button" className="tool" aria-label="Fine pen" title="Fine pen" aria-pressed={size === 0} onClick={() => setSize(0)}><Pencil aria-hidden="true" /></button>
        <button type="button" className="tool" aria-label="Bold pen" title="Bold pen" aria-pressed={size === 1} onClick={() => setSize(1)}><Highlighter aria-hidden="true" /></button>
        <button type="button" className="tool" aria-label="Eraser" title="Eraser" aria-pressed={erase} onClick={() => setErase((v) => !v)}><Eraser aria-hidden="true" /></button>
        <button type="button" className="tool" aria-label="Undo" title="Undo" disabled={!strokes.length} onClick={undo}><Undo2 aria-hidden="true" /></button>
      </div>
      <Actions onSkip={onSkip} canSend={ready} onSend={() => onSend(strokes)} label={isEnough(strokes) ? "Send drawing" : "Draw a bit more first"} />
    </>
  );
}
