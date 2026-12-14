import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { FEATURES, LIVE_ONLY, type Feature } from "../config.ts";
import type { Game } from "../game/types.ts";
import { createContext, useContext } from "react";

export const GameContext = createContext<Game | null>(null);
export const useGame = () => useContext(GameContext)!;

const message = (e: unknown) => (e instanceof Error ? e.message.split("\n")[0]!.slice(0, 200) : "The line dropped");

/** Runs one action at a time and keeps its progress and error for the screen. */
export function useAction() {
  const [stage, setStage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const busy = useRef(false);
  const run = useCallback(async (action: (progress: (s: string) => void) => Promise<unknown>) => {
    if (busy.current) return;
    busy.current = true;
    setError(null);
    setStage("Warming up");
    try { await action(setStage); }
    catch (e) { setError(message(e)); }
    finally { busy.current = false; setStage(null); }
  }, []);
  return { stage, error, run };
}

export function useLoad<T>(load: () => Promise<T>, deps: unknown[], everyMs = 0) {
  const [data, setData] = useState<T>();
  const [error, setError] = useState<string | null>(null);
  const [tick, setTick] = useState(0);
  useEffect(() => {
    let live = true;
    const go = () => load().then(
      (d) => { if (live) { setData(d); setError(null); } },
      (e) => { if (live) setError(message(e)); },
    );
    void go();
    const timer = everyMs ? setInterval(go, everyMs) : undefined;
    return () => { live = false; clearInterval(timer); };
  }, [...deps, tick]);
  return { data, error, reload: useCallback(() => setTick((t) => t + 1), []) };
}

export function Wait({ stage }: { stage: string }) {
  return (
    <div className="wait" role="status">
      <div className="machine" aria-hidden="true"><div className="feed"><i /><i /><i /><i /></div></div>
      <p>{stage}…</p>
    </div>
  );
}

export const Oops = ({ error }: { error: string | null }) => (error ? <p className="oops" role="alert">{error}</p> : null);

export function Sheet({ from, to, page, children }: { from: string; to: string; page: string; children: ReactNode }) {
  return (
    <section className="sheet">
      <header className="cover"><span>FROM: {from}</span><span>TO: {to}</span><span>PAGE {page}</span></header>
      {children}
    </section>
  );
}

export function useUnlocked(feature: Feature): boolean {
  const game = useGame();
  return FEATURES[feature] && (!LIVE_ONLY.has(feature) || game.live !== null);
}

/** Shows the feature when it works here, otherwise a locked card that cannot be opened. */
export function Locked({ feature, title, children, open }: { feature: Feature; title: string; children: ReactNode; open?: ReactNode }) {
  if (useUnlocked(feature)) return <>{open}</>;
  return (
    <div className="locked" aria-disabled="true">
      <h3>🔒 {title}</h3>
      <p>{children}</p>
      <span className="stamp">{FEATURES[feature] ? "on the live line" : "coming soon"}</span>
    </div>
  );
}

export function Connect({ children }: { children: ReactNode }) {
  const game = useGame();
  const { stage, error, run } = useAction();
  const [player, setPlayer] = useState(game.player());
  if (player) return <>{children}</>;
  if (stage) return <Wait stage={stage} />;
  return (
    <div className="center">
      <p>{game.mode === "practice"
        ? "Practice line: bots answer, nothing leaves this tab."
        : "Sign once to get a play-only key. You pay no gas, and you can revoke it under Account."}</p>
      <button className="primary" onClick={() => run(async (p) => setPlayer(await game.connect(p)))}>
        {game.mode === "practice" ? "Pick up the line" : "Connect wallet"}
      </button>
      <Oops error={error} />
    </div>
  );
}

export const who = (address: string, me: string | null) =>
  !address || /^0x0{40}$/.test(address) ? "nobody" : address === me ? "you" : `${address.slice(0, 6)}…${address.slice(-4)}`;

/** Token amounts have six decimals. */
export const money = (units: bigint) => `${units / 1_000_000n}.${String(units % 1_000_000n).padStart(6, "0").slice(0, 2)} cUSDT`;
