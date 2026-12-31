import { expect, test } from "bun:test";

import { COLOUR_NAMES } from "../src/colours";
import type { Shader } from "../src/shaders";
import type { AppState } from "../src/ui/render";
import { handleKey } from "../src/ui/app";

const shader = (name: string, klass: Shader["klass"] = "cursor"): Shader => ({
  name,
  relPath: `shaders/ghostty/${name}.glsl`,
  absPath: `/abs/${name}.glsl`,
  size: 5000,
  klass,
});

// index: 0 warp, 1 blaze, 2 crt, 3 vhs, 4 broken, 5 missing
const SHADERS = [
  shader("cursor_warp"),
  shader("cursor_blaze"),
  shader("crt", "screen"),
  shader("vhs", "screen"),
  shader("cursor_lighting", "broken"),
  shader("deleted", "missing"),
];

const rel = (i: number) => SHADERS[i]!.relPath;

const base: AppState = {
  shaders: SHADERS,
  stack: [],
  cursor: 0,
  scroll: 0,
  live: true,
  mode: "list",
  input: "",
  message: null,
  home: "list",
  confirm: null,
  presets: [
    { name: "focus", paths: ["shaders/ghostty/cursor_warp.glsl"] },
    { name: "showoff", paths: ["shaders/ghostty/cursor_blaze.glsl", "shaders/ghostty/crt.glsl"] },
  ],
  presetCursor: 0,
  active: null,
  width: 84,
  height: 30,
  version: "1.4.0",
};

const stateWith = (over: Partial<AppState> = {}): AppState => ({ ...base, ...over });

test("toggling appends to the end of the stack, preserving tick order", () => {
  // Tick crt (index 2) first, then cursor_warp (index 0). Stack must be in the
  // order they were ticked, not the order they appear in the list.
  let s = stateWith({ cursor: 2 });
  s = handleKey(s, "space").state;
  s = handleKey({ ...s, cursor: 0 }, "space").state;
  expect(s.stack).toEqual([rel(2), rel(0)]);
});

test("toggling a stacked shader removes it", () => {
  const s = handleKey(stateWith({ cursor: 0, stack: [rel(0), rel(2)] }), "space");
  expect(s.state.stack).toEqual([rel(2)]);
});

test("removing from the middle renumbers the rest by position", () => {
  const s = handleKey(stateWith({ cursor: 1, stack: [rel(0), rel(1), rel(2)] }), "space");
  expect(s.state.stack).toEqual([rel(0), rel(2)]);
});

test("enter toggles the same as space", () => {
  expect(handleKey(stateWith({ cursor: 0 }), "enter").state.stack).toEqual([rel(0)]);
});

test("toggling a broken shader is refused with a message", () => {
  const s = handleKey(stateWith({ cursor: 4 }), "space");
  expect(s.state.stack).toEqual([]);
  expect(s.state.message).toMatch(/broken/i);
});

test("a missing shader can be removed from the stack but not added", () => {
  const added = handleKey(stateWith({ cursor: 5 }), "space");
  expect(added.state.stack).toEqual([]);
  expect(added.state.message).toMatch(/missing|not found/i);

  const removed = handleKey(stateWith({ cursor: 5, stack: [rel(5)] }), "space");
  expect(removed.state.stack).toEqual([]);
});

test("space emits an apply effect in live mode and none when live is off", () => {
  expect(handleKey(stateWith({ live: true }), "space").effect).toEqual({ kind: "apply" });
  expect(handleKey(stateWith({ live: false }), "space").effect).toBeNull();
});

test("a refused toggle emits no apply effect", () => {
  expect(handleKey(stateWith({ cursor: 4, live: true }), "space").effect).toBeNull();
});

test("J moves the selected stack entry later, K moves it earlier", () => {
  const stack = [rel(0), rel(1), rel(2)];
  expect(handleKey(stateWith({ cursor: 0, stack }), "J").state.stack).toEqual([
    rel(1),
    rel(0),
    rel(2),
  ]);
  expect(handleKey(stateWith({ cursor: 2, stack }), "K").state.stack).toEqual([
    rel(0),
    rel(2),
    rel(1),
  ]);
});

test("reordering at the ends is a no-op rather than wrapping", () => {
  const stack = [rel(0), rel(1)];
  expect(handleKey(stateWith({ cursor: 0, stack }), "K").state.stack).toEqual(stack);
  expect(handleKey(stateWith({ cursor: 1, stack }), "J").state.stack).toEqual(stack);
});

test("reordering a shader that is not in the stack does nothing", () => {
  expect(handleKey(stateWith({ cursor: 3, stack: [rel(0)] }), "J").state.stack).toEqual([rel(0)]);
});

