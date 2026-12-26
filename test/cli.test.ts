import { expect, test } from "bun:test";
import { mkdtemp, mkdir, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

const CLI = join(import.meta.dir, "..", "src", "cli.ts");

async function sandbox(configBody: string, shaderNames: string[] = []) {
  const configDir = await mkdtemp(join(tmpdir(), "ghostfx-cli-"));
  const shaderDir = join(configDir, "shaders", "ghostty");
  await mkdir(shaderDir, { recursive: true });
  const configPath = join(configDir, "config.ghostty");
  await writeFile(configPath, configBody);
  for (const name of shaderNames) {
    await writeFile(
      join(shaderDir, `${name}.glsl`),
      `void mainImage(out vec4 c, in vec2 p){ iCurrentCursor; c = vec4(1); }\n`.padEnd(400, "/"),
    );
  }
  // Always isolated: a test that omits --state backs up into the real
  // ~/.local/state/ghostfx, polluting the user's machine from a test run.
  const stateDir = join(configDir, "state");
  return { configDir, shaderDir, configPath, stateDir };
}

async function run(args: string[], env: Record<string, string> = {}) {
  const proc = Bun.spawn(["bun", CLI, ...args], {
    stdout: "pipe",
    stderr: "pipe",
    // No session bus: a test run must not reload the terminal it is running in.
    env: { ...process.env, DBUS_SESSION_BUS_ADDRESS: "unix:path=/nonexistent", ...env },
  });
  const [stdout, stderr] = await Promise.all([
    new Response(proc.stdout).text(),
    new Response(proc.stderr).text(),
  ]);
  return { code: await proc.exited, stdout, stderr };
}

test("--list prints the active stack non-interactively", async () => {
  const { configDir, shaderDir, configPath, stateDir } = await sandbox(
    "font-size = 12\ncustom-shader = shaders/ghostty/a.glsl\n",
    ["a", "b"],
  );
  const r = await run(["--list", "--config", configPath, "--shaders", shaderDir]);
  expect(r.code).toBe(0);
  expect(r.stdout).toContain("a.glsl");
  expect(configDir).toBeTruthy();
});

test("--list marks which shaders are in the stack and which are not", async () => {
  const { shaderDir, configPath, stateDir } = await sandbox(
    "custom-shader = shaders/ghostty/a.glsl\n",
    ["a", "b"],
  );
  const r = await run(["--list", "--config", configPath, "--shaders", shaderDir]);
  expect(r.stdout).toMatch(/a\b/);
  expect(r.stdout).toMatch(/b\b/);
});

test("a missing config file exits non-zero naming the path it looked for", async () => {
  const r = await run(["--list", "--config", "/nonexistent/dir/config.ghostty"]);
  expect(r.code).not.toBe(0);
  expect(r.stderr).toContain("/nonexistent/dir/config.ghostty");
});

test("--preset with an unknown name exits non-zero and names the preset", async () => {
  const { shaderDir, configPath, stateDir } = await sandbox("font-size = 12\n", ["a"]);
  const presets = join(await mkdtemp(join(tmpdir(), "ghostfx-pp-")), "presets.json");
  await writeFile(presets, JSON.stringify({ presets: { focus: [] } }));
  const r = await run([
    "--preset", "nope",
    "--config", configPath,
    "--shaders", shaderDir,
    "--presets", presets,
    "--state", stateDir,
  ]);
  expect(r.code).not.toBe(0);
  expect(r.stderr).toContain("nope");
});

test("--preset applies the named stack to the config", async () => {
  const { shaderDir, configPath, stateDir } = await sandbox("font-size = 12\n", ["a", "b"]);
  const presets = join(await mkdtemp(join(tmpdir(), "ghostfx-pp-")), "presets.json");
  await writeFile(
    presets,
    JSON.stringify({ presets: { loud: ["shaders/ghostty/b.glsl", "shaders/ghostty/a.glsl"] } }),
  );

  const r = await run([
    "--preset", "loud",
    "--config", configPath,
    "--shaders", shaderDir,
    "--presets", presets,
    "--state", stateDir,
  ]);

  expect(r.code).toBe(0);
  const written = await Bun.file(configPath).text();
  expect(written).toContain("custom-shader = shaders/ghostty/b.glsl");
  expect(written).toContain("font-size = 12");
  expect(written.indexOf("b.glsl")).toBeLessThan(written.indexOf("a.glsl"));
});

test("--preset leaves the rest of the config untouched", async () => {
  const body = "# a comment\n\nfont-size = 12\ncustom-shader-animation = true\n";
  const { shaderDir, configPath, stateDir } = await sandbox(body, ["a"]);
  const presets = join(await mkdtemp(join(tmpdir(), "ghostfx-pp-")), "presets.json");
  await writeFile(presets, JSON.stringify({ presets: { one: ["shaders/ghostty/a.glsl"] } }));

  await run([
    "--preset", "one",
    "--config", configPath,
    "--shaders", shaderDir,
    "--presets", presets,
    "--state", stateDir,
  ]);

  const written = await Bun.file(configPath).text();
  expect(written).toContain("# a comment");
  expect(written).toContain("custom-shader-animation = true");
  expect(written).toContain("font-size = 12");
});

test("--clear removes every shader line non-interactively", async () => {
  const { shaderDir, configPath, stateDir } = await sandbox(
    "font-size = 12\ncustom-shader = shaders/ghostty/a.glsl\n",
    ["a"],
  );
  const r = await run(["--clear", "--config", configPath, "--shaders", shaderDir, "--state", stateDir]);
  expect(r.code).toBe(0);
  const written = await Bun.file(configPath).text();
  expect(written).not.toMatch(/^custom-shader = /m);
  expect(written).toContain("font-size = 12");
});

test("a write makes a backup first", async () => {
  const { shaderDir, configPath, stateDir } = await sandbox(
    "font-size = 12\ncustom-shader = shaders/ghostty/a.glsl\n",
    ["a"],
  );
  await run(["--clear", "--config", configPath, "--shaders", shaderDir, "--state", stateDir]);

  const backups = await Array.fromAsync(new Bun.Glob("config.ghostty.*").scan({ cwd: stateDir }));
  expect(backups.length).toBe(1);
  expect(await Bun.file(join(stateDir, backups[0]!)).text()).toContain(
    "custom-shader = shaders/ghostty/a.glsl",
  );
});

test("shader paths are written relative to the config file, not the shader dir's grandparent", async () => {
  // Ghostty resolves a relative custom-shader path against the directory holding
  // the config. Deriving it from the shader directory's layout breaks the moment
  // --shaders points somewhere other than <config dir>/shaders/ghostty.
  const configDir = await mkdtemp(join(tmpdir(), "ghostfx-rel-"));
  const shaderDir = join(configDir, "myshaders");
  await mkdir(shaderDir, { recursive: true });
  const configPath = join(configDir, "config.ghostty");
  await writeFile(configPath, "font-size = 12\n");
  await writeFile(
    join(shaderDir, "a.glsl"),
    `void mainImage(out vec4 c, in vec2 p){ iCurrentCursor; c = vec4(1); }\n`.padEnd(400, "/"),
  );

  const r = await run(["--list", "--config", configPath, "--shaders", shaderDir]);

  expect(r.code).toBe(0);
  // Relative to the config's own directory, not the shader dir's grandparent,
  // which would prefix the config directory's own name.
  expect(r.stdout).toMatch(/\s myshaders\/a\.glsl$/m);
  const presets = join(configDir, "presets.json");
  await writeFile(presets, JSON.stringify({ presets: { one: ["myshaders/a.glsl"] } }));
  await run([
    "--preset", "one",
    "--config", configPath,
    "--shaders", shaderDir,
    "--presets", presets,
    "--state", join(configDir, "state"),
  ]);
  expect(await Bun.file(configPath).text()).toContain("custom-shader = myshaders/a.glsl");
});

test("a shader dir outside the config tree still resolves to a usable path", async () => {
  const configDir = await mkdtemp(join(tmpdir(), "ghostfx-out-"));
  const shaderDir = await mkdtemp(join(tmpdir(), "ghostfx-sh-"));
  const configPath = join(configDir, "config.ghostty");
  await writeFile(configPath, "font-size = 12\n");
  await writeFile(
    join(shaderDir, "b.glsl"),
    `void mainImage(out vec4 c, in vec2 p){ c = vec4(1); }\n`.padEnd(400, "/"),
  );

  const r = await run(["--list", "--config", configPath, "--shaders", shaderDir]);
  expect(r.code).toBe(0);
  // Relative from the config dir means ../<dir>/b.glsl — which Ghostty accepts.
  expect(r.stdout).toMatch(/\.\.\/.*b\.glsl/);
});

test("--list survives its output being piped into head", async () => {
  // `ghostfx --list | head` closes stdout early. An unhandled EPIPE turns an
  // ordinary pipeline into a crash with a stack trace.
  const { shaderDir, configPath } = await sandbox(
    "font-size = 12\n",
    Array.from({ length: 40 }, (_, i) => `s${i}`),
  );
  const proc = Bun.spawn(
    ["sh", "-c", `bun ${CLI} --list --config ${configPath} --shaders ${shaderDir} | head -2`],
    { stdout: "pipe", stderr: "pipe" },
  );
  const stderr = await new Response(proc.stderr).text();
  await proc.exited;
  expect(stderr).not.toMatch(/EPIPE/);
});

test("--help explains the ordering rule, which is the one surprising thing", async () => {
  const r = await run(["--help"]);
  expect(r.code).toBe(0);
  expect(r.stdout).toMatch(/outermost|last/i);
});

test("--version prints a version", async () => {
  const r = await run(["--version"]);
  expect(r.code).toBe(0);
  expect(r.stdout).toMatch(/\d+\.\d+\.\d+/);
});

test("an unknown flag exits non-zero rather than silently opening the TUI", async () => {
  const r = await run(["--wat"]);
  expect(r.code).not.toBe(0);
  expect(r.stderr).toContain("--wat");
});

test("an empty shader directory reports where to get shaders", async () => {
  const { shaderDir, configPath, stateDir } = await sandbox("font-size = 12\n", []);
  const r = await run(["--list", "--config", configPath, "--shaders", shaderDir]);
  expect(r.stdout + r.stderr).toMatch(/no shaders/i);
});

test("re-applying the current stack does not spend a backup", async () => {
  const { shaderDir, configPath, stateDir } = await sandbox("font-size = 12\n");
  const r = await run(["--clear", "--config", configPath, "--shaders", shaderDir, "--state", stateDir]);
  expect(r.code).toBe(0);
  expect(await Bun.file(configPath).text()).toBe("font-size = 12\n");
  const backups = await Array.fromAsync(new Bun.Glob("**/config.ghostty.*").scan({ cwd: join(stateDir, "..") }));
  expect(backups).toEqual([]);
});

test("presets can be saved, renamed, listed and deleted from the command line", async () => {
  const { configDir, shaderDir, configPath } = await sandbox(
    "custom-shader = shaders/ghostty/a.glsl\n",
    ["a"],
  );
  const presets = join(configDir, "presets.json");
  const at = ["--config", configPath, "--shaders", shaderDir, "--presets", presets];

  expect((await run(["--save-preset", "one", ...at])).code).toBe(0);
  expect((await run(["--rename-preset", "one", "two", ...at])).code).toBe(0);
  expect((await run(["--list", ...at])).stdout).toMatch(/presets:\n  two \(1\)/);
  expect((await run(["--delete-preset", "two", ...at])).code).toBe(0);
  expect(await Bun.file(presets).json()).toEqual({ presets: {} });

  const again = await run(["--delete-preset", "two", ...at]);
  expect(again.code).toBe(1);
  expect(again.stderr).toContain("two");
});

test("a preset name that is an object builtin is just an unknown preset", async () => {
  const { configDir, shaderDir, configPath, stateDir } = await sandbox("font-size = 12\n");
  const r = await run([
    "--preset", "constructor",
    "--config", configPath, "--shaders", shaderDir, "--state", stateDir,
    "--presets", join(configDir, "none.json"),
  ]);
  expect(r.code).toBe(1);
  expect(r.stderr).toMatch(/no preset named/);
});
