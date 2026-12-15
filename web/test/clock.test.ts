import { describe, expect, it } from "vitest";
import { clockEnd, forgetClock } from "../src/game/clock.ts";

describe("player clock", () => {
  it("gives 45 seconds from the first look, however far off the deadline is", () => {
    expect(clockEnd("a", 600_000, 1000)).toBe(46_000);
    expect(clockEnd("a", 600_000, 30_000)).toBe(46_000);
    forgetClock("a");
    expect(clockEnd("a", 600_000, 30_000)).toBe(75_000);
  });
  it("keeps back time for the page to land, but never runs past the real deadline", () => {
    expect(clockEnd("b", 50_000, 0)).toBe(30_000);
    expect(clockEnd("c", 25_000, 0)).toBe(10_000);
    expect(clockEnd("d", 4_000, 0)).toBe(4_000);
  });
});
