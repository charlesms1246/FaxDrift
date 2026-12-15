import { KEY_LIST } from "./keys.ts";

/** Little keycaps under the column; desktop only, hidden by CSS on touch screens. */
export function KeyHints() {
  return (
    <p className="hints" aria-hidden="true">
      <span><kbd>←</kbd> skip</span><span><kbd>→</kbd> play</span><span><kbd>1-8</kbd> pick</span><span><kbd>Space</kbd> send</span><span><kbd>?</kbd> keys</span>
    </p>
  );
}

export function KeyHelp({ onClose }: { onClose: () => void }) {
  return (
    <div className="veil modal" role="dialog" aria-modal="true" aria-label="Keyboard shortcuts" onClick={onClose}>
      <div className="tile" onClick={(e) => e.stopPropagation()}>
        <h2>Keys</h2>
        <dl className="keylist">
          {KEY_LIST.map(({ keys, does }) => (
            <div key={keys}><dt>{keys.split(" ").map((k) => <kbd key={k}>{k}</kbd>)}</dt><dd>{does}</dd></div>
          ))}
        </dl>
        <button type="button" className="btn btn-red" onClick={onClose}>Got it</button>
      </div>
    </div>
  );
}
