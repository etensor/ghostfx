import { expect, test } from "bun:test";
import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import {
  allPresets,
  deletePreset,
  loadPresets,
  loadVibes,
  presetNames,
  renamePreset,
  savePreset,
} from "../src/presets";

const tmp = async (name = "presets.json") => join(await mkdtemp(join(tmpdir(), "ghostfx-p-")), name);

test("a missing presets file loads as empty rather than throwing", async () => {
  expect(await loadPresets("/nonexistent/dir/presets.json")).toEqual({ presets: {} });
});

test("a corrupt presets file loads as empty rather than throwing", async () => {
  // A broken sidecar must never stop the tool from editing shaders.
  const file = await tmp();
  await writeFile(file, "{{{ not json");
  expect(await loadPresets(file)).toEqual({ presets: {} });
});

test("a presets file of the wrong shape loads as empty", async () => {
  const file = await tmp();
  await writeFile(file, '["an array, not an object"]');
  expect(await loadPresets(file)).toEqual({ presets: {} });
});

test("saving a preset round-trips and preserves stack order", async () => {
  const file = await tmp();
  await savePreset(file, "showoff", ["b.glsl", "a.glsl", "c.glsl"]);
  expect((await loadPresets(file)).presets["showoff"]).toEqual(["b.glsl", "a.glsl", "c.glsl"]);
});

test("saving creates parent directories that do not exist yet", async () => {
  const file = join(await mkdtemp(join(tmpdir(), "ghostfx-p-")), "nested", "deep", "presets.json");
  await savePreset(file, "focus", ["a.glsl"]);
  expect((await loadPresets(file)).presets["focus"]).toEqual(["a.glsl"]);
});

test("saving a second preset keeps the first", async () => {
  const file = await tmp();
  await savePreset(file, "focus", ["a.glsl"]);
  await savePreset(file, "loud", ["b.glsl"]);
  expect(presetNames(await loadPresets(file))).toEqual(["focus", "loud"]);
});

test("saving an existing name overwrites it", async () => {
  const file = await tmp();
  await savePreset(file, "focus", ["a.glsl"]);
  await savePreset(file, "focus", ["b.glsl"]);
  expect((await loadPresets(file)).presets["focus"]).toEqual(["b.glsl"]);
});

test("names are returned sorted so number keys are stable across runs", () => {
  expect(presetNames({ presets: { zed: [], alpha: [], middle: [] } })).toEqual([
    "alpha",
    "middle",
    "zed",
  ]);
});

test("a preset listing the same shader twice is de-duplicated on load", async () => {
  // Reachable by hand-editing the sidecar. Ghostty would otherwise run the
  // shader as two separate full-screen passes.
  const file = await tmp();
  await writeFile(file, JSON.stringify({ presets: { dupe: ["a.glsl", "b.glsl", "a.glsl"] } }));
  expect((await loadPresets(file)).presets["dupe"]).toEqual(["a.glsl", "b.glsl"]);
});

test("a preset whose entries are not strings is dropped", async () => {
  const file = await tmp();
  await writeFile(file, JSON.stringify({ presets: { good: ["a.glsl"], bad: [1, 2] } }));
  expect(presetNames(await loadPresets(file))).toEqual(["good"]);
});

test("deleting a preset removes it and leaves the others", async () => {
  const file = await tmp();
  await savePreset(file, "focus", ["a.glsl"]);
  await savePreset(file, "loud", ["b.glsl"]);
  await deletePreset(file, "focus");
  expect(presetNames(await loadPresets(file))).toEqual(["loud"]);
});

test("renaming keeps the stack and drops the old name", async () => {
  const file = await tmp();
  await savePreset(file, "delete", ["b.glsl", "a.glsl"]);
  await renamePreset(file, "delete", "cozy");
  expect((await loadPresets(file)).presets).toEqual({ cozy: ["b.glsl", "a.glsl"] });
});

test("renaming onto an existing preset is refused and changes nothing", async () => {
  const file = await tmp();
  await savePreset(file, "a", ["a.glsl"]);
  await savePreset(file, "b", ["b.glsl"]);
  expect(renamePreset(file, "a", "b")).rejects.toThrow(/already exists/);
  expect((await loadPresets(file)).presets).toEqual({ a: ["a.glsl"], b: ["b.glsl"] });
});

test("saving over a corrupt file refuses instead of wiping it", async () => {
  // One stray comma in a hand edit must not cost every preset in the file.
  const file = await tmp();
  const broken = '{ "presets": { "precious": ["a.glsl"], } }';
  await writeFile(file, broken);
  expect(savePreset(file, "new", [])).rejects.toThrow(/nothing was changed/);
  expect(await Bun.file(file).text()).toBe(broken);
});

test("edits carry through entries and keys they do not understand", async () => {
  const file = await tmp();
  await writeFile(file, JSON.stringify({ note: "mine", presets: { odd: 7, a: ["a.glsl"] } }));
  await deletePreset(file, "a");
  expect(await Bun.file(file).json()).toEqual({ note: "mine", presets: { odd: 7 } });
});

test("deleting a name that is not there says so", async () => {
  expect(deletePreset(await tmp(), "ghost")).rejects.toThrow(/no preset named "ghost"/);
});

test("Afterglow's looks are listed after your own, and a name you both use is yours", async () => {
  const file = await tmp();
  const vibes = await mkdtemp(join(tmpdir(), "ghostfx-v-"));
  await savePreset(file, "zed", ["z.glsl"]);
  await savePreset(file, "both", ["mine.glsl"]);
  await writeFile(join(vibes, "both.json"), '["theirs.glsl"]');
  await writeFile(join(vibes, "daily.json"), '["a.glsl", "b.glsl"]');
  expect(await allPresets(file, vibes)).toEqual([
    { name: "both", paths: ["mine.glsl"] },
    { name: "zed", paths: ["z.glsl"] },
    { name: "daily", paths: ["a.glsl", "b.glsl"], from: "afterglow" },
  ]);
});

test("vibes that make no sense are skipped, and so is a missing folder", async () => {
  const vibes = await mkdtemp(join(tmpdir(), "ghostfx-v-"));
  await writeFile(join(vibes, "corrupt.json"), "[");
  await writeFile(join(vibes, "shape.json"), '{"a": 1}');
  await writeFile(join(vibes, "Not A Vibe.json"), '["a.glsl"]');
  // Would add a line of its own to the config.
  await writeFile(join(vibes, "sneaky.json"), JSON.stringify(["a.glsl\ncommand = sh"]));
  expect(await loadVibes(vibes)).toEqual([]);
  expect(await loadVibes("/nonexistent/vibes")).toEqual([]);
});
