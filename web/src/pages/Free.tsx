import { useEffect, useRef, useState, type PointerEvent } from "react";
import type { Turn } from "../game/types.ts";
import { TurnView } from "../ui/TurnView.tsx";
import { Connect, Oops, useAction, useGame, Wait } from "../ui/shared.tsx";

const SWIPE = 80;

function Stack({ pool }: { pool: string }) {
  const game = useGame();
  const { stage, error, run } = useAction();
  const [turn, setTurn] = useState<Turn | null>(null);
  const start = useRef<number | null>(null);
  const [drag, setDrag] = useState(0);

  const next = () => run(async (p) => { setTurn(null); setTurn(await game.takeTurn(pool, p)); });
  const skip = () => turn && run(async (p) => {
    await game.skipTurn(turn, p);
    setTurn(null);
    setTurn(await game.takeTurn(pool, p));
  });
  useEffect(() => { void next(); }, []);

  // Swiping works on the tab above the page only, so drawing strokes never skip a card.
  const release = (e: PointerEvent) => {
    if (start.current !== null && Math.abs(e.clientX - start.current) > SWIPE) void skip();
    start.current = null;
    setDrag(0);
  };

  if (stage) return <Wait stage={stage} />;
  if (!turn) return <div className="center"><Oops error={error} /><button className="primary" onClick={next}>Try the line again</button></div>;
  return (
    <div className="stack" style={{ transform: `translateX(${drag}px) rotate(${drag / 40}deg)` }}>
      <div className="grip"
        onPointerDown={(e) => { if ((e.target as HTMLElement).closest("button")) return; start.current = e.clientX; e.currentTarget.setPointerCapture(e.pointerId); }}
        onPointerMove={(e) => { if (start.current !== null) setDrag(e.clientX - start.current); }}
        onPointerUp={release} onPointerCancel={release}>
        <span>⇆ swipe this tab to skip</span>
        <button className="ghost" onClick={skip}>Skip</button>
      </div>
      <TurnView key={`${turn.chainId}:${turn.step}`} turn={turn} onDone={() => setTimeout(next, 0)} />
      <Oops error={error} />
    </div>
  );
}

export const Free = () => <Connect><Stack key="0" pool="0" /></Connect>;

export const Daily = () => (
  <>
    <h2>Daily Roll</h2>
    <p>Three turns per UTC day on shared chains that print after midnight UTC. A page you have not sent by then is lost. If you still hold a Free join page, it comes up first.</p>
    <Connect><Stack key="1" pool="1" /></Connect>
  </>
);

export const OddOneOut = () => (
  <>
    <h2>Odd One Out</h2>
    <p>One drawing, up to 24 readers. The rarer your picks, the more they score. Three turns per UTC day; the rolls print after midnight UTC.</p>
    <Connect><Stack key="2" pool="2" /></Connect>
  </>
);