test("reordering applies in live mode", () => {
  expect(handleKey(stateWith({ cursor: 0, stack: [rel(0), rel(1)] }), "J").effect).toEqual({
    kind: "apply",
  });
});

test("selection moves with both arrows and vim keys", () => {
  expect(handleKey(stateWith({ cursor: 0 }), "down").state.cursor).toBe(1);
  expect(handleKey(stateWith({ cursor: 1 }), "up").state.cursor).toBe(0);
  expect(handleKey(stateWith({ cursor: 0 }), "j").state.cursor).toBe(1);
  expect(handleKey(stateWith({ cursor: 1 }), "k").state.cursor).toBe(0);
});

test("selection clamps at both ends", () => {
  expect(handleKey(stateWith({ cursor: 0 }), "up").state.cursor).toBe(0);
  const last = SHADERS.length - 1;
  expect(handleKey(stateWith({ cursor: last }), "down").state.cursor).toBe(last);
});

test("moving the selection emits no effect and writes nothing", () => {
  expect(handleKey(stateWith({ cursor: 0 }), "down").effect).toBeNull();
});

test("scroll follows the selection off the bottom of the viewport", () => {
  const many = Array.from({ length: 40 }, (_, i) => shader(`s${i}`));
  // height 30 shows 18 rows, so selecting row 18 must scroll by one.
  const s = handleKey(stateWith({ shaders: many, cursor: 17, scroll: 0, height: 30 }), "down");
  expect(s.state.cursor).toBe(18);
  expect(s.state.scroll).toBe(1);
});

test("scroll follows the selection off the top of the viewport", () => {
  const many = Array.from({ length: 40 }, (_, i) => shader(`s${i}`));
  const s = handleKey(stateWith({ shaders: many, cursor: 10, scroll: 10, height: 30 }), "up");
  expect(s.state.cursor).toBe(9);
  expect(s.state.scroll).toBe(9);
});

test("L toggles live mode and applies immediately when switched on", () => {
  const on = handleKey(stateWith({ live: false }), "L");
  expect(on.state.live).toBe(true);
  expect(on.effect).toEqual({ kind: "apply" });

  const off = handleKey(stateWith({ live: true }), "L");
  expect(off.state.live).toBe(false);
  expect(off.effect).toBeNull();
});

test("a applies on demand", () => {
  expect(handleKey(stateWith({ live: false }), "a").effect).toEqual({ kind: "apply" });
});

test("0 clears the stack and applies", () => {
  const s = handleKey(stateWith({ stack: [rel(0), rel(2)] }), "0");
  expect(s.state.stack).toEqual([]);
  expect(s.effect).toEqual({ kind: "apply" });
});

test("w asks for a throwaway window without writing the config", () => {
  const s = handleKey(stateWith({ stack: [rel(0)] }), "w");
  expect(s.effect).toEqual({ kind: "throwaway" });
  expect(s.state.stack).toEqual([rel(0)]);
});

test("r asks for a rescan", () => {
  expect(handleKey(stateWith(), "r").effect).toEqual({ kind: "rescan" });
});

test("number keys load presets by their listed position", () => {
  const s = handleKey(stateWith(), "2");
  expect(s.state.stack).toEqual([rel(1), rel(2)]);
  expect(s.state.active).toBe("showoff");
  expect(s.effect).toEqual({ kind: "apply" });
});

test("loading a preset with live off changes the stack but writes nothing", () => {
  const s = handleKey(stateWith({ live: false }), "1");
  expect(s.state.stack).toEqual([rel(0)]);
  expect(s.effect).toBeNull();
});

test("loading a preset says how many of its shaders are gone", () => {
  const presets = [{ name: "old", paths: [rel(0), rel(5), "shaders/ghostty/never.glsl"] }];
  expect(handleKey(stateWith({ presets }), "1").state.message).toMatch(/2 of its shaders are missing/);
});

test("a number with no preset behind it reports that rather than loading nothing", () => {
  const s = handleKey(stateWith({ presets: [{ name: "focus", paths: [] }] }), "3");
  expect(s.effect).toBeNull();
  expect(s.state.message).toMatch(/no preset/i);
});

test("? opens help and any key closes it", () => {
  const open = handleKey(stateWith(), "?");
  expect(open.state.mode).toBe("help");
  expect(handleKey(open.state, "x").state.mode).toBe("list");
});

test("help does not act on keys that would otherwise toggle", () => {
  const open = handleKey(stateWith(), "?").state;
  const closed = handleKey(open, "space");
  expect(closed.state.mode).toBe("list");
  expect(closed.state.stack).toEqual([]);
});

test("q and escape quit from the list", () => {
  expect(handleKey(stateWith(), "q").effect).toEqual({ kind: "quit" });
  expect(handleKey(stateWith(), "escape").effect).toEqual({ kind: "quit" });
  expect(handleKey(stateWith(), "ctrl-c").effect).toEqual({ kind: "quit" });
});

