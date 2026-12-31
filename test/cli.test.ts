import { expect, test } from "bun:test";
import { mkdtemp, mkdir, readlink, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

const CLI = join(import.meta.dir, "..", "src", "cli.ts");
// Nothing here may read or write the real home, whatever flags a test leaves out.
const HOME = await mkdtemp(join(tmpdir(), "ghostfx-home-"));
const ENV = {
  ...process.env,
  HOME,
  XDG_CONFIG_HOME: join(HOME, ".config"),
  XDG_STATE_HOME: join(HOME, ".local", "state"),
  CLAUDE_CONFIG_DIR: undefined,
  // No session bus: a test run must not reload the terminal it is running in.
  DBUS_SESSION_BUS_ADDRESS: "unix:path=/nonexistent",
};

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
    env: { ...ENV, ...env },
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
    { stdout: "pipe", stderr: "pipe", env: ENV },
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

const TINTABLE = `// glow: a soft light around the cursor.\n#define ACCENT vec3(1.00, 0.78, 0.20) // yellow.\nvoid mainImage(out vec4 c, in vec2 p){ iCurrentCursor; c = vec4(ACCENT, 1); }\n`.padEnd(400, "/");

/** A whole config directory the way ghostfx finds it on its own, with no path flags. */
async function home(configBody = "font-size = 12\n") {
  const root = await mkdtemp(join(tmpdir(), "ghostfx-kit-"));
  const env = { HOME: root, XDG_CONFIG_HOME: join(root, "config"), XDG_STATE_HOME: join(root, "state") };
  const ghostty = join(root, "config", "ghostty");
  const shaders = join(ghostty, "shaders", "ghostty");
  const plain = (extra = "") => `void mainImage(out vec4 c, in vec2 p){ ${extra} c = vec4(1); }\n`.padEnd(400, "/");
  await Bun.write(join(ghostty, "config.ghostty"), configBody);
  await Bun.write(join(shaders, "glow.glsl"), TINTABLE);
  await Bun.write(join(shaders, "crt.glsl"), plain());
  await Bun.write(join(shaders, "cursor_rain.glsl"), plain("iCurrentCursor;"));
  await Bun.write(join(shaders, "bad.glsl"), "404: Not Found\n");
  const config = () => Bun.file(join(ghostty, "config.ghostty")).text();
  const vibe = (name: string, body: unknown) =>
    Bun.write(join(root, "config", "afterglow", "vibes", `${name}.json`), JSON.stringify(body));
  return { root, shaders, config, vibe, ghostfx: (...args: string[]) => run(args, env) };
}

test("--set replaces the stack in the order given and makes the colours it needs", async () => {
  const { shaders, config, ghostfx } = await home(
    "# mine\ncustom-shader = shaders/ghostty/cursor_rain.glsl\nfont-size = 12\n",
  );
  const r = await ghostfx("--set", "glow@green", "crt");
  expect(r.code).toBe(0);
  expect(r.stdout).toContain("1. shaders/ghostty/glow@green.glsl\n  2. shaders/ghostty/crt.glsl");
  expect(await config()).toBe(
    "# mine\ncustom-shader = shaders/ghostty/glow@green.glsl\ncustom-shader = shaders/ghostty/crt.glsl\nfont-size = 12\n",
  );
  expect(await Bun.file(join(shaders, "glow@green.glsl")).text()).toContain("#define ACCENT vec3(");

  expect((await ghostfx("--revert")).code).toBe(0);
  expect(await config()).toContain("cursor_rain.glsl");
});

test("--set with a name it cannot use writes nothing and says what it knows", async () => {
  const { shaders, config, ghostfx } = await home();
  const cases: Array<[string[], RegExp]> = [
    [["glow@green", "rain"], /no shader named "rain", did you mean cursor_rain\?/],
    [["cursor_rian"], /did you mean cursor_rain/],
    [["glow@gren"], /no colour named "gren".*yellow/],
    [["crt@green"], /crt does not take a colour/],
    [["bad"], /bad is broken/],
    [["glwo", "bad"], /glow[^]*bad is broken/],
    [[], /needs shader names/],
  ];
  for (const [names, reason] of cases) {
    const r = await ghostfx("--set", ...names);
    expect(r.code).toBe(1);
    expect(r.stderr).toMatch(reason);
  }
  expect(await config()).toBe("font-size = 12\n");
  expect(await Bun.file(join(shaders, "glow@green.glsl")).exists()).toBe(false);
});

test("a preset with a colour makes the file again when it is gone", async () => {
  const { shaders, ghostfx, config } = await home();
  await ghostfx("--set", "glow@ff8800");
  await ghostfx("--save-preset", "hot");
  await ghostfx("--clear");
  await rm(join(shaders, "glow@ff8800.glsl"));
  expect((await ghostfx("--preset", "hot")).code).toBe(0);
  expect(await Bun.file(join(shaders, "glow@ff8800.glsl")).text()).toContain("vec3(1.000, 0.533, 0.000)");

  await ghostfx("--clear");
  await rm(join(shaders, "glow@ff8800.glsl"));
  await rm(join(shaders, "glow.glsl"));
  const r = await ghostfx("--preset", "hot");
  expect(r.code).toBe(1);
  expect(r.stderr).toMatch(/no shader named glow/);
  expect(await config()).toBe("font-size = 12\n");
});

test("--list --json describes the stack, shaders, colours and presets", async () => {
  const { root, shaders, vibe, ghostfx } = await home(
    "custom-shader = shaders/ghostty/glow@green.glsl\ncustom-shader = /gone/x.glsl\n",
  );
  const linked = join(root, "config", "ghostty", "collections", "o", "r", "cursor", "spark.glsl");
  await Bun.write(linked, TINTABLE);
  await symlink(linked, join(shaders, "spark.glsl"));
  await vibe("daily", ["shaders/ghostty/crt.glsl", "shaders/ghostty/lost.glsl"]);

  // The coloured file the config names is not there yet.
  expect(JSON.parse((await ghostfx("--list", "--json")).stdout).stack[0].class).toBe("missing");
  await ghostfx("--set", "glow@green", "crt");
  await ghostfx("--save-preset", "mine");
  const out = JSON.parse((await ghostfx("--list", "--json")).stdout);

  expect(out.stack).toEqual([
    { name: "glow@green", path: "shaders/ghostty/glow@green.glsl", class: "cursor" },
    { name: "crt", path: "shaders/ghostty/crt.glsl", class: "screen" },
  ]);
  expect(out.preset).toBe("mine");
  expect(out.shaders.map((s: { name: string }) => s.name)).toEqual(["bad", "crt", "cursor_rain", "glow", "spark"]);
  expect(out.shaders[3]).toEqual({
    name: "glow",
    class: "cursor",
    about: "a soft light around the cursor.",
    collection: null,
    takesColour: true,
  });
  expect(out.shaders[4].collection).toBe("o/r");
  expect(out.colours).toContain("cursor");
  expect(out.presets).toEqual([
    { name: "mine", source: "ghostfx", shaders: ["glow@green", "crt"], missing: [] },
    { name: "daily", source: "afterglow", shaders: ["crt", "lost"], missing: ["lost"] },
  ]);
  expect(typeof out.liveReload).toBe("boolean");
});

test("--list shows a coloured shader as one row", async () => {
  const { ghostfx } = await home();
  await ghostfx("--set", "crt", "glow@green");
  const { stdout } = await ghostfx("--list");
  expect(stdout).toContain("  2. shaders/ghostty/glow@green.glsl\n");
  expect(stdout).toMatch(/^  2 cursor   shaders\/ghostty\/glow\.glsl$/m);
  expect(stdout.match(/glow/g)).toHaveLength(2);
});

test("Afterglow's looks can be applied but not changed, and yours win", async () => {
  const { root, vibe, config, ghostfx } = await home();
  await vibe("night", ["shaders/ghostty/glow@blue.glsl"]);
  await vibe("same", ["shaders/ghostty/crt.glsl"]);
  await ghostfx("--set", "cursor_rain");
  await ghostfx("--save-preset", "same");

  expect((await ghostfx("--preset", "night")).code).toBe(0);
  expect(await config()).toContain("glow@blue.glsl");
  expect((await ghostfx("--preset", "same")).code).toBe(0);
  expect(await config()).toContain("cursor_rain.glsl");
  expect((await ghostfx("--list")).stdout).toMatch(/presets:\n  same \(1\)\n  night \(1\) from Afterglow\n$/);

  for (const args of [["--delete-preset", "night"], ["--rename-preset", "night", "x"]]) {
    const r = await ghostfx(...args);
    expect(r.code).toBe(1);
    expect(r.stderr).toMatch(/Afterglow/);
  }
  expect(await Bun.file(join(root, "config", "afterglow", "vibes", "night.json")).json()).toHaveLength(1);
});

test("--install-skill links the skill once and never replaces something else", async () => {
  const { root, ghostfx } = await home();
  const at = join(root, ".claude", "skills", "ghostfx");
  expect((await ghostfx("--install-skill")).stdout).toContain(`linked ${at}`);
  expect(await readlink(at)).toBe(join(import.meta.dir, "..", "skills", "ghostfx"));
  expect((await ghostfx("--install-skill")).stdout).toContain("already linked");

  await rm(at);
  await symlink(join(root, "gone"), at);
  expect((await ghostfx("--install-skill")).code).toBe(0);

  await rm(at);
  await Bun.write(join(at, "SKILL.md"), "mine");
  const r = await ghostfx("--install-skill");
  expect(r.code).toBe(1);
  expect(r.stderr).toContain("already exists");
  expect(await Bun.file(join(at, "SKILL.md")).text()).toBe("mine");
});

test("--install-skill honours CLAUDE_CONFIG_DIR", async () => {
  const dir = await mkdtemp(join(tmpdir(), "ghostfx-claude-"));
  await run(["--install-skill"], { CLAUDE_CONFIG_DIR: dir });
  const skill = await Bun.file(join(dir, "skills", "ghostfx", "SKILL.md")).text();
  expect(skill).toMatch(/^---\nname: ghostfx\ndescription: .*pimp my terminal/);
});

test("every command the skill teaches is one ghostfx has", async () => {
  const skill = await Bun.file(join(import.meta.dir, "..", "skills", "ghostfx", "SKILL.md")).text();
  const { stdout } = await run(["--help"]);
  const flags = [...skill.matchAll(/ghostfx (--[a-z-]+)/g)].map((m) => m[1]!);
  expect(flags.length).toBeGreaterThan(4);
  for (const flag of flags) expect(stdout).toContain(flag);
});

test("without --config, the older file name works, and the newer one wins", async () => {
  const xdg = await mkdtemp(join(tmpdir(), "ghostfx-xdg-"));
  const older = join(xdg, "ghostty", "config");
  const newer = join(xdg, "ghostty", "config.ghostty");
  await mkdir(join(xdg, "ghostty"));
  const env = { XDG_CONFIG_HOME: xdg, XDG_STATE_HOME: join(xdg, "state") };

  await writeFile(older, "font-size = 12\ncustom-shader = a.glsl\n");
  expect((await run(["--clear"], env)).code).toBe(0);
  expect(await Bun.file(older).text()).toBe("font-size = 12\n");
  expect(await Bun.file(newer).exists()).toBe(false);

  await writeFile(older, "custom-shader = a.glsl\n");
  await writeFile(newer, "custom-shader = b.glsl\n");
  await run(["--clear"], env);
  expect(await Bun.file(older).text()).toBe("custom-shader = a.glsl\n");
  expect(await Bun.file(newer).text()).not.toContain("custom-shader");
});
