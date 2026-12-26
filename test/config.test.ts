import { expect, test } from "bun:test";
import { chmod, lstat, mkdtemp, readdir, readFile, stat, symlink, writeFile, mkdir, utimes } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import {
  backupPath,
  listBackups,
  pruneBackups,
  readShaderPaths,
  spliceShaderLines,
  writeConfigAtomic,
} from "../src/config";

const FIXTURE = await Bun.file("test/fixtures/config.ghostty").text();

const activeLines = (text: string) =>
  text.split(/\r?\n/).filter((l) => /^\s*custom-shader\s*=/.test(l));

const withoutShaderLines = (text: string) =>
  text
    .split(/\r?\n/)
    .filter((l) => !/^\s*custom-shader\s*=/.test(l))
    .join("\n");

test("reads the active shader paths out of a real hand-maintained config", () => {
  // The fixture is a frozen snapshot of a real config, deliberately not regenerated:
  // a fixture that tracks a live file makes this suite flaky.
  expect(readShaderPaths(FIXTURE)).toEqual(["shaders/ghostty/cursor_warp.glsl"]);
});

test("reads several shader paths in file order", () => {
  const input = "custom-shader = first.glsl\ncustom-shader = second.glsl\ncustom-shader = third.glsl\n";
  expect(readShaderPaths(input)).toEqual(["first.glsl", "second.glsl", "third.glsl"]);
});

test("custom-shader-animation is not a shader path", () => {
  expect(readShaderPaths("custom-shader-animation = true\n")).toEqual([]);
});

test("everything except the shader lines survives byte-identical", () => {
  const out = spliceShaderLines(FIXTURE, ["shaders/ghostty/crt.glsl"]);
  expect(withoutShaderLines(out)).toBe(withoutShaderLines(FIXTURE));
});

test("the real config keeps its comments, sections and other keys", () => {
  const out = spliceShaderLines(FIXTURE, []);
  expect(out).toContain("# THEME & GLASSMORPHISM");
  expect(out).toContain("# AGENT WORKSPACE KEYBINDINGS (Splits, Zoom & Fast Tab Hopping)");
  expect(out).toContain("custom-shader-animation = true");
  expect(out).toContain("background = #0f111a");
  expect(out).toContain("keybind = ctrl+shift+r=reload_config");
});

test("writes paths in stack order", () => {
  const out = spliceShaderLines(FIXTURE, ["shaders/ghostty/a.glsl", "shaders/ghostty/b.glsl"]);
  expect(readShaderPaths(out)).toEqual(["shaders/ghostty/a.glsl", "shaders/ghostty/b.glsl"]);
});

test("an empty stack removes every shader line", () => {
  const out = spliceShaderLines(FIXTURE, []);
  expect(readShaderPaths(out)).toEqual([]);
  expect(activeLines(out)).toEqual([]);
  expect(out).toContain("custom-shader-animation = true");
});

test("scattered shader lines collapse to the first one's position", () => {
  const input = "custom-shader = a.glsl\nfont-size = 12\nbackground = #000\ncustom-shader = b.glsl\n";
  const out = spliceShaderLines(input, ["x.glsl", "y.glsl"]);
  expect(out).toBe("custom-shader = x.glsl\ncustom-shader = y.glsl\nfont-size = 12\nbackground = #000\n");
});

test("a commented-out shader line is neither read nor removed", () => {
  const input = "# custom-shader = parked.glsl\ncustom-shader = live.glsl\n";
  expect(readShaderPaths(input)).toEqual(["live.glsl"]);
  expect(spliceShaderLines(input, [])).toBe("# custom-shader = parked.glsl\n");
});

test("an indented shader line is still active", () => {
  expect(readShaderPaths("  custom-shader = indented.glsl\n")).toEqual(["indented.glsl"]);
});

test("whitespace around the equals sign is tolerated when reading", () => {
  expect(readShaderPaths("custom-shader=tight.glsl\ncustom-shader   =   loose.glsl\n")).toEqual([
    "tight.glsl",
    "loose.glsl",
  ]);
});

test("a config with no shader lines gets them appended", () => {
  expect(spliceShaderLines("font-size = 12\n", ["a.glsl"])).toBe(
    "font-size = 12\ncustom-shader = a.glsl\n",
  );
});

test("appending goes above trailing blank lines, which stay trailing", () => {
  expect(spliceShaderLines("font-size = 12\n\n", ["a.glsl"])).toBe(
    "font-size = 12\ncustom-shader = a.glsl\n\n",
  );
});

test("clearing the stack and restoring it is byte-identical", () => {
  // Live mode performs this cycle on every toggle. If it is not an identity, the
  // user's config accumulates drift just from using the tool.
  const stack = readShaderPaths(FIXTURE);
  const cleared = spliceShaderLines(FIXTURE, []);
  expect(spliceShaderLines(cleared, stack)).toBe(FIXTURE);
});

test("replacing a stack with itself is byte-identical", () => {
  expect(spliceShaderLines(FIXTURE, readShaderPaths(FIXTURE))).toBe(FIXTURE);
});

test("repeated clear and restore cycles do not accumulate blank lines", () => {
  let text = FIXTURE;
  const stack = readShaderPaths(FIXTURE);
  for (let i = 0; i < 5; i++) {
    text = spliceShaderLines(text, []);
    text = spliceShaderLines(text, stack);
  }
  expect(text).toBe(FIXTURE);
});

test("a file with no trailing newline keeps none", () => {
  const out = spliceShaderLines("font-size = 12", ["a.glsl"]);
  expect(out.endsWith("custom-shader = a.glsl")).toBe(true);
  expect(out.endsWith("\n")).toBe(false);
});

