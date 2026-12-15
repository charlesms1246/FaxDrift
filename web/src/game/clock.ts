/** How long a player sees for one turn. The contract's own window stays longer, so a page still has time to land. */
export const PLAYER_SECS = 45;
/** Kept back from a real deadline for the page to reach the chain. */
const LANDING_MS = 20_000;
/** A player who arrives late still gets a moment, if the deadline has one to give. */
const LAST_CHANCE_MS = 10_000;

/** When each turn was first shown, so leaving a card and coming back does not restart its clock. */
const shown = new Map<string, number>();

export function clockEnd(key: string, deadline: number, now = Date.now()) {
  const start = shown.get(key) ?? now;
  shown.set(key, start);
  return Math.min(start + PLAYER_SECS * 1000, Math.max(deadline - LANDING_MS, Math.min(start + LAST_CHANCE_MS, deadline)));
}

export const forgetClock = (key: string) => { shown.delete(key); };
