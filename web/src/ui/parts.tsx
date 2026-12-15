import type { CSSProperties } from "react";
import { Check, X } from "lucide-react";
import { Round } from "./kit.tsx";

/** The length of a text, for CSS that shrinks it to fit one line. */
export const fit = (text: string): CSSProperties => ({ "--n": Math.max(4, text.length) } as CSSProperties);

/** The skip and play buttons under every card. */
export function Actions({ onSkip, onSend, canSend, label = "Send" }: { onSkip?: () => void; onSend: () => void; canSend: boolean; label?: string }) {
  return (
    <div className="actions">
      {onSkip && <Round label="Skip" size="lg" onClick={onSkip}><X aria-hidden="true" /></Round>}
      <Round label={label} tone="pink" size="lg" disabled={!canSend} onClick={onSend}><Check aria-hidden="true" /></Round>
    </div>
  );
}

/** The eight words as equal pills in a fixed grid; each word shrinks to fit on one line. */
export function WordChips({ words, ids, picked, onPick }: { words: string[]; ids: number[]; picked: number | null; onPick: (id: number) => void }) {
  return (
    <div className="chips" role="group" aria-label="Pick one word">
      {ids.map((id) => (
        <button key={id} type="button" className="word" aria-pressed={picked === id} onClick={() => onPick(id)}>
          <span style={fit(words[id]!)}>{words[id]}</span>
        </button>
      ))}
    </div>
  );
}