test("a file with a trailing newline keeps exactly one", () => {
  const out = spliceShaderLines("custom-shader = a.glsl\n", ["b.glsl"]);
  expect(out).toBe("custom-shader = b.glsl\n");
});

test("CRLF line endings round-trip", () => {
  const out = spliceShaderLines("font-size = 12\r\ncustom-shader = a.glsl\r\n", ["b.glsl"]);
  expect(out).toBe("font-size = 12\r\ncustom-shader = b.glsl\r\n");
});

test("an empty stack on a config with nothing to remove is unchanged", () => {
  expect(spliceShaderLines("font-size = 12\n", [])).toBe("font-size = 12\n");
});

test("writeConfigAtomic replaces the file and leaves no temp file behind", async () => {
  const dir = await mkdtemp(join(tmpdir(), "ghostfx-w-"));
  const target = join(dir, "config.ghostty");
  await writeFile(target, "original\n");

  await writeConfigAtomic(target, "replaced\n");

  expect(await readFile(target, "utf8")).toBe("replaced\n");
  expect(await readdir(dir)).toEqual(["config.ghostty"]);
});

test("backupPath is filesystem-safe and sorts chronologically", () => {
  const a = backupPath("/state", "/home/u/.config/ghostty/config.ghostty", new Date("2026-12-25T19:46:01Z"));
  const b = backupPath("/state", "/home/u/.config/ghostty/config.ghostty", new Date("2026-12-25T20:10:00Z"));
  expect(a).not.toContain(":");
  expect([b, a].sort()).toEqual([a, b]);
});

test("backups of different configs never collide", () => {
  const when = new Date("2026-12-25T19:46:01Z");
  const real = backupPath("/state", "/home/u/.config/ghostty/config.ghostty", when);
  const other = backupPath("/state", "/tmp/sandbox/config.ghostty", when);
  expect(real).not.toBe(other);
});

test("listBackups only returns backups of the config it is asked about", async () => {
  // Otherwise --revert could restore a backup taken from a completely different
  // config file over the real one.
  const dir = await mkdtemp(join(tmpdir(), "ghostfx-iso-"));
  const mine = "/home/u/.config/ghostty/config.ghostty";
  const theirs = "/tmp/sandbox/config.ghostty";
  await writeFile(backupPath(dir, mine, new Date("2026-12-20T00:00:00Z")), "mine");
  await writeFile(backupPath(dir, theirs, new Date("2026-12-21T00:00:00Z")), "theirs");

  const found = await listBackups(dir, mine);
  expect(found).toHaveLength(1);
  expect(await Bun.file(found[0]!).text()).toBe("mine");
});

test("pruneBackups only counts backups of the config it is pruning", async () => {
  const dir = await mkdtemp(join(tmpdir(), "ghostfx-iso2-"));
  const mine = "/home/u/.config/ghostty/config.ghostty";
  const theirs = "/tmp/sandbox/config.ghostty";
  for (const d of ["2026-12-20", "2026-12-21", "2026-12-22"]) {
    await writeFile(backupPath(dir, mine, new Date(`${d}T00:00:00Z`)), "mine");
  }
  await writeFile(backupPath(dir, theirs, new Date("2026-12-19T00:00:00Z")), "theirs");

  await pruneBackups(dir, mine, 1);

  expect(await listBackups(dir, mine)).toHaveLength(1);
  expect(await listBackups(dir, theirs)).toHaveLength(1);
});

test("pruneBackups keeps only the newest N", async () => {
  const dir = await mkdtemp(join(tmpdir(), "ghostfx-b-"));
  await mkdir(dir, { recursive: true });
  const cfg = "/home/u/.config/ghostty/config.ghostty";
  for (const d of ["2026-12-20", "2026-12-21", "2026-12-22"]) {
    await writeFile(backupPath(dir, cfg, new Date(`${d}T00:00:00Z`)), "x");
  }

  await pruneBackups(dir, cfg, 2);

  const kept = await listBackups(dir, cfg);
  expect(kept).toHaveLength(2);
  expect(await Bun.file(kept[0]!).text()).toBe("x");
});

test("pruneBackups ignores unrelated files in the state directory", async () => {
  const dir = await mkdtemp(join(tmpdir(), "ghostfx-b2-"));
  const cfg = "/home/u/.config/ghostty/config.ghostty";
  await writeFile(join(dir, "presets.json"), "{}");
  await writeFile(backupPath(dir, cfg, new Date("2026-12-20T00:00:00Z")), "x");

  await pruneBackups(dir, cfg, 0);

  expect(await readdir(dir)).toEqual(["presets.json"]);
});

test("writing through a symlinked config updates the target and keeps the link", async () => {
  // The usual dotfiles setup. A bare rename would replace the link with a file.
  const dir = await mkdtemp(join(tmpdir(), "ghostfx-link-"));
  const real = join(dir, "dotfiles.ghostty");
  const link = join(dir, "config.ghostty");
  await writeFile(real, "old\n");
  await symlink(real, link);
  await writeConfigAtomic(link, "new\n");
  expect((await lstat(link)).isSymbolicLink()).toBe(true);
  expect(await readFile(real, "utf8")).toBe("new\n");
});

test("writing keeps the file's permissions", async () => {
  const file = join(await mkdtemp(join(tmpdir(), "ghostfx-mode-")), "config.ghostty");
  await writeFile(file, "old\n");
  await chmod(file, 0o600);
  await writeConfigAtomic(file, "new\n");
  expect((await stat(file)).mode & 0o777).toBe(0o600);
});
