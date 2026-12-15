import { useEffect, useMemo, useState } from "react";
import { Btn } from "../ui/kit.tsx";
import { practiceTurn } from "../game/practice-sets.ts";
import type { Turn } from "../game/types.ts";
import { TurnView } from "../ui/TurnView.tsx";
import { SlideProvider } from "../ui/board.tsx";
import { Connect, Oops, PLAY_EVENT, useAction, useGame, Wait } from "../ui/shared.tsx";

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

/** Left skips the card, right plays it. */
const swipe = (skip: (side: number) => void) => (side: number) => (side < 0 ? skip(side) : void dispatchEvent(new Event(PLAY_EVENT)));

function Stack({ pool }: { pool: string }) {
  const game = useGame();
  const { stage, error, run } = useAction();
  const [turn, setTurn] = useState<Turn | null>(null);
  const car = useCarousel();

  // The old card stays on screen until the next one is ready, so the board never blinks away.
  const fetch = (before?: (p: (s: string) => void) => Promise<unknown>) => run(async (p) => {
    try { await before?.(p); setTurn(await game.takeTurn(pool, p)); }
    catch (e) { setTurn(null); throw e; }
  });
  const skip = (side = -1) => { if (turn) car.leave(side, () => fetch((p) => game.skipTurn(turn, p))); };
  useEffect(() => { void fetch(); }, []);

  if (!turn) {
    if (stage || !error) return <Wait steps phase="next" stage={stage ?? "Getting your card"} />;
    return (
      <div className="gate">
        <Oops error={error} />
        <Btn onClick={() => { game.askAgain?.(); void fetch(); }}>Try again</Btn>
      </div>
    );
  }
  return (
    <SlideProvider gone={car.gone} enter={car.enter} ghost={car.ghost} onSwipe={swipe(skip)}>
      <TurnView key={`${turn.chainId}:${turn.step}`} turn={turn} busy={stage} onDone={() => car.leave(-1, () => fetch())} onSkip={() => skip()} />
      {error && <Oops error={error} />}
    </SlideProvider>
  );
}

/** Nothing is sent before a wallet is connected, so the practice cards go nowhere and simply loop. */
const NOWHERE = { player: () => null, submitWords: async () => {}, submitDrawing: async () => {} };

function Preview() {
  const [card, setCard] = useState(0);
  const turn = useMemo(() => practiceTurn(card), [card]);
  const car = useCarousel();
  const next = (side = -1) => car.leave(side, () => setCard((n) => n + 1));
  return (
    <SlideProvider gone={car.gone} enter={car.enter} ghost={car.ghost} onSwipe={swipe(next)}>
      <TurnView key={turn.chainId} turn={turn} sender={NOWHERE} onSkip={() => next()} onDone={() => next()} />
    </SlideProvider>
  );
}

export function Free() {
  const game = useGame();
  const [player, setPlayer] = useState(game.player());
  // The practice line has no wallet to ask for.
  useEffect(() => { if (!player && game.mode === "practice") void game.connect(() => {}).then(setPlayer); }, [game, player]);
  useEffect(() => {
    if (player || game.mode === "practice") return;
    const timer = setInterval(() => setPlayer(game.player()), 700);
    return () => clearInterval(timer);
  }, [game, player]);
  if (player) return <Stack key="0" pool="0" />;
  if (game.mode === "practice") return <Wait stage="Getting your card" />;
  return <Preview />;
}

export const Daily = () => <Connect cover={{ title: "Daily Roll", text: "Three shared cards a day." }}><Stack key="1" pool="1" /></Connect>;

export const OddOneOut = () => <Connect cover={{ title: "Odd One Out", text: "Pick what the others will not." }}><Stack key="2" pool="2" /></Connect>;
