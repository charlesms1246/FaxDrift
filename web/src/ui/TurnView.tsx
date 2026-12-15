import { useEffect, useRef, useState } from "react";
import type { Stroke } from "../../../shared/src/strokes.ts";
import type { Game, Turn } from "../game/types.ts";
import { clockEnd, forgetClock } from "../game/clock.ts";
import { isEnough } from "../draw/effort.ts";
import { wordsFor } from "../game/dictionaries.ts";
import { DrawingPad } from "../draw/DrawingPad.tsx";
import { DrawingView } from "../draw/DrawingView.tsx";
import { LossyView } from "../draw/LossyView.tsx";
import { Card, FaxGlyph, Ring } from "./kit.tsx";
import { Actions, fit, WordChips } from "./parts.tsx";
import { useKeys } from "./keys.ts";
import { Oops, PLAY_EVENT, useAction, useGame, Wait } from "./shared.tsx";

/** Turns already sent by the clock, so a failed or repeated screen never sends one a second time. */
const autoSent = new Set<string>();

function Countdown({ end, onZero }: { end: number; onZero: () => void }) {
  const [now, setNow] = useState(Date.now());
  const [total] = useState(() => Math.max(1, Math.ceil((end - Date.now()) / 1000)));
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 500);
    return () => clearInterval(timer);
  }, []);
  const left = Math.max(0, Math.ceil((end - now) / 1000));
  useEffect(() => { if (!left) onZero(); }, [left]);
  return <Ring left={left} total={total} label={left ? `${left} seconds left` : "Time is up"} />;
}

type Sender = Pick<Game, "player" | "submitWords" | "submitDrawing">;

/** With `onSkip` the card can be let go, by hand or when its clock runs out; a room turn has nowhere to go. */
export function TurnView({ turn, onDone, onSkip, sender, busy }: { turn: Turn; onDone: () => void; onSkip?: () => void; sender?: Sender; busy?: string | null }) {
  const connected = useGame();
  const game = sender ?? connected;
  const { stage, error, run } = useAction();
  const words = wordsFor(turn.dictHash);
  const key = `${turn.chainId}:${turn.step}`;
  const [end] = useState(() => clockEnd(key, turn.deadline));
  const [picked, setPicked] = useState<number | null>(null);
  const draft = useRef<{ ids?: number[]; strokes?: Stroke[] }>({});
  const sending = useRef(false);
  const send = (submit: (progress: (s: string) => void) => Promise<void>) => {
    if (sending.current) return Promise.resolve();
    sending.current = true;
    return run(async (progress) => { await submit(progress); forgetClock(key); onDone(); }).finally(() => { sending.current = false; });
  };
  const sendWords = (ids: number[]) => send((p) => game.submitWords(turn, ids, p));
  const sendDrawing = (strokes: Stroke[]) => send((p) => game.submitDrawing(turn, strokes, p));
  const expire = () => {
    if (stage || sending.current) return;
    const { ids, strokes } = draft.current;
    const ready = turn.kind === "draw" ? strokes && isEnough(strokes) : ids;
    if (ready && game.player() && !autoSent.has(key)) {
      autoSent.add(key);
      void (turn.kind === "draw" ? sendDrawing(strokes!) : sendWords(ids!));
    } else if (onSkip && !autoSent.has(key)) { forgetClock(key); onSkip(); }
  };

  const choices = words ? turn.kind === "draw" ? [] : turn.card.filter((id, i) => turn.card.findIndex((other) => words[other] === words[id]) === i) : [];
  const pick = (id: number) => { setPicked(id); draft.current.ids = [id]; };
  const idle = !!stage || !!busy;
  const play = () => { if (turn.kind !== "draw" && picked !== null && !idle) void sendWords([picked]); };
  const skip = () => { if (onSkip && !idle) onSkip(); };

  useKeys(turn.kind === "draw" ? "draw" : "words", (a) => {
    if (a.type === "skip" && onSkip) { skip(); return true; }
    if (turn.kind === "draw") return false;
    if (a.type === "play") { play(); return true; }
    if (a.type === "pick" && choices[a.n - 1] !== undefined && !idle) { pick(choices[a.n - 1]!); return true; }
    return false;
  });
  // A swipe to the right on the board plays the card.
  useEffect(() => { addEventListener(PLAY_EVENT, play); return () => removeEventListener(PLAY_EVENT, play); });

  if (!words) return <p className="oops">This room uses its own word list. Open it through the invite link.</p>;

  const ask = turn.kind === "draw"
    ? turn.words.length ? turn.words.map((id) => words[id]).join(" · ") : "Draw anything"
    : turn.kind === "prompt" ? "Pick a word to start" : "What is it?";
  const top = (
    <>
      <span className="chip">{turn.step === 0 ? "New chain" : "From a stranger"}</span>
      <Countdown end={end} onZero={expire} />
    </>
  );
  const overlay = idle ? <div className="veil"><Wait steps stage={(stage || busy)!} phase={busy && !stage ? "next" : undefined} /></div> : undefined;
  const heading = <p className="ask" style={fit(ask)}>{ask}</p>;

  if (turn.kind === "draw") {
    return (
      <section className="play play-draw" data-busy={idle}>
        {heading}
        <DrawingPad top={top} overlay={overlay} blurred={turn.lossy} disabled={idle} onSkip={onSkip ? skip : undefined}
          onChange={(strokes) => { draft.current.strokes = strokes; }} onSend={sendDrawing} />
        <Oops error={error} />
      </section>
    );
  }
  const hasPage = turn.kind !== "read" || turn.card.length > 0;
  return (
    <section className={`play play-${turn.kind}`} data-busy={idle}>
      {heading}
      <Card top={top} overlay={overlay}>
        {turn.kind === "prompt"
          ? <div className="idle-page">{picked === null ? <><FaxGlyph /><p>New chain</p></> : <strong className="big-word" style={fit(words[picked]!)}>{words[picked]}</strong>}</div>
          : !hasPage ? <div className="idle-page"><FaxGlyph /><p>No page this time</p></div>
          : turn.code ? <LossyView code={turn.code} label="The drawing you received, blurred by Lossy Fax" />
          : <DrawingView strokes={turn.strokes} label="The drawing you received" replayable />}
      </Card>
      {hasPage ? <WordChips words={words} ids={choices} picked={picked} onPick={pick} /> : <p className="note">The next round starts when the others finish.</p>}
      <Actions onSkip={onSkip ? skip : undefined} canSend={picked !== null && !idle} onSend={play} label={picked === null ? "Pick a word first" : `Send ${words[picked]}`} />
      <Oops error={error} />
    </section>
  );
}
