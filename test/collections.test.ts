import { expect, test } from "bun:test";
import { mkdir, mkdtemp, readlink, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { parseRepo } from "../src/collections";

const ROOT = join(import.meta.dir, "..");
const SHADER = "void mainImage(out vec4 c, in vec2 p){ c = vec4(1); }\n".padEnd(200, "/");

/** Stands in for github.com: git itself rewrites the URL to a folder on disk. */
async function sandbox() {
  const root = await mkdtemp(join(tmpdir(), "ghostfx-add-"));
  const origin = join(root, "github", "etensor", "gtty-shaders");
  const config = join(root, "config", "ghostty");
  const shaders = join(config, "shaders", "ghostty");
  const env = {
    ...process.env,
    XDG_CONFIG_HOME: join(root, "config"),
    XDG_BIN_HOME: join(root, "bin"),
    GIT_CONFIG_GLOBAL: "/dev/null",
    GIT_CONFIG_COUNT: "1",
    GIT_CONFIG_KEY_0: `url.file://${join(root, "github")}/.insteadOf`,
    GIT_CONFIG_VALUE_0: "https://github.com/",
  };
  const run = (...cmd: string[]) => {
    const r = Bun.spawnSync(cmd, { env, cwd: root });
    return { code: r.exitCode, out: r.stdout.toString() + r.stderr.toString() };
  };
  const commit = async (files: Record<string, string>) => {
    for (const [name, body] of Object.entries(files)) await Bun.write(join(origin, name), body);
    run("git", "-C", origin, "add", "-A");
    run("git", "-C", origin, "-c", "user.name=t", "-c", "user.email=t@t", "commit", "-qm", "x");
  };
  await mkdir(origin, { recursive: true });
  await mkdir(shaders, { recursive: true });
  run("git", "init", "-q", origin);
  await commit({ "cursor/rain.glsl": SHADER, "backdrop/acid.glsl": SHADER, "tools/prelude.glsl": "// not a shader" });
  const add = (repo = "etensor/gtty-shaders") => run("bun", join(ROOT, "src/cli.ts"), "--add", repo);
  const home = join(config, "collections", "etensor", "gtty-shaders");
  return { root, origin, shaders, home, run, commit, add };
}

test("--add links the shaders of a repository and nothing else in it", async () => {
  const { shaders, home, add } = await sandbox();
  const r = add();
  expect(r.out).toContain("2 shaders, 2 new");
  expect(r.code).toBe(0);
  expect(await readlink(join(shaders, "rain.glsl"))).toBe(join(home, "cursor/rain.glsl"));
  expect(await Bun.file(join(shaders, "acid.glsl")).text()).toBe(SHADER);
  expect(await Bun.file(join(shaders, "prelude.glsl")).exists()).toBe(false);
});

test("adding again brings updates and new shaders", async () => {
  const { shaders, commit, add } = await sandbox();
  add();
  await commit({ "cursor/rain.glsl": `// v2\n${SHADER}`, "cursor/new.glsl": SHADER });
  expect(add().out).toContain("3 shaders, 1 new");
  expect(await Bun.file(join(shaders, "rain.glsl")).text()).toStartWith("// v2");
});

test("your own files and links stay, a link to a missing file is replaced", async () => {
  const { root, shaders, home, add } = await sandbox();
  await writeFile(join(shaders, "acid.glsl"), "mine");
  await symlink(join(root, "gone.glsl"), join(shaders, "rain.glsl"));
  const r = add();
  expect(r.out).toContain("kept your own acid");
  expect(await Bun.file(join(shaders, "acid.glsl")).text()).toBe("mine");
  expect(await readlink(join(shaders, "rain.glsl"))).toBe(join(home, "cursor/rain.glsl"));
});

test("a live link elsewhere is yours too", async () => {
  const { root, shaders, add } = await sandbox();
  await writeFile(join(root, "other.glsl"), SHADER);
  await symlink(join(root, "other.glsl"), join(shaders, "acid.glsl"));
  add();
  expect(await readlink(join(shaders, "acid.glsl"))).toBe(join(root, "other.glsl"));
});

test("links inside a repository are not followed", async () => {
  const { root, origin, shaders, commit, add } = await sandbox();
  await writeFile(join(root, "private.glsl"), SHADER);
  await symlink(join(root, "private.glsl"), join(origin, "sneaky.glsl"));
  await commit({});
  add();
  expect(await Bun.file(join(shaders, "sneaky.glsl")).exists()).toBe(false);
});

test("offline, an added collection still links", async () => {
  const { origin, shaders, add } = await sandbox();
  add();
  await rm(origin, { recursive: true });
  await rm(join(shaders, "acid.glsl"));
  const r = add();
  expect(r.code).toBe(0);
  expect(r.out).toContain("could not update");
  expect(await Bun.file(join(shaders, "acid.glsl")).exists()).toBe(true);
});

test("a repository that does not exist fails with a reason", async () => {
  const { add } = await sandbox();
  const r = add("nobody/nothing");
  expect(r.code).toBe(1);
  expect(r.out).toContain("could not download nobody/nothing");
});

test("only GitHub repositories are accepted", () => {
  expect(parseRepo("sahaj-b/cursor-shaders")).toBe("sahaj-b/cursor-shaders");
  expect(parseRepo("https://github.com/a/b.glsl.git")).toBe("a/b.glsl");
  expect(parseRepo("https://github.com/a/b/")).toBe("a/b");
  for (const bad of ["a", "a/..", "../a", "a/b/c", "--upload-pack=x/y", "https://evil.test/a/b", "a/b c", ""]) {
    expect(parseRepo(bad)).toBeNull();
  }
});

test("--add with no name suggests collections", async () => {
  const { run } = await sandbox();
  const r = run("bun", join(ROOT, "src/cli.ts"), "--add");
  expect(r.code).toBe(0);
  expect(r.out).toContain("etensor/gtty-shaders");
});

test("install.sh brings the shaders and can run twice", async () => {
  const { root, shaders, run } = await sandbox();
  for (let i = 0; i < 2; i++) expect(run("bash", join(ROOT, "install.sh")).code).toBe(0);
  expect(await readlink(join(root, "bin", "ghostfx"))).toBe(join(ROOT, "src/cli.ts"));
  expect(await Bun.file(join(shaders, "rain.glsl")).exists()).toBe(true);
});
