import { useEffect, useMemo, useState } from "react";
import { X } from "lucide-react";
import { Btn, Panel, Plate } from "../ui/kit.tsx";
import { practiceTurn } from "../game/practice-sets.ts";
import type { Turn } from "../game/types.ts";
import { TurnView } from "../ui/TurnView.tsx";
import { SlideProvider } from "../ui/board.tsx";
import { Connect, Oops, useAction, useGame, useSkipEvent, Wait } from "../ui/shared.tsx";

/** The top card: swipe it away or press Skip. */
const SkipButton = ({ onSkip }: { onSkip: (side: number) => void }) => (
  <Btn tone="steel" className="t-skip" onClick={() => onSkip(-1)}><X aria-hidden="true" />Skip</Btn>
);

const LEAVE_MS = 260;

/** The board leaves sideways, `after` fetches what comes next, and the next board arrives from the other side. */
function useCarousel() {
  const [gone, setGone] = useState(0);
  const [enter, setEnter] = useState(0);
  const [seen, setSeen] = useState(0);
  const leave = (side: number, after: () => Promise<unknown> | unknown) => {
    if (gone) return;
    setGone(side);
    setTimeout(() => {
      setEnter(-side);
      setSeen((n) => n + 1);
      void Promise.resolve(after()).finally(() => setGone(0));
    }, LEAVE_MS);
  };
  return { gone, enter, ghost: seen > 0, leave };
}

function Stack({ pool }: { pool: string }) {
  const game = useGame();
  const { stage, error, run } = useAction();
  const [turn, setTurn] = useState<Turn | null>(null);
  const car = useCarousel();

  // The old turn stays on screen until the next one is ready, so the side panels never blink away.
  const fetch = (before?: (p: (s: string) => void) => Promise<unknown>) => run(async (p) => {
    try { await before?.(p); setTurn(await game.takeTurn(pool, p)); }
    catch (e) { setTurn(null); throw e; }
  });
  const skip = (side = -1) => { if (turn) car.leave(side, () => fetch((p) => game.skipTurn(turn, p))); };
  useEffect(() => { void fetch(); }, []);

  useSkipEvent(() => skip());
  if (!turn) {
    if (stage || !error) return <Wait stage={stage ?? "Picking up the line"} />;
    return <div className="center cover"><Oops error={error} /><Btn onClick={() => { game.askAgain?.(); void fetch(); }}>Try the line again</Btn></div>;
  }
  return (
    <SlideProvider gone={car.gone} enter={car.enter} ghost={car.ghost} onSwipe={skip}>
      <TurnView
        key={`${turn.chainId}:${turn.step}`} turn={turn} busy={stage} onDone={() => car.leave(-1, () => fetch())} onSkip={() => skip()}
        skip={<SkipButton onSkip={skip} />} note={stage ? `${stage}…` : "Swipe the board or press Skip to pass."}
      />
      {error && <Oops error={error} />}
    </SlideProvider>
  );
}

/** Nothing is sent before a wallet is connected, so the practice cards go nowhere. */
const NOWHERE = { player: () => null, submitWords: async () => {}, submitDrawing: async () => {} };

/** Before a wallet is connected the cards are prepared ones; the wallet is asked for at the first send. */
function Preview({ onPlayer }: { onPlayer: () => void }) {
  const live = useGame();
  const [card, setCard] = useState(0);
  const [asked, setAsked] = useState(false);
  const turn = useMemo(() => practiceTurn(card), [card]);
  const { stage, error, run } = useAction();
  const car = useCarousel();
  const connect = () => run(async (p) => { await live.connect(p); onPlayer(); });
  const skip = (side = -1) => car.leave(side, () => setCard((n) => n + 1));

  useSkipEvent(() => skip());
  if (stage) return <Wait stage={stage} />;
  return (
    <>
      {error && <Oops error={error} />}
      {asked ? (
        <Panel className="cover-sheet">
          <Plate as="h1">That is one page sent</Plate>
          <p>It was a practice card. Connect to take live turns: you sign once for a play-only key and pay no gas.</p>
          <div className="cta">
            <Btn onClick={connect}>Connect wallet</Btn>
            <Btn tone="steel" onClick={() => setAsked(false)}>Keep practising</Btn>
          </div>
        </Panel>
      ) : (
        <SlideProvider gone={car.gone} enter={car.enter} ghost={car.ghost} onSwipe={skip}>
          <TurnView key={turn.chainId} turn={turn} sender={NOWHERE} onSkip={() => skip()} skip={<SkipButton onSkip={skip} />} note="Practice cards: connect to send pages other players receive."
            onDone={() => car.leave(-1, () => { setCard((n) => n + 1); setAsked(true); })} />
        </SlideProvider>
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
