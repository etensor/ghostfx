import { expect, test } from "bun:test";

import { decodeKey } from "../src/ui/term";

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
