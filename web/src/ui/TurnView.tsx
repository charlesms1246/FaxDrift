import { Button } from "../components/ui/button.tsx";
import { useEffect, useState } from "react";
import type { Turn } from "../game/types.ts";
import { wordsFor } from "../game/dictionaries.ts";
import { DrawingPad } from "../draw/DrawingPad.tsx";
import { DrawingView } from "../draw/DrawingView.tsx";
import { LossyView } from "../draw/LossyView.tsx";
import { Oops, Sheet, useAction, useGame, Wait } from "./shared.tsx";

export function WordCard({ words, ids, onSend }: { words: string[]; ids: number[]; onSend: (ids: number[]) => void }) {
  const [picked, setPicked] = useState<number[]>([]);
  // One button per distinct word; a repeated word would be indistinguishable to the reader.
  const choices = ids.filter((id, i) => ids.findIndex((other) => words[other] === words[id]) === i);
  const toggle = (id: number) =>
    setPicked((p) => (p.includes(id) ? p.filter((x) => x !== id) : p.length < 3 ? [...p, id] : p));
  return (
    <>
      <div className="words">
        {choices.map((id) => (
          <Button variant="outline" key={id} aria-pressed={picked.includes(id)} onClick={() => toggle(id)}>
            {words[id]}
            {picked.includes(id) && <b>{picked.indexOf(id) + 1}</b>}
          </Button>
        ))}
      </div>
      <Button disabled={!picked.length} onClick={() => onSend(picked)}>Send fax</Button>
    </>
  );
}

function Countdown({ deadline }: { deadline: number }) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 500);
    return () => clearInterval(timer);
  }, []);
  const left = Math.max(0, Math.ceil((deadline - now) / 1000));
  return <p className="clock">{left ? `${Math.floor(left / 60)}:${String(left % 60).padStart(2, "0")}` : "Line timed out"}</p>;
}

export function TurnView({ turn, onDone }: { turn: Turn; onDone: () => void }) {
  const game = useGame();
  const { stage, error, run } = useAction();
  const words = wordsFor(turn.dictHash);
  const send = (submit: (progress: (s: string) => void) => Promise<void>) =>
    run(async (progress) => { await submit(progress); onDone(); });

  if (!words) return <p className="oops">This room uses its own word list. Open it through the invite link.</p>;

  const heading = { prompt: "Start a chain: pick up to 3 words", draw: "Draw this", read: "Guess the drawing: pick up to 3" };
  return (
    <Sheet kind={`turn turn-${turn.kind}`} from={turn.step === 0 ? "you" : "a stranger"} to="you" page={String(turn.step + 1)}>
      <h2>{heading[turn.kind]}</h2>
      <Countdown deadline={turn.deadline} />
      {/* Hidden rather than unmounted while sending, so a failed send keeps the work. */}
      {stage && <Wait stage={stage} />}
      <div className="turn-body" hidden={!!stage}>
        {turn.kind === "prompt" && <WordCard words={words} ids={turn.card} onSend={(ids) => send((p) => game.submitWords(turn, ids, p))} />}
        {turn.kind === "draw" && (
          <>
            <p className="received">
              {turn.words.length ? turn.words.map((id) => <mark key={id}>{words[id]}</mark>) : "The page before you is blank. Draw anything."}
            </p>
            <DrawingPad blurred={turn.lossy} onSend={(strokes) => send((p) => game.submitDrawing(turn, strokes, p))} />
          </>
        )}
        {turn.kind === "read" && !turn.card.length && <p>That page never arrived. The next round starts when the others finish.</p>}
        {turn.kind === "read" && turn.card.length > 0 && (
          <>
            <div className="seen">{turn.code ? <LossyView code={turn.code} label="The drawing you received, blurred by Lossy Fax" />
              : <DrawingView strokes={turn.strokes} label="The drawing you received" replayable />}</div>
            <div className="choose"><WordCard words={words} ids={turn.card} onSend={(ids) => send((p) => game.submitWords(turn, ids, p))} /></div>
          </>
        )}
      </div>
      <Oops error={error} />
    </Sheet>
  );
}
