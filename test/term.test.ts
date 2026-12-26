import { expect, test } from "bun:test";

import { decodeKey, frameBytes, splitKeys } from "../src/ui/term";

test("a chunk holding several keypresses splits into one key each", () => {
  // stdin delivers batched reads when keys are typed fast, pasted, or piped in.
  // Treating a chunk as a single key silently drops every key but the chunk.
  expect(splitKeys("jjq")).toEqual(["j", "j", "q"]);
});

test("escape sequences inside a chunk stay intact", () => {
  expect(splitKeys("\x1b[Aj\x1b[B")).toEqual(["up", "j", "down"]);
});

test("a chunk mixing text and named keys decodes each part", () => {
  expect(splitKeys("ab q\r")).toEqual(["a", "b", "space", "q", "enter"]);
});

test("a lone escape at the end of a chunk is still an escape", () => {
  expect(splitKeys("j\x1b")).toEqual(["j", "escape"]);
});

test("an empty chunk yields no keys", () => {
  expect(splitKeys("")).toEqual([]);
});

test("arrow key escape sequences decode to names", () => {
  expect(decodeKey("\x1b[A")).toBe("up");
  expect(decodeKey("\x1b[B")).toBe("down");
});

test("enter decodes the same from both line endings", () => {
  expect(decodeKey("\r")).toBe("enter");
  expect(decodeKey("\n")).toBe("enter");
});

test("a bare escape is distinct from an escape sequence", () => {
  expect(decodeKey("\x1b")).toBe("escape");
});

test("space decodes to a name so it is not mistaken for typed text", () => {
  expect(decodeKey(" ")).toBe("space");
});

test("backspace decodes the same from both conventions", () => {
  expect(decodeKey("\x7f")).toBe("backspace");
  expect(decodeKey("\b")).toBe("backspace");
});

test("ctrl-c is surfaced so the app can restore the terminal before exiting", () => {
  expect(decodeKey("\x03")).toBe("ctrl-c");
});

test("ordinary characters pass through unchanged", () => {
  expect(decodeKey("j")).toBe("j");
  expect(decodeKey("J")).toBe("J");
  expect(decodeKey("7")).toBe("7");
});

test("every line is erased before it is redrawn, so no old text shows through", () => {
  const bytes = frameBytes("one\ntwo", 24);
  expect(bytes).toContain("\x1b[2Kone");
  expect(bytes).toContain("\x1b[2Ktwo");
  expect(bytes).toContain("\x1b[J");
});

test("a frame that fills the window does not emit the line break that would scroll it", () => {
  expect(frameBytes("one\ntwo", 2)).not.toMatch(/two\r\n/);
});
