import { mkdir, readlink, stat, symlink, unlink } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";

/**
 * Links the skill folder where Claude Code looks for skills. A link, so updating
 * ghostfx updates it. Anything else already under that name is left alone, except
 * a link to a folder that is gone, which nobody can be using.
 */
export async function installSkill(
  source: string,
  claudeDir: string,
): Promise<{ path: string; fresh: boolean }> {
  const src = resolve(source);
  const path = join(claudeDir, "skills", "ghostfx");
  await mkdir(dirname(path), { recursive: true });

  const target = await readlink(path).catch(() => null);
  if (target !== null) {
    if (resolve(dirname(path), target) === src) return { path, fresh: false };
    if (!(await stat(path).then(() => true, () => false))) await unlink(path);
  }
  try {
    await symlink(src, path);
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== "EEXIST") throw err;
    throw new Error(`${path} already exists and is not this skill, move it away first`);
  }
  return { path, fresh: true };
}
