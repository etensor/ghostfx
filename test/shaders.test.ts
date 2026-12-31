import { expect, test } from "bun:test";
import { mkdtemp, symlink, writeFile, mkdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { classifySource, listShaders, missingShader } from "../src/shaders";

const body = (extra = "") => `void mainImage(out vec4 c, in vec2 p){ ${extra} c = vec4(1); }\n`.padEnd(400, "/");

test("cursor shaders are detected by their cursor uniforms", () => {
  expect(classifySource(body("iCurrentCursor;"), 400)).toBe("cursor");
  expect(classifySource(body("iTimeCursorChange;"), 400)).toBe("cursor");
  expect(classifySource(body("iPreviousCursor;"), 400)).toBe("cursor");
});

test("shaders without cursor uniforms are screen effects", () => {
  expect(classifySource(body(), 400)).toBe("screen");
});

test("a comment settles it for a backdrop that merely reacts to the cursor", () => {
  expect(classifySource(`// ghostfx: screen\n${body("iCurrentCursor;")}`, 400)).toBe("screen");
});

test("an HTTP error body saved as .glsl is broken, not a screen effect", () => {
  expect(classifySource("404: Not Found\n", 14)).toBe("broken");
});

test("an HTML error page saved as .glsl is broken", () => {
  expect(classifySource("<!DOCTYPE html>\n<html>\n".padEnd(400, " "), 400)).toBe("broken");
});

test("a file with no mainImage entry point is broken", () => {
  expect(classifySource("// just a comment\n".repeat(40), 680)).toBe("broken");
});

test("a tiny file is broken regardless of content", () => {
  expect(classifySource("void mainImage(){}", 18)).toBe("broken");
});

async function fixtureDir(files: Record<string, string>) {
  const root = await mkdtemp(join(tmpdir(), "ghostfx-"));
  const shaderDir = join(root, "shaders", "ghostty");
  await mkdir(shaderDir, { recursive: true });
  for (const [name, content] of Object.entries(files)) {
    await writeFile(join(shaderDir, name), content);
  }
  return { configDir: root, shaderDir };
}

test("a filename containing a space keeps its space in relPath", async () => {
  const { configDir, shaderDir } = await fixtureDir({ "my shader.glsl": body() });
  const shaders = await listShaders(shaderDir, configDir);
  expect(shaders).toHaveLength(1);
  expect(shaders[0]!.relPath).toBe("shaders/ghostty/my shader.glsl");
  expect(shaders[0]!.name).toBe("my shader");
});

test("a missing shader directory yields an empty list rather than throwing", async () => {
  expect(await listShaders("/nonexistent/shaders", "/nonexistent")).toEqual([]);
});

test("non-glsl files in the shader directory are ignored", async () => {
  const { configDir, shaderDir } = await fixtureDir({
    "real.glsl": body(),
    "README.md": "# not a shader",
    "LICENSE": "MIT",
  });
  const names = (await listShaders(shaderDir, configDir)).map((s) => s.name);
  expect(names).toEqual(["real"]);
});

test("shaders are listed in name order so the list is stable across runs", async () => {
  const { configDir, shaderDir } = await fixtureDir({
    "zebra.glsl": body(),
    "alpha.glsl": body(),
    "middle.glsl": body(),
  });
  const names = (await listShaders(shaderDir, configDir)).map((s) => s.name);
  expect(names).toEqual(["alpha", "middle", "zebra"]);
});

test("a stack path with no file on disk becomes a missing shader", () => {
  const shader = missingShader("shaders/ghostty/deleted.glsl", "/home/u/.config/ghostty");
  expect(shader.klass).toBe("missing");
  expect(shader.name).toBe("deleted");
  expect(shader.size).toBe(0);
  expect(shader.absPath).toBe("/home/u/.config/ghostty/shaders/ghostty/deleted.glsl");
});

test("a dangling symlink is flagged instead of taking the list down", async () => {
  const dir = await mkdtemp(join(tmpdir(), "ghostfx-dangling-"));
  await writeFile(join(dir, "good.glsl"), body());
  await symlink("/nonexistent/gone.glsl", join(dir, "gone.glsl"));
  const found = await listShaders(dir, dir);
  expect(found.map((s) => [s.name, s.klass])).toEqual([["gone", "missing"], ["good", "screen"]]);
});
