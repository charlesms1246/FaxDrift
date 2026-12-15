import { Btn } from "./kit.tsx";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { FEATURES, LIVE_ONLY, type Feature } from "../config.ts";
import type { Game } from "../game/types.ts";
import { friendly } from "../game/errors.ts";
import { Loader, stageInfo } from "./loader.tsx";
import { createContext, useContext } from "react";

export const GameContext = createContext<Game | null>(null);

/** A swipe to the right on the board: play the card. */
export const PLAY_EVENT = "fd:play";
export const useGame = () => useContext(GameContext)!;

const message = friendly;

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

/** A friendly loader for anything that takes a moment. The stage text is turned into plain words and a step. */
export function Wait({ stage, phase, steps = false }: { stage: string; phase?: "next"; steps?: boolean }) {
  if (!steps) return <Loader title={stage.replace(/on-chain/gi, "").replace(/\s+/g, " ").trim()} />;
  const { title, step } = stageInfo(stage, phase);
  return <Loader title={title} step={step} />;
}

export const Oops = ({ error }: { error: string | null }) => (error ? <p className="oops" role="alert">{error}</p> : null);

export function Sheet({ from, page, kind = "", children }: { from: string; to?: string; page: string; kind?: string; children: ReactNode }) {
  return (
    <section className={`sheet paper-sheet ${kind}`}>
      <header className="cover"><span>{from}</span><span>{page}</span></header>
      {children}
    </section>
  );
}

export function useUnlocked(feature: Feature): boolean {
  const game = useGame();
  return FEATURES[feature] && (!LIVE_ONLY.has(feature) || game.live !== null);
}

/** Shows the feature when it works here; a feature that is not ready is simply not shown. */
export function Locked({ feature, open }: { feature: Feature; title?: string; children?: ReactNode; open?: ReactNode }) {
  return useUnlocked(feature) ? <>{open}</> : null;
}

export interface Cover { title: string; text: string }

/** Shows its children once there is a player; before that, one short card and one button. */
export function Connect({ children, cover }: { children: ReactNode; cover?: Cover }) {
  const game = useGame();
  const { stage, error, run } = useAction();
  const [player, setPlayer] = useState(game.player());
  if (player) return <>{children}</>;
  if (stage) return <Wait stage={stage} />;
  const practice = game.mode === "practice";
  return (
    <section className="sheet gate">
      {cover && <h1>{cover.title}</h1>}
      <p>{cover?.text ?? "Connect to join in."}</p>
      <Btn onClick={() => run(async (p) => setPlayer(await game.connect(p)))}>{practice ? "Start" : "Connect wallet"}</Btn>
      {!practice && <a className="soft-link" href={`?practice${location.hash}`}>Try it without a wallet</a>}
      <Oops error={error} />
    </section>
  );
}

const ADJECTIVES = ["Brave", "Calm", "Clever", "Cosy", "Daring", "Eager", "Fuzzy", "Gentle", "Jolly", "Keen", "Lucky", "Merry", "Nimble", "Plucky", "Quick", "Sunny", "Witty", "Zesty"];
const ANIMALS = ["Otter", "Fox", "Heron", "Lynx", "Panda", "Gecko", "Badger", "Falcon", "Koala", "Llama", "Moth", "Newt", "Owl", "Puffin", "Quokka", "Seal", "Tapir", "Yak"];

/** A stable, friendly name for a wallet, so no address is ever shown to a player. */
export const nameOf = (address: string) => {
  const n = parseInt(address.slice(2, 10) || "0", 16);
  return `${ADJECTIVES[n % ADJECTIVES.length]} ${ANIMALS[Math.floor(n / ADJECTIVES.length) % ANIMALS.length]}`;
};

export const who = (address: string, me: string | null) =>
  !address || /^0x0{40}$/.test(address) ? "nobody" : address === me ? "you" : nameOf(address);

/** Token amounts have six decimals. */
export const money = (units: bigint) => `${units / 1_000_000n}.${String(units % 1_000_000n).padStart(6, "0").slice(0, 2)} cUSDT`;
