import { useEffect, useRef, useState, type ReactNode } from "react";
import type { Stroke } from "../../../shared/src/strokes.ts";
import type { Game, Turn } from "../game/types.ts";
import { clockEnd, forgetClock } from "../game/clock.ts";
import { isEnough } from "../draw/effort.ts";
import { wordsFor } from "../game/dictionaries.ts";
import { DrawingPad } from "../draw/DrawingPad.tsx";
import { DrawingView } from "../draw/DrawingView.tsx";
import { LossyView } from "../draw/LossyView.tsx";
import { Btn, FaxFrame, FaxGlyph, Led, Panel, Plate } from "./kit.tsx";
import { Oops, useAction, useGame, Wait } from "./shared.tsx";

export function WordCard({ words, ids, onSend, onPick, skip }: { words: string[]; ids: number[]; onSend: (ids: number[]) => void; onPick?: (ids: number[]) => void; skip?: ReactNode }) {
  const [picked, setPicked] = useState<number | null>(null);
  // One button per distinct word; a repeated word would be indistinguishable to the reader.
  const choices = ids.filter((id, i) => ids.findIndex((other) => words[other] === words[id]) === i);
  return (
    <>
      <div className="words" role="group" aria-label="Pick one word">
        {choices.map((id) => (
          <Btn tone="steel" key={id} aria-pressed={picked === id} onClick={() => { setPicked(id); onPick?.([id]); }}>{words[id]}</Btn>
        ))}
      </div>
      <Btn disabled={picked === null} onClick={() => onSend([picked!])}>{picked === null ? "Pick one word" : `Send “${words[picked]}”`}</Btn>
      {skip}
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
  return <Led text={`${Math.floor(left / 60)}:${String(left % 60).padStart(2, "0")}`} label={left ? `${left} seconds left` : "Time is up"} low={left > 0 && left <= 10} />;
}

type Sender = Pick<Game, "player" | "submitWords" | "submitDrawing">;

/** With `onSkip` the card can be let go when its clock runs out; a room turn has nowhere to go. */
export function TurnView({ turn, onDone, onSkip, sender, skip, note }: { turn: Turn; onDone: () => void; onSkip?: () => void; sender?: Sender; skip?: ReactNode; note?: string }) {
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

  const heading = { prompt: "Start a chain", draw: "Draw this", read: "What is it?" };
  const page = String(turn.step + 1).padStart(2, "0");
  const hasPage = turn.kind !== "read" || turn.card.length > 0;
  return (
    <section className={`deck deck-${turn.kind}`} data-busy={!!stage}>
      <Panel as="div" className="tight data">
        <Plate as="h3" className="tab-plate">Data</Plate>
        <div className="screen lines">
          <p className="from">From: <b>{turn.step === 0 ? "you" : "stranger"}</b></p>
          <p className="to">To: <b>you</b></p>
          <p className="pg">Page: <b>{page}</b></p>
          <Countdown end={end} onZero={expire} />
        </div>
      </Panel>
      <div className="word">
        <h2>{heading[turn.kind]}</h2>
        <div className="word-body">
          {turn.kind === "draw"
            ? (turn.words.length ? turn.words.map((id) => <b key={id}>{words[id]}</b>) : <span className="blank">The page before you is blank. Draw anything.</span>)
            : <span>Pick one word</span>}
        </div>
      </div>
      {turn.kind === "draw" && <DrawingPad page={page} blurred={turn.lossy} skip={skip} onChange={(strokes) => { draft.current.strokes = strokes; }} onSend={sendDrawing} />}
      {turn.kind === "prompt" && (
        <>
          <FaxFrame title="Fax feed" page={`Page ${page}`} className="idle">
            <div className="idle-page"><FaxGlyph /><p>New chain</p><small>Your word goes to the next player as a drawing.</small></div>
          </FaxFrame>
          <Panel className="tight tools-panel">
            <Plate as="h3" className="tab-plate">Words</Plate>
            <WordCard words={words} ids={turn.card} skip={skip} onPick={(ids) => { draft.current.ids = ids; }} onSend={sendWords} />
          </Panel>
        </>
      )}
      {turn.kind === "read" && (
        <>
          <FaxFrame title="Fax feed" page={`Page ${page}`}>
            {turn.card.length === 0 ? <div className="idle-page"><FaxGlyph /><p>No page</p></div>
              : turn.code ? <LossyView code={turn.code} label="The drawing you received, blurred by Lossy Fax" />
              : <DrawingView strokes={turn.strokes} label="The drawing you received" replayable />}
          </FaxFrame>
          <Panel className="tight tools-panel">
            <Plate as="h3" className="tab-plate">Words</Plate>
            {hasPage
              ? <WordCard words={words} ids={turn.card} skip={skip} onPick={(ids) => { draft.current.ids = ids; }} onSend={sendWords} />
              : <><p>That page never arrived. The next round starts when the others finish.</p>{skip}</>}
          </Panel>
        </>
      )}
      <p className="ticker screen" role="status">
        {over && !stage && !onSkip ? "Send now if you can, or this page stays blank." : note ?? "Your page goes to the next player only."}
      </p>
      {/* Hidden while sending, not unmounted, so a failed send keeps the work. */}
      {stage && <Wait stage={stage} />}
      <Oops error={error} />
    </section>
  );
}
