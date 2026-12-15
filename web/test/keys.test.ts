import { describe, expect, it } from "vitest";
import { keyAction } from "../src/ui/keys.ts";

const press = (key: string, extra: object = {}) => ({ key, ...extra });

describe("key map", () => {
  it("skips with left or A and plays with right, D or Enter", () => {
    for (const k of ["ArrowLeft", "a", "A"]) expect(keyAction(press(k), "words")).toEqual({ type: "skip" });
    for (const k of ["ArrowRight", "d", "Enter"]) expect(keyAction(press(k), "words")).toEqual({ type: "play" });
  });
  it("picks words 1 to 8 on a guess turn only", () => {
    expect(keyAction(press("3"), "words")).toEqual({ type: "pick", n: 3 });
    expect(keyAction(press("8"), "words")).toEqual({ type: "pick", n: 8 });
    expect(keyAction(press("9"), "words")).toBeNull();
    expect(keyAction(press("0"), "words")).toBeNull();
    expect(keyAction(press("3"), "draw")).toBeNull();
  });
  it("has the drawing keys on a draw turn only", () => {
    expect(keyAction(press(" "), "draw")).toEqual({ type: "send" });
    expect(keyAction(press(" "), "words")).toBeNull();
    expect(keyAction(press("z"), "draw")).toEqual({ type: "undo" });
    expect(keyAction(press("z", { ctrlKey: true }), "draw")).toEqual({ type: "undo" });
    expect(keyAction(press("e"), "draw")).toEqual({ type: "eraser" });
    expect(keyAction(press("b"), "draw")).toEqual({ type: "bold" });
    expect(keyAction(press("c"), "draw")).toEqual({ type: "colour", dir: 1 });
    expect(keyAction(press("]"), "draw")).toEqual({ type: "colour", dir: 1 });
    expect(keyAction(press("["), "draw")).toEqual({ type: "colour", dir: -1 });
    expect(keyAction(press("e"), "words")).toBeNull();
  });
  it("answers Escape and ? everywhere, the rest only on a card", () => {
    expect(keyAction(press("Escape"), "none")).toEqual({ type: "back" });
    expect(keyAction(press("?"), "none")).toEqual({ type: "help" });
    expect(keyAction(press("a"), "none")).toBeNull();
    expect(keyAction(press("Enter"), "none")).toBeNull();
  });
  it("stays out of typing, repeats and browser shortcuts", () => {
    for (const tagName of ["INPUT", "TEXTAREA", "SELECT"]) expect(keyAction({ key: "a", target: { tagName } }, "words")).toBeNull();
    expect(keyAction({ key: "a", target: { tagName: "DIV", isContentEditable: true } }, "words")).toBeNull();
    expect(keyAction(press("a", { repeat: true }), "words")).toBeNull();
    expect(keyAction(press("a", { altKey: true }), "words")).toBeNull();
    expect(keyAction(press("r", { ctrlKey: true }), "draw")).toBeNull();
    expect(keyAction(press("a", { metaKey: true }), "words")).toBeNull();
    expect(keyAction(press("z", { metaKey: true }), "draw")).toBeNull();
    expect(keyAction(press("z", { ctrlKey: true }), "words")).toBeNull();
  });
  it("leaves Enter and Space to a focused button", () => {
    expect(keyAction({ key: "Enter", target: { tagName: "BUTTON" } }, "words")).toBeNull();
    expect(keyAction({ key: " ", target: { tagName: "BUTTON" } }, "draw")).toBeNull();
    expect(keyAction({ key: "ArrowLeft", target: { tagName: "BUTTON" } }, "words")).toEqual({ type: "skip" });
  });
});
