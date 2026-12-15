import { Btn } from "./kit.tsx";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { FEATURES, LIVE_ONLY, type Feature } from "../config.ts";
import type { Game } from "../game/types.ts";
import { Lock } from "lucide-react";
import { Machine } from "./art.tsx";
import { createContext, useContext } from "react";

export const GameContext = createContext<Game | null>(null);

/** The message line in the cabinet's base bar. A turn sets it while it is on screen. */
export interface Note { text: string; skippable: boolean }
export const TickerContext = createContext<(note: Note | null) => void>(() => {});
export const SKIP_EVENT = "fd:skip";
export function useTicker(text: string, skippable: boolean) {
  const set = useContext(TickerContext);
  useEffect(() => { set({ text, skippable }); return () => set(null); }, [set, text, skippable]);
}
/** Runs `skip` when the base bar's Skip button is pressed. */
export function useSkipEvent(skip: () => void) {
  const latest = useRef(skip);
  latest.current = skip;
  useEffect(() => {
    const on = () => latest.current();
    addEventListener(SKIP_EVENT, on);
    return () => removeEventListener(SKIP_EVENT, on);
  }, []);
}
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

/**
 * Loads, then reloads every `everyMs` after the last load has finished, so slow loads never pile up.
 * A hidden tab waits, and `done` ends the polling once nothing can change.
 */
export function useLoad<T>(load: () => Promise<T>, deps: unknown[], everyMs = 0, done?: (data: T) => boolean) {
  const [data, setData] = useState<T>();
  const [error, setError] = useState<string | null>(null);
  const [tick, setTick] = useState(0);
  useEffect(() => {
    let live = true;
    let timer: ReturnType<typeof setTimeout>;
    const again = () => { if (live && everyMs) timer = setTimeout(() => go(), everyMs); };
    // The first load runs even in a hidden tab, or the screen would sit empty when shown.
    const go = (first = false) => {
      if (!first && document.hidden) return again();
      load().then(
        (d) => { if (!live) return; setData(d); setError(null); if (!done?.(d)) again(); },
        (e) => { if (live) { setError(message(e)); again(); } },
      );
    };
    go(true);
    return () => { live = false; clearTimeout(timer); };
  }, [...deps, tick]);
  return { data, error, reload: useCallback(() => setTick((t) => t + 1), []) };
}

export function Wait({ stage }: { stage: string }) {
  return (
    <div className="wait" role="status">
      <Machine busy><div className="feed-lines" aria-hidden="true"><i /><i /><i /><i /><i /></div></Machine>
      <p>{stage}…</p>
    </div>
  );
}

export const Oops = ({ error }: { error: string | null }) => (error ? <p className="oops" role="alert">{error}</p> : null);

export function Sheet({ from, to, page, kind = "", children }: { from: string; to: string; page: string; kind?: string; children: ReactNode }) {
  return (
    <section className={`sheet paper-sheet ${kind}`}>
      <header className="cover"><span>From {from}</span><span>To {to}</span><span>Page {page}</span></header>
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
      <h3><Lock aria-hidden="true" /> {title}</h3>
      <p>{children}</p>
      <span className="chip dim">{FEATURES[feature] ? "on the live line" : "coming soon"}</span>
    </div>
  );
}

export interface Cover { title: string; text: string }

/** Shows its children once there is a player; before that, what the screen is for and how to get in. */
export function Connect({ children, cover }: { children: ReactNode; cover?: Cover }) {
  const game = useGame();
  const { stage, error, run } = useAction();
  const [player, setPlayer] = useState(game.player());
  if (player) return <>{children}</>;
  if (stage) return <Wait stage={stage} />;
  const practice = game.mode === "practice";
  const button = (
    <Btn onClick={() => run(async (p) => setPlayer(await game.connect(p)))}>
      {practice ? "Pick up the line" : "Connect wallet"}
    </Btn>
  );
  return (
    <section className="sheet cover-sheet">
      {cover && <><h1>{cover.title}</h1><p className="lede">{cover.text}</p></>}
      <p>{practice
        ? "Practice line: bots answer, nothing leaves this tab."
        : "Sign once to get a play-only key. You pay no gas, and you can revoke it under Account."}</p>
      <div className="cta">
        {button}
        {!practice && <Btn tone="steel" href={`?practice${location.hash}`}>Try it without a wallet</Btn>}
      </div>
      <Oops error={error} />
    </section>
  );
}

export const who = (address: string, me: string | null) =>
  !address || /^0x0{40}$/.test(address) ? "nobody" : address === me ? "you" : `${address.slice(0, 6)}…${address.slice(-4)}`;

/** Token amounts have six decimals. */
export const money = (units: bigint) => `${units / 1_000_000n}.${String(units % 1_000_000n).padStart(6, "0").slice(0, 2)} cUSDT`;
