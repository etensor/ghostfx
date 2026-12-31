import { lstat, mkdir, readdir, readlink, stat, symlink, unlink } from "node:fs/promises";
import { basename, dirname, join } from "node:path";

import { classifySource } from "./shaders";

/** Collections worth starting from. Any other GitHub repository works too. */
export const SUGGESTED: ReadonlyArray<readonly [repo: string, about: string]> = [
  ["etensor/gtty-shaders", "cursor effects and backdrops, by the author of ghostfx"],
  ["sahaj-b/cursor-shaders", "cursor trails, ripples and booms"],
  ["hackrdotsh/ghostty-shaders", "CRTs, bloom, glitches and more, from many authors"],
];

export interface AddResult {
  linked: string[];
  /** Names that already belong to another file, which was left alone. */
  kept: string[];
  total: number;
  /** Set when an existing download could not be refreshed. */
  stale: boolean;
}

/** Accepts `owner/repo` or a GitHub URL. Anything else, including `..`, is null. */
export function parseRepo(input: string): string | null {
  const path = input.replace(/^https:\/\/github\.com\//, "").replace(/\/$/, "").replace(/\.git$/, "");
  return /^[A-Za-z0-9][\w-]*\/(?!\.{1,2}$)[\w.-]+$/.test(path) ? path : null;
}

async function git(args: string[]): Promise<{ ok: boolean; error: string }> {
  // Without this, a mistyped name makes git stop and ask for a GitHub password.
  const env = { ...process.env, GIT_TERMINAL_PROMPT: "0" };
  const proc = Bun.spawn(["git", ...args], { stdin: "ignore", stdout: "ignore", stderr: "pipe", env });
  const error = (await new Response(proc.stderr).text()).trim();
  return { ok: (await proc.exited) === 0, error };
}

const exists = (path: string) => stat(path).then(() => true, () => false);

/** Every usable shader in a checkout. Links inside it are skipped: they could point anywhere. */
async function findShaders(dir: string): Promise<string[]> {
  const found: string[] = [];
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.name.startsWith(".")) continue;
    if (entry.isDirectory()) found.push(...(await findShaders(path)));
    else if (entry.isFile() && entry.name.endsWith(".glsl")) {
      const src = await Bun.file(path).text();
      if (classifySource(src, src.length) !== "broken") found.push(path);
    }
  }
  return found.sort();
}

/**
 * Downloads a collection next to the config and links its shaders into the
 * shader directory. Running it again updates them. Links rather than copies, so
 * a shader has one home, and a file already there under the same name stays.
 */
export async function addCollection(
  repo: string,
  configDir: string,
  shaderDir: string,
): Promise<AddResult> {
  const home = join(configDir, "collections", repo);
  let stale = false;
  if (await exists(home)) {
    stale = !(await git(["-C", home, "pull", "--quiet", "--ff-only"])).ok;
  } else {
    await mkdir(dirname(home), { recursive: true });
    const { ok, error } = await git(["clone", "--quiet", "--depth", "1", `https://github.com/${repo}`, home]);
    if (!ok) throw new Error(`could not download ${repo}\n  ${error.split("\n").at(-1)}`);
  }

  const shaders = await findShaders(home);
  const linked: string[] = [];
  const kept: string[] = [];
  await mkdir(shaderDir, { recursive: true });
  for (const src of shaders) {
    const dest = join(shaderDir, basename(src));
    const there = await lstat(dest).catch(() => null);
    if (there?.isSymbolicLink()) {
      if ((await readlink(dest)) === src) continue;
      // A link to a file that is gone shows nothing, so nobody loses by replacing it.
      if (!(await exists(dest))) await unlink(dest);
    }
    try {
      await symlink(src, dest);
      linked.push(basename(src, ".glsl"));
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== "EEXIST") throw err;
      kept.push(basename(src, ".glsl"));
    }
  }
  return { linked, kept, total: shaders.length, stale };
}