test("s enters save mode with an empty name", () => {
  const s = handleKey(stateWith({ input: "stale" }), "s");
  expect(s.state.mode).toBe("save");
  expect(s.state.input).toBe("");
});

test("in save mode, typed characters build the name", () => {
  let s = stateWith({ mode: "save", input: "" });
  for (const ch of ["f", "o", "c", "u", "s"]) s = handleKey(s, ch).state;
  expect(s.input).toBe("focus");
  expect(s.stack).toEqual([]);
});

test("in save mode, space is a character and not a toggle", () => {
  const s = handleKey(stateWith({ mode: "save", input: "my" }), "space");
  expect(s.state.input).toBe("my ");
  expect(s.state.stack).toEqual([]);
});

test("in save mode, backspace deletes the last character", () => {
  expect(handleKey(stateWith({ mode: "save", input: "focus" }), "backspace").state.input).toBe(
    "focu",
  );
});

test("enter in save mode emits savePreset with the typed name", () => {
  const s = handleKey(stateWith({ mode: "save", input: "brand new" }), "enter");
  expect(s.effect).toEqual({ kind: "savePreset", name: "brand new" });
  expect(s.state.mode).toBe("list");
});

test("enter on an empty name does not save", () => {
  const s = handleKey(stateWith({ mode: "save", input: "" }), "enter");
  expect(s.effect).toBeNull();
  expect(s.state.mode).toBe("save");
});

test("escape leaves save mode without saving", () => {
  const s = handleKey(stateWith({ mode: "save", input: "focus" }), "escape");
  expect(s.effect).toBeNull();
  expect(s.state.mode).toBe("list");
});

test("a stale message is cleared by the next keypress", () => {
  const s = handleKey(stateWith({ message: "shader is broken", cursor: 0 }), "down");
  expect(s.state.message).toBeNull();
});

test("the reducer never mutates the state it was given", () => {
  const before = stateWith({ cursor: 0, stack: [] });
  const snapshot = structuredClone(before);
  handleKey(before, "space");
  handleKey(before, "J");
  handleKey(before, "down");
  expect(before).toEqual(snapshot);
});

test("an unknown key changes nothing", () => {
  const s = stateWith({ cursor: 1, stack: [rel(0)] });
  const out = handleKey(s, "Z");
  expect(out.state.stack).toEqual([rel(0)]);
  expect(out.state.cursor).toBe(1);
  expect(out.effect).toBeNull();
});

const inPresets = (over: Partial<AppState> = {}) =>
  stateWith({ mode: "presets", home: "presets", ...over });

const press = (start: AppState, ...keys: string[]) => {
  let step = { state: start, effect: null } as ReturnType<typeof handleKey>;
  for (const key of keys) step = handleKey(step.state, key);
  return step;
};

test("p opens the preset manager and escape leaves it without quitting", () => {
  const opened = handleKey(stateWith(), "p").state;
  expect(opened.mode).toBe("presets");
  const closed = handleKey(opened, "escape");
  expect(closed.state.mode).toBe("list");
  expect(closed.effect).toBeNull();
});

test("deleting asks first and only y goes through", () => {
  for (const key of ["d", "x", "delete"]) {
    const asked = handleKey(inPresets({ presetCursor: 1 }), key);
    expect(asked.effect).toBeNull();
    expect(asked.state.confirm?.question).toContain("showoff");
    expect(handleKey(asked.state, "y").effect).toEqual({ kind: "deletePreset", name: "showoff" });
    for (const no of ["n", "escape", "enter", "space", "d"]) {
      const answer = handleKey(asked.state, no);
      expect(answer.effect).toBeNull();
      expect(answer.state.mode).toBe("presets");
    }
  }
});

test("renaming starts from the current name and returns to the manager", () => {
  const s = press(inPresets(), "r", "2", "enter");
  expect(s.effect).toEqual({ kind: "renamePreset", from: "focus", to: "focus2" });
  expect(s.state.mode).toBe("presets");
});

test("renaming onto another preset is refused and keeps the typed text", () => {
  const s = press(inPresets(), "r", "ctrl-u", ..."showoff", "enter");
  expect(s.effect).toBeNull();
  expect(s.state.mode).toBe("rename");
  expect(s.state.input).toBe("showoff");
  expect(s.state.message).toMatch(/taken/);
});

test("e loads the preset into the editor, and s then enter saves it back", () => {
  const editing = handleKey(inPresets({ presetCursor: 1 }), "e").state;
  expect(editing.mode).toBe("list");
  expect(editing.stack).toEqual([rel(1), rel(2)]);
  const s = press(editing, "space", "s", "enter");
  expect(s.state.stack).toEqual([rel(1), rel(2), rel(0)]);
  expect(s.effect).toEqual({ kind: "savePreset", name: "showoff" });
});

