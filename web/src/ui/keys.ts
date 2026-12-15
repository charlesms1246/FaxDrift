import { useEffect, useRef } from "react";

export type KeyAction =
  | { type: "skip" } | { type: "play" } | { type: "pick"; n: number } | { type: "send" }
  | { type: "undo" } | { type: "eraser" } | { type: "bold" } | { type: "colour"; dir: 1 | -1 }
  | { type: "back" } | { type: "help" };

/** Which screen is on: a guess or start turn, a draw turn, or anything else. */
export type KeyMode = "words" | "draw" | "none";

export interface KeyLike {
  key: string;
  ctrlKey?: boolean; metaKey?: boolean; altKey?: boolean; repeat?: boolean;
  target?: { tagName?: string; isContentEditable?: boolean } | null;
}

/** The keys the game answers to, so the list on screen and the behaviour cannot drift apart. */
export const KEY_LIST: { keys: string; does: string }[] = [
  { keys: "← A", does: "Skip this card" },
  { keys: "→ D Enter", does: "Play: send your pick or drawing" },
  { keys: "1-8", does: "Pick that word" },
  { keys: "Space", does: "Send the drawing" },
  { keys: "Z", does: "Undo a stroke" },
  { keys: "E", does: "Eraser on or off" },
  { keys: "B", does: "Bold or fine pen" },
  { keys: "C [ ]", does: "Next or previous colour" },
  { keys: "Esc", does: "Back or close" },
  { keys: "?", does: "This list" },
];

const TYPING = new Set(["INPUT", "TEXTAREA", "SELECT"]);
const PRESSABLE = new Set(["BUTTON", "A"]);

/** Maps one key press to a game action, or null when the game should leave it alone. */
export function keyAction(e: KeyLike, mode: KeyMode): KeyAction | null {
  const tag = e.target?.tagName?.toUpperCase();
  if (e.repeat || e.altKey || e.target?.isContentEditable || (tag && TYPING.has(tag))) return null;
  if (e.ctrlKey || e.metaKey) return e.ctrlKey && !e.metaKey && mode === "draw" && e.key.toLowerCase() === "z" ? { type: "undo" } : null;
  const k = e.key.length === 1 ? e.key.toLowerCase() : e.key;
  if (k === "Escape") return { type: "back" };
  if (k === "?") return { type: "help" };
  if (mode === "none") return null;
  // On a focused button Enter and Space already press it; answering too would act twice.
  if ((k === "Enter" || k === " ") && tag && PRESSABLE.has(tag)) return null;
  if (k === "ArrowLeft" || k === "a") return { type: "skip" };
  if (k === "ArrowRight" || k === "d" || k === "Enter") return { type: "play" };
  if (mode === "words" && /^[1-8]$/.test(k)) return { type: "pick", n: Number(k) };
  if (mode === "draw") {
    if (k === " ") return { type: "send" };
    if (k === "z") return { type: "undo" };
    if (k === "e") return { type: "eraser" };
    if (k === "b") return { type: "bold" };
    if (k === "c" || k === "]") return { type: "colour", dir: 1 };
    if (k === "[") return { type: "colour", dir: -1 };
  }
  return null;
}

/** Listens for the game's keys. The handler returns true when it acted, and only then is the browser's own action stopped. */
export function useKeys(mode: KeyMode, handler: (a: KeyAction) => boolean | void) {
  const latest = useRef(handler);
  latest.current = handler;
  useEffect(() => {
    const on = (e: KeyboardEvent) => {
      const a = keyAction(e as KeyLike, mode);
      if (a && latest.current(a)) e.preventDefault();
    };
    addEventListener("keydown", on);
    return () => removeEventListener("keydown", on);
  }, [mode]);
}
