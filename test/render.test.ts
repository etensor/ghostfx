import { expect, test } from "bun:test";

import type { Shader } from "../src/shaders";
import { type AppState, render, visibleRows } from "../src/ui/render";

const strip = (s: string) => s.replace(/\x1b\[[0-9;]*[A-Za-z]/g, "");

const shader = (name: string, klass: Shader["klass"] = "cursor"): Shader => ({
  name,
  relPath: `shaders/ghostty/${name}.glsl`,
  absPath: `/home/u/.config/ghostty/shaders/ghostty/${name}.glsl`,
  size: 5000,
  klass,
});

const SHADERS = [
  shader("cursor_warp"),
  shader("cursor_blaze"),
  shader("crt", "screen"),
  shader("vhs", "screen"),
  shader("cursor_lighting", "broken"),
];

const base: AppState = {
  shaders: SHADERS,
  stack: [],
  cursor: 0,
  scroll: 0,
  live: true,
  mode: "list",
  first: null,
  input: "",
  message: null,
  home: "list",
  confirm: null,
  presets: [],
  presetCursor: 0,
  active: null,
  width: 84,
  height: 30,
  version: "1.4.0",
};

const stateWith = (over: Partial<AppState>): AppState => ({ ...base, ...over });
const frame = (over: Partial<AppState> = {}) => strip(render(stateWith(over)));

test("stack position shows as a number badge, not a generic tick", () => {
  const out = frame({ stack: ["shaders/ghostty/cursor_warp.glsl"] });
  expect(out).toMatch(/cursor_warp.*①/);
});

test("badges number by stack order, not list order", () => {
  // crt is third in the list but ticked first, so it must read ①.
  const out = frame({ stack: ["shaders/ghostty/crt.glsl", "shaders/ghostty/cursor_warp.glsl"] });
  expect(out).toMatch(/crt.*①/);
  expect(out).toMatch(/cursor_warp.*②/);
});

test("the config preview shows the exact lines that will be written, in order", () => {
  const out = frame({ stack: ["shaders/ghostty/cursor_warp.glsl", "shaders/ghostty/crt.glsl"] });
  expect(out).toContain("custom-shader = shaders/ghostty/cursor_warp.glsl");
  expect(out).toContain("custom-shader = shaders/ghostty/crt.glsl");
  expect(out.indexOf("custom-shader = shaders/ghostty/crt.glsl")).toBeGreaterThan(
    out.indexOf("custom-shader = shaders/ghostty/cursor_warp.glsl"),
  );
});

test("an empty stack previews as a removal rather than blank", () => {
  expect(frame({ stack: [] })).toMatch(/no shaders|cleared|empty/i);
});

test("live mode is visible in the header", () => {
  expect(frame({ live: true })).toContain("LIVE");
  expect(frame({ live: false })).not.toContain("LIVE");
});

test("the ghostty version is shown so the tool proves it found ghostty", () => {
  expect(frame({ version: "1.4.0" })).toContain("1.4.0");
});

test("a screen effect before a cursor effect raises the order hint", () => {
  const out = frame({ stack: ["shaders/ghostty/crt.glsl", "shaders/ghostty/cursor_warp.glsl"] });
  expect(out).toMatch(/screen effects usually go last/i);
});

test("cursor effects before screen effects raise no hint", () => {
  const out = frame({ stack: ["shaders/ghostty/cursor_warp.glsl", "shaders/ghostty/crt.glsl"] });
  expect(out).not.toMatch(/usually go last/i);
});

test("broken shaders are marked as such in the list", () => {
  expect(frame()).toMatch(/cursor_lighting.*broken/);
});

test("the stack shows its pass count, since each shader is a full-screen pass", () => {
  const out = frame({ stack: ["shaders/ghostty/crt.glsl", "shaders/ghostty/vhs.glsl"] });
  expect(out).toMatch(/2 passes/);
});

test("one shader reads as a single pass", () => {
  expect(frame({ stack: ["shaders/ghostty/crt.glsl"] })).toMatch(/1 pass\b/);
});

test("a missing shader is flagged so a broken stack has a visible cause", () => {
  const out = frame({
    shaders: [...SHADERS, shader("deleted", "missing")],
    stack: ["shaders/ghostty/deleted.glsl"],
  });
  expect(out).toMatch(/deleted.*missing/);
});

test("the selected row is marked", () => {
  expect(frame({ cursor: 1 })).toMatch(/▸\s*.*cursor_blaze/);
});

test("a message replaces the key hints when there is one to show", () => {
  expect(frame({ message: "shader is broken" })).toContain("shader is broken");
});

test("a tiny terminal renders a resize message, not a broken layout", () => {
  const out = frame({ width: 40, height: 10 });
  expect(out).toMatch(/bigger/i);
  expect(out).not.toContain("custom-shader =");
});

test("no rendered line exceeds the terminal width", () => {
  for (const width of [62, 70, 84, 120]) {
    const out = frame({ width, stack: SHADERS.map((s) => s.relPath) });
    for (const line of out.split("\n")) {
      expect(line.length).toBeLessThanOrEqual(width);
    }
  }
});

test("a long shader name is truncated rather than breaking the layout", () => {
  const long = shader("a_very_long_shader_name_that_will_not_fit_in_a_narrow_terminal");
  const out = frame({ shaders: [long], width: 62 });
  for (const line of out.split("\n")) expect(line.length).toBeLessThanOrEqual(62);
  expect(out).toContain("…");
});

test("the help overlay lists the keys and replaces the list", () => {
  const out = frame({ mode: "help" });
  expect(out).toMatch(/toggle/i);
  expect(out).toMatch(/throwaway|window/i);
  expect(out).not.toContain("custom-shader =");
});

test("save mode shows the name being typed", () => {
  expect(frame({ mode: "save", input: "showoff" })).toMatch(/showoff/);
});

test("the rendered frame never exceeds the terminal height", () => {
  for (const height of [20, 24, 30, 50]) {
    const out = frame({ height, stack: SHADERS.map((s) => s.relPath) });
    expect(out.split("\n").length).toBeLessThanOrEqual(height);
  }
});

test("visibleRows leaves room for the chrome and never goes negative", () => {
  expect(visibleRows(30)).toBeGreaterThan(0);
  expect(visibleRows(30)).toBeLessThan(30);
  expect(visibleRows(1)).toBeGreaterThanOrEqual(0);
});

test("the list scrolls so the selection stays visible in a short window", () => {
  const many = Array.from({ length: 40 }, (_, i) => shader(`shader_${String(i).padStart(2, "0")}`));
  const out = frame({ shaders: many, cursor: 38, scroll: 30, height: 24 });
  expect(out).toContain("shader_38");
  expect(out).not.toContain("shader_00");
});

test("saved presets are listed with the number key that loads them", () => {
  const out = frame({ presets: [{ name: "focus", paths: [] }, { name: "showoff", paths: [] }] });
  expect(out).toMatch(/1\s*focus/);
  expect(out).toMatch(/2\s*showoff/);
});

test("no preset row appears when none are saved", () => {
  expect(frame({ presets: [] })).not.toMatch(/presets:/i);
});

test("the badge column stays near the shader names on a wide terminal", () => {
  // A name column stretched to the full width leaves the badge marooned.
  const out = frame({ width: 140, stack: ["shaders/ghostty/cursor_warp.glsl"] });
  const row = out.split("\n").find((l) => l.includes("cursor_warp"))!;
  expect(row.indexOf("①") - row.indexOf("cursor_warp")).toBeLessThan(40);
});

test("an empty shader directory reports where to get shaders", () => {
  const out = frame({ shaders: [] });
  expect(out).toMatch(/no shaders found/i);
  expect(out).toContain("shaders/ghostty");
});

test("the footer survives every stack size and window height", () => {
  // The save prompt lives in the footer. Losing it means naming a preset blind.
  const many = Array.from({ length: 40 }, (_, i) => shader(`s${i}`));
  for (let height = 16; height <= 40; height++) {
    for (let n = 0; n <= 10; n++) {
      const stack = many.slice(0, n).map((s) => s.relPath);
      const out = frame({ shaders: many, stack, height, mode: "save", input: "my-look" });
      expect(out).toContain("my-look");
      expect(out.split("\n").length).toBeLessThanOrEqual(height);
    }
  }
});

test("the selection stays visible as a growing stack squeezes the list", () => {
  const many = Array.from({ length: 40 }, (_, i) => shader(`s${i}_`));
  const rows = visibleRows(24);
  const stack = many.slice(0, 6).map((s) => s.relPath);
  const out = frame({ shaders: many, stack, cursor: rows - 1, scroll: 0, height: 24 });
  expect(out).toContain(`▸ ○ s${rows - 1}_`);
});

const PRESETS = [
  { name: "calm", paths: [SHADERS[0]!.relPath] },
  { name: "loud", paths: [SHADERS[1]!.relPath, "shaders/ghostty/gone.glsl"] },
];

test("the preset manager shows what the selected preset contains, flagging lost files", () => {
  const out = frame({ mode: "presets", home: "presets", presets: PRESETS, presetCursor: 1 });
  expect(out).toMatch(/▸ 2 loud/);
  expect(out).toContain("cursor_blaze.glsl");
  expect(out).toMatch(/gone\.glsl ⚠ missing/);
  expect(out).not.toContain("cursor_warp.glsl");
});

test("the loaded preset is marked, and marked again once the stack drifts from it", () => {
  const over = { mode: "presets", home: "presets", presets: PRESETS, active: "calm" } as const;
  expect(frame({ ...over, stack: PRESETS[0]!.paths })).toMatch(/calm.*loaded\n/);
  expect(frame({ ...over, stack: [] })).toMatch(/calm.*loaded, modified/);
  expect(frame({ presets: PRESETS, active: "calm", stack: [] })).toContain("calm*");
});

test("a delete question stays on top of the manager so you can see what is going", () => {
  const out = frame({
    mode: "confirm",
    home: "presets",
    presets: PRESETS,
    confirm: { question: 'delete preset "calm"?', effect: { kind: "deletePreset", name: "calm" } },
  });
  expect(out).toContain('delete preset "calm"? y/n');
  expect(out).toContain("cursor_warp.glsl");
});

test("the manager fits any window and keeps a long list's selection in view", () => {
  const presets = Array.from({ length: 30 }, (_, i) => ({ name: `p${i}_`, paths: PRESETS[1]!.paths }));
  for (let height = 16; height <= 40; height++) {
    const out = frame({ mode: "presets", home: "presets", presets, presetCursor: 29, height });
    expect(out.split("\n").length).toBeLessThanOrEqual(height);
    expect(out).toContain("p29_");
    expect(out).toContain("d delete");
  }
});

test("the save prompt offers the loaded preset's name", () => {
  expect(frame({ mode: "save", presets: PRESETS, active: "calm" })).toMatch(/calm — enter updates it/);
});

const GLOW: Shader = { ...shader("glow"), takesColour: true };

test("a coloured shader reads as one row with its colour beside the name", () => {
  const over = { shaders: [...SHADERS, GLOW], stack: [SHADERS[0]!.relPath, "shaders/ghostty/glow@green.glsl"] };
  const out = frame(over);
  expect(out).toMatch(/● glow @green +② cursor/);
  expect(out).toContain("custom-shader = shaders/ghostty/glow@green.glsl");
  expect(out).not.toContain("missing");
  const columns = out.split("\n").filter((l) => /[①②]/.test(l)).map((l) => l.search(/[①②]/));
  expect(columns[0]).toBe(columns[1]!);
});

test("the colour stays readable next to a name that has to be cut", () => {
  const long: Shader = { ...shader("a_shader_with_quite_a_long_name_here"), takesColour: true };
  const stack = [long.relPath.replace(".glsl", "@purple.glsl")];
  expect(frame({ shaders: [long], stack, width: 56 })).toMatch(/a_shader_w.*… @purple ①/);
});

test("the colour key is offered only on a shader that takes one, and fits", () => {
  const offered = frame({ shaders: [GLOW], width: 80 });
  expect(offered).toMatch(/c colour.*q quit$/);
  expect(frame()).not.toContain("c colour");
  expect(frame({ mode: "help" })).toMatch(/next colour/);
});

test("the manager says which presets come from Afterglow", () => {
  const presets = [PRESETS[0]!, { name: "daily", paths: [], from: "afterglow" as const }];
  const out = frame({ mode: "presets", home: "presets", presets });
  expect(out).toMatch(/daily.*from Afterglow/);
  expect(out).not.toMatch(/calm.*from Afterglow/);
});
