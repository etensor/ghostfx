import { expect, test } from "bun:test";
import { mkdtemp, readlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { listShaders } from "../src/shaders";

const ROOT = join(import.meta.dir, "..");
const BACKDROPS = ["mandelbrot", "orbitals", "sierpinski", "threebody"];
const CURSORS = ["cursor_circuit", "cursor_lock", "cursor_rain"];

test("bundled backdrops are screen effects, though they read the cursor; cursor shaders are not", async () => {
  const found = await listShaders(join(ROOT, "shaders"), ROOT);
  expect(found.map((s) => [s.name, s.klass])).toEqual([
    ...CURSORS.map((n) => [n, "cursor"]),
    ...BACKDROPS.map((n) => [n, "screen"]),
  ]);
});

// Ghostty reports a failed compile only in its log, so a broken shader looks like
// one that does nothing. The prelude mirrors what Ghostty 1.4 puts in front.
test.skipIf(!Bun.which("glslangValidator"))("the bundled shaders compile", async () => {
  const prelude = await Bun.file(join(ROOT, "test/fixtures/ghostty-prelude.glsl")).text();
  const dir = await mkdtemp(join(tmpdir(), "ghostfx-glsl-"));
  for (const name of [...CURSORS, ...BACKDROPS]) {
    const file = join(dir, `${name}.frag`);
    await writeFile(file, prelude + (await Bun.file(join(ROOT, "shaders", `${name}.glsl`)).text()));
    const proc = Bun.spawnSync(["glslangValidator", file]);
    expect(proc.stdout.toString()).not.toContain("ERROR");
    expect(proc.exitCode).toBe(0);
  }
});

test("install links the shaders, keeps files already there, and can run twice", async () => {
  const home = await mkdtemp(join(tmpdir(), "ghostfx-install-"));
  const shaders = join(home, "config/ghostty/shaders/ghostty");
  await Bun.write(join(shaders, "orbitals.glsl"), "mine");
  const env = { ...process.env, XDG_BIN_HOME: join(home, "bin"), XDG_CONFIG_HOME: join(home, "config") };
  for (let run = 0; run < 2; run++) {
    expect(Bun.spawnSync(["bash", join(ROOT, "install.sh")], { env }).exitCode).toBe(0);
  }
  expect(await readlink(join(shaders, "threebody.glsl"))).toBe(join(ROOT, "shaders/threebody.glsl"));
  expect(await Bun.file(join(shaders, "orbitals.glsl")).text()).toBe("mine");
});
