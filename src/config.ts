import { copyFile, mkdir, readdir, rename, unlink, writeFile } from "node:fs/promises";
import { join } from "node:path";

/**
 * Only matches an *active* line. Two things this deliberately does not match:
 *
 *   custom-shader-animation = true   — a different key; `-animation` follows the
 *                                      key name rather than `=`
 *   # custom-shader = parked.glsl    — a line the user commented out on purpose
 *
 * Both have bitten naive implementations. Clobbering either is silent data loss
 * in a file the user maintains by hand.
 */
const ACTIVE_SHADER_LINE = /^\s*custom-shader\s*=/;

const SHADER_KEY = "custom-shader";
const TMP_SUFFIX = ".ghostfx-tmp";
const BACKUP_PREFIX = "config.ghostty.";

export function readShaderPaths(text: string): string[] {
  return text
    .split(/\r?\n/)
    .filter((line) => ACTIVE_SHADER_LINE.test(line))
    .map((line) => line.slice(line.indexOf("=") + 1).trim());
}

/**
 * Rewrites only the `custom-shader` lines, leaving every comment, blank line and
 * section header exactly as it was — including the file's line-ending style and
 * whether it ended with a newline. The config is never round-tripped through a
 * parser, because a parser would reserialise it and lose the hand-organised
 * layout.
 *
 * The new block takes the position of the *first* existing shader line rather
 * than migrating to the end, so a config whose shaders sit in a titled section
 * keeps them in that section.
 */
export function spliceShaderLines(text: string, relPaths: string[]): string {
  const eol = text.includes("\r\n") ? "\r\n" : "\n";
  const hadTrailingNewline = text.endsWith("\n");

  const lines = text.split(eol);
  if (hadTrailingNewline) lines.pop();

  const block = relPaths.map((p) => `${SHADER_KEY} = ${p}`);
  const firstMatch = lines.findIndex((l) => ACTIVE_SHADER_LINE.test(l));

  let next: string[];
  if (firstMatch === -1) {
    if (block.length === 0) return text;
    // Insert after the last non-blank line rather than at EOF, so trailing blank
    // lines stay trailing. Both details here exist to keep clear-then-restore an
    // exact identity: live mode runs that cycle on every toggle, and anything
    // less than identity means the config drifts a little each time it is used.
    let end = lines.length;
    while (end > 0 && lines[end - 1] === "") end--;
    next = [...lines.slice(0, end), ...block, ...lines.slice(end)];
  } else {
    next = [
      ...lines.slice(0, firstMatch),
      ...block,
      ...lines.slice(firstMatch + 1).filter((l) => !ACTIVE_SHADER_LINE.test(l)),
    ];
  }

  return next.join(eol) + (hadTrailingNewline ? eol : "");
}

/**
 * Writes via a temp file in the same directory, then renames over the target.
 * Same filesystem, so the rename is atomic and a crash mid-write cannot leave a
 * torn config. Live mode writes on every toggle, which is exactly the situation
 * where a non-atomic write would eventually lose.
 */
export async function writeConfigAtomic(configPath: string, text: string): Promise<void> {
  const tmp = configPath + TMP_SUFFIX;
  try {
    await writeFile(tmp, text);
    await rename(tmp, configPath);
  } catch (err) {
    await unlink(tmp).catch(() => {});
    throw err;
  }
}

/** Colons are stripped so the name is safe on every filesystem; the ISO prefix keeps it sortable. */
export function backupPath(stateDir: string, now: Date): string {
  const stamp = now.toISOString().replace(/:/g, "-").replace(/\.\d+Z$/, "");
  return join(stateDir, BACKUP_PREFIX + stamp);
}

export async function backupConfig(configPath: string, stateDir: string, now = new Date()): Promise<string> {
  await mkdir(stateDir, { recursive: true });
  const dest = backupPath(stateDir, now);
  await copyFile(configPath, dest);
  return dest;
}

export async function pruneBackups(stateDir: string, keep: number): Promise<void> {
  let entries: string[];
  try {
    entries = await readdir(stateDir);
  } catch {
    return;
  }

  const backups = entries.filter((e) => e.startsWith(BACKUP_PREFIX)).sort();
  const doomed = backups.slice(0, Math.max(0, backups.length - keep));
  await Promise.all(doomed.map((name) => unlink(join(stateDir, name))));
}

export async function listBackups(stateDir: string): Promise<string[]> {
  try {
    const entries = await readdir(stateDir);
    return entries
      .filter((e) => e.startsWith(BACKUP_PREFIX))
      .sort()
      .reverse()
      .map((e) => join(stateDir, e));
  } catch {
    return [];
  }
}
