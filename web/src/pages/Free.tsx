import { useEffect, useMemo, useRef, useState, type PointerEvent, type ReactNode } from "react";
import { X } from "lucide-react";
import { Badge } from "../components/ui/badge.tsx";
import { Button } from "../components/ui/button.tsx";
import { practiceTurn } from "../game/practice-sets.ts";
import type { Turn } from "../game/types.ts";
import { TurnView } from "../ui/TurnView.tsx";
import { Connect, Oops, useAction, useGame, Wait } from "../ui/shared.tsx";

const SWIPE = 110;
/** A drag that starts on one of these is drawing or tapping, never a swipe. */
const NO_SWIPE = ".pad canvas,button,input,textarea,a,label";

/** The top card: swipe it away or press Skip. */
function Swipe({ turnKey, gone, onSkip, children }: { turnKey: string; gone: number; onSkip: (side: number) => void; children: ReactNode }) {
  const start = useRef<number | null>(null);
  const [drag, setDrag] = useState(0);
  const down = (e: PointerEvent<HTMLDivElement>) => {
    if ((e.target as HTMLElement).closest(NO_SWIPE)) return;
    start.current = e.clientX;
    e.currentTarget.setPointerCapture(e.pointerId);
  };
  const release = (e: PointerEvent) => {
    const moved = start.current === null ? 0 : e.clientX - start.current;
    start.current = null;
    setDrag(0);
    if (Math.abs(moved) > SWIPE) onSkip(Math.sign(moved));
  };
  const x = gone ? gone * window.innerWidth : drag;
  return (
    <div className="stack">
      <div key={turnKey} className={start.current === null ? "swipe settle" : "swipe"}
        style={{ transform: `translateX(${x}px) rotate(${x / 45}deg)`, opacity: gone ? 0 : 1 }}
        onPointerDown={down} onPointerMove={(e) => { if (start.current !== null) setDrag(e.clientX - start.current); }}
        onPointerUp={release} onPointerCancel={release}>
        {children}
      </div>
      <div className="skip-row">
        <Button variant="outline" size="lg" onClick={() => onSkip(-1)}><X aria-hidden="true" />Skip</Button>
        <span>or swipe the card</span>
      </div>
    </div>
  );
}

function Stack({ pool }: { pool: string }) {
  const game = useGame();
  const { stage, error, run } = useAction();
  const [turn, setTurn] = useState<Turn | null>(null);
  const [gone, setGone] = useState(0);

  const next = () => run(async (p) => { setTurn(null); setTurn(await game.takeTurn(pool, p)); });
  const skip = (side = -1) => {
    if (!turn || gone) return;
    setGone(side);
    // Let the card leave the screen before the next one is asked for.
    setTimeout(() => void run(async (p) => {
      try {
        await game.skipTurn(turn, p);
        setTurn(null);
        setTurn(await game.takeTurn(pool, p));
      } finally { setGone(0); }
    }), 220);
  };
  useEffect(() => { void next(); }, []);

  if (stage && !gone) return <Wait stage={stage} />;
  if (!turn) return <div className="center"><Oops error={error} /><Button onClick={() => { game.askAgain?.(); void next(); }}>Try the line again</Button></div>;
  return (
    <>
      <Swipe turnKey={`${turn.chainId}:${turn.step}`} gone={gone} onSkip={skip}>
        <TurnView turn={turn} onDone={() => setTimeout(next, 0)} onSkip={() => skip()} />
      </Swipe>
      <Oops error={error} />
    </>
  );
}

/** Nothing is sent before a wallet is connected, so the practice cards go nowhere. */
const NOWHERE = { player: () => null, submitWords: async () => {}, submitDrawing: async () => {} };

/** Before a wallet is connected the cards are prepared ones; the wallet is asked for at the first send. */
function Preview({ onPlayer }: { onPlayer: () => void }) {
  const live = useGame();
  const [card, setCard] = useState(0);
  const [gone, setGone] = useState(0);
  const [asked, setAsked] = useState(false);
  const turn = useMemo(() => practiceTurn(card), [card]);
  const { stage, error, run } = useAction();
  const connect = () => run(async (p) => { await live.connect(p); onPlayer(); });
  const skip = (side = -1) => {
    if (gone) return;
    setGone(side);
    setTimeout(() => { setCard((n) => n + 1); setGone(0); }, 220);
  };

  if (stage) return <Wait stage={stage} />;
  return (
    <>
      <div className="play-head">
        <Badge variant="secondary">Practice cards</Badge>
        <span>Connect to send pages other players receive.</span>
        <Button size="sm" onClick={connect}>Connect wallet</Button>
      </div>
      <Oops error={error} />
      {asked ? (
        <section className="sheet cover-sheet">
          <h1>That is one page sent.</h1>
          <p>It was a practice card. Connect to take live turns: you sign once for a play-only key and pay no gas.</p>
          <div className="cta">
            <Button size="lg" onClick={connect}>Connect wallet</Button>
            <Button size="lg" variant="outline" onClick={() => setAsked(false)}>Keep practising</Button>
          </div>
        </section>
      ) : (
        <Swipe turnKey={turn.chainId} gone={gone} onSkip={skip}>
          <TurnView turn={turn} sender={NOWHERE} onSkip={() => skip()} onDone={() => { setCard((n) => n + 1); setAsked(true); }} />
        </Swipe>
      )}
    </>
  );
}

export function Free() {
  const game = useGame();
  const [player, setPlayer] = useState(game.player());
  // The practice line has no wallet to ask for.
  useEffect(() => { if (!player && game.mode === "practice") void game.connect(() => {}).then(setPlayer); }, [game, player]);
  if (player) return <Stack key="0" pool="0" />;
  if (game.mode === "practice") return <Wait stage="Picking up the line" />;
  return <Preview onPlayer={() => setPlayer(game.player())} />;
}

export const Daily = () => (
  <>
    <h1>Daily Roll</h1>
    <p>Three turns per UTC day on shared chains that print after midnight UTC. A page you have not sent by then is lost. If you still hold a Free join page, it comes up first.</p>
    <Connect><Stack key="1" pool="1" /></Connect>
  </>
);

export const OddOneOut = () => (
  <>
    <h1>Odd One Out</h1>
    <p>One drawing, up to 24 readers. The rarer your picks, the more they score. Three turns per UTC day; the rolls print after midnight UTC.</p>
    <Connect><Stack key="2" pool="2" /></Connect>
  </>
);
