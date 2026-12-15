import { Button } from "../components/ui/button.tsx";
import { useEffect, useRef, useState } from "react";
import type { Stroke } from "../../../shared/src/strokes.ts";
import type { Game, Turn } from "../game/types.ts";
import { clockEnd, forgetClock } from "../game/clock.ts";
import { isEnough } from "../draw/effort.ts";
import { wordsFor } from "../game/dictionaries.ts";
import { DrawingPad } from "../draw/DrawingPad.tsx";
import { DrawingView } from "../draw/DrawingView.tsx";
import { LossyView } from "../draw/LossyView.tsx";
import { Oops, Sheet, useAction, useGame, Wait } from "./shared.tsx";

export function WordCard({ words, ids, onSend, onPick }: { words: string[]; ids: number[]; onSend: (ids: number[]) => void; onPick?: (ids: number[]) => void }) {
  const [picked, setPicked] = useState<number | null>(null);
  // One button per distinct word; a repeated word would be indistinguishable to the reader.
  const choices = ids.filter((id, i) => ids.findIndex((other) => words[other] === words[id]) === i);
  return (
    <>
      <div className="words" role="group" aria-label="Pick one word">
        {choices.map((id) => (
          <Button variant="outline" key={id} aria-pressed={picked === id} onClick={() => { setPicked(id); onPick?.([id]); }}>{words[id]}</Button>
        ))}
      </div>
      <Button disabled={picked === null} onClick={() => onSend([picked!])}>{picked === null ? "Pick one word" : `Send “${words[picked]}”`}</Button>
    </>
  );
}

/** Turns already sent by the clock, so a failed or repeated screen never sends one a second time. */
const autoSent = new Set<string>();

function Countdown({ end, onZero }: { end: number; onZero: () => void }) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 500);
    return () => clearInterval(timer);
  }, []);
  const left = Math.max(0, Math.ceil((end - now) / 1000));
  useEffect(() => { if (!left) onZero(); }, [left]);
  return <p className="clock" role="timer">{left ? `0:${String(left).padStart(2, "0")}` : "Time is up"}</p>;
}

type Sender = Pick<Game, "player" | "submitWords" | "submitDrawing">;

/** With `onSkip` the card can be let go when its clock runs out; a room turn has nowhere to go. */
export function TurnView({ turn, onDone, onSkip, sender }: { turn: Turn; onDone: () => void; onSkip?: () => void; sender?: Sender }) {
  const connected = useGame();
  const game = sender ?? connected;
  const { stage, error, run } = useAction();
  const words = wordsFor(turn.dictHash);
  const key = `${turn.chainId}:${turn.step}`;
  const [end] = useState(() => clockEnd(key, turn.deadline));
  const [over, setOver] = useState(false);
  const draft = useRef<{ ids?: number[]; strokes?: Stroke[] }>({});
  const send = (submit: (progress: (s: string) => void) => Promise<void>) =>
    run(async (progress) => { await submit(progress); forgetClock(key); onDone(); });
  const sendWords = (ids: number[]) => send((p) => game.submitWords(turn, ids, p));
  const sendDrawing = (strokes: Stroke[]) => send((p) => game.submitDrawing(turn, strokes, p));
  const expire = () => {
    setOver(true);
    if (stage) return;
    const { ids, strokes } = draft.current;
    const ready = turn.kind === "draw" ? strokes && isEnough(strokes) : ids;
    if (ready && game.player() && !autoSent.has(key)) {
      autoSent.add(key);
      void (turn.kind === "draw" ? sendDrawing(strokes!) : sendWords(ids!));
    } else if (onSkip && !autoSent.has(key)) { forgetClock(key); onSkip(); }
  };

  if (!words) return <p className="oops">This room uses its own word list. Open it through the invite link.</p>;

  const heading = { prompt: "Start a chain: pick one word", draw: "Draw this", read: "What is it? Pick one word" };
  return (
    <Sheet kind={`turn turn-${turn.kind}`} from={turn.step === 0 ? "you" : "a stranger"} to="you" page={String(turn.step + 1)}>
      <h2>{heading[turn.kind]}</h2>
      <Countdown end={end} onZero={expire} />
      {over && !stage && !onSkip && <p>Send now if you can, or this page stays blank.</p>}
      {/* Hidden rather than unmounted while sending, so a failed send keeps the work. */}
      {stage && <Wait stage={stage} />}
      <div className="turn-body" hidden={!!stage}>
        {turn.kind === "prompt" && <WordCard words={words} ids={turn.card} onPick={(ids) => { draft.current.ids = ids; }} onSend={sendWords} />}
        {turn.kind === "draw" && (
          <>
            <p className="received">
              {turn.words.length ? turn.words.map((id) => <mark key={id}>{words[id]}</mark>) : "The page before you is blank. Draw anything."}
            </p>
            <DrawingPad blurred={turn.lossy} onChange={(strokes) => { draft.current.strokes = strokes; }} onSend={sendDrawing} />
          </>
        )}
        {turn.kind === "read" && !turn.card.length && <p>That page never arrived. The next round starts when the others finish.</p>}
        {turn.kind === "read" && turn.card.length > 0 && (
          <>
            <div className="seen">{turn.code ? <LossyView code={turn.code} label="The drawing you received, blurred by Lossy Fax" />
              : <DrawingView strokes={turn.strokes} label="The drawing you received" replayable />}</div>
            <div className="choose"><WordCard words={words} ids={turn.card} onPick={(ids) => { draft.current.ids = ids; }} onSend={sendWords} /></div>
          </>
        )}
      </div>
      <Oops error={error} />
    </Sheet>
  );
}