test("typing the name of a different preset asks before replacing it", () => {
  const asked = press(stateWith({ active: "showoff" }), "s", ..."focus", "enter");
  expect(asked.effect).toBeNull();
  expect(asked.state.mode).toBe("confirm");
  const yes = handleKey(asked.state, "y");
  expect(yes.effect).toEqual({ kind: "savePreset", name: "focus" });
  expect(yes.state.mode).toBe("list");
});

test("u updates the selected preset after asking", () => {
  const s = press(inPresets({ stack: [rel(3)] }), "u", "y");
  expect(s.effect).toEqual({ kind: "savePreset", name: "focus" });
  expect(s.state.stack).toEqual([rel(3)]);
});

test("every manager key is harmless when there are no presets", () => {
  for (const key of ["enter", "e", "u", "r", "d", "x", "delete", "1", "up", "down"]) {
    const s = handleKey(inPresets({ presets: [] }), key);
    expect(s.effect).toBeNull();
    expect(s.state.mode).toBe("presets");
    expect(s.state.presetCursor).toBe(0);
  }
});

test("ctrl-c quits from every mode, prompts included", () => {
  for (const mode of ["list", "presets", "help", "save", "rename", "confirm"] as const) {
    expect(handleKey(stateWith({ mode }), "ctrl-c").effect).toEqual({ kind: "quit" });
  }
});

test("a name of only spaces is not a name", () => {
  expect(press(stateWith(), "s", "space", "space", "enter").effect).toBeNull();
});

const GLOW: Shader = { ...shader("glow"), takesColour: true };
const glow = (colour: string) => `shaders/ghostty/glow@${colour}.glsl`;
const withGlow = (over: Partial<AppState> = {}) => stateWith({ shaders: [...SHADERS, GLOW], cursor: 6, ...over });

test("c cycles the colour in place, applies it, and comes back to none", () => {
  let s = withGlow({ stack: [rel(2), GLOW.relPath, rel(0)] });
  const seen: string[] = [];
  do {
    const next = handleKey(s, "c");
    expect(next.effect).toEqual({ kind: "apply" });
    s = next.state;
    expect([s.stack[0], s.stack[2]]).toEqual([rel(2), rel(0)]);
    seen.push(s.stack[1]!);
  } while (s.stack[1] !== GLOW.relPath && seen.length < 50);
  expect(seen[0]).toBe(glow("yellow"));
  expect(seen).toHaveLength(COLOUR_NAMES.length + 1);
});

test("c leaves a hex colour for the start of the cycle", () => {
  expect(handleKey(withGlow({ stack: [glow("ff8800")] }), "c").state.stack).toEqual([GLOW.relPath]);
});

test("c skips colours already in the stack and files of yours with the name", () => {
  const shaders = [...SHADERS, GLOW, shader("glow@amber")];
  const s = withGlow({ shaders, stack: [GLOW.relPath, glow("yellow")] });
  expect(handleKey(s, "c").state.stack).toEqual([glow("green"), glow("yellow")]);
});

test("c explains itself on a shader without a colour, or not in the stack", () => {
  const plain = handleKey(stateWith({ stack: [rel(0)] }), "c");
  expect(plain.state.message).toMatch(/does not take a colour/);
  expect(plain.effect).toBeNull();
  const off = handleKey(withGlow(), "c");
  expect(off.state.message).toMatch(/space first/);
  expect(off.state.stack).toEqual([]);
});

test("a coloured shader is moved and removed from its own row", () => {
  const s = withGlow({ stack: [glow("green"), rel(0)] });
  expect(handleKey(s, "J").state.stack).toEqual([rel(0), glow("green")]);
  expect(handleKey(s, "space").state.stack).toEqual([rel(0)]);
});

test("a preset in a colour is not missing when its shader is there", () => {
  const presets = [{ name: "x", paths: [glow("green")] }];
  expect(handleKey(withGlow({ presets }), "1").state.message).toBe('loaded "x"');
});

test("Afterglow's looks can be loaded and copied but not changed", () => {
  const presets = [{ name: "daily", paths: [rel(0)], from: "afterglow" as const }];
  for (const key of ["u", "r", "d", "x", "delete"]) {
    const s = handleKey(inPresets({ presets }), key);
    expect(s.effect).toBeNull();
    expect(s.state.mode).toBe("presets");
    expect(s.state.message).toMatch(/Afterglow/);
  }
  expect(handleKey(inPresets({ presets }), "enter").state.stack).toEqual([rel(0)]);
  const copy = press(inPresets({ presets }), "e", "s", "enter");
  expect(copy.effect).toEqual({ kind: "savePreset", name: "daily" });
});
