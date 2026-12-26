import { chmod, copyFile, mkdir, readdir, realpath, rename, stat, unlink, writeFile } from "node:fs/promises";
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
 *
 * Renaming over a symlink replaces the link, which would quietly detach a config
 * managed from a dotfiles repo. So the link is followed first, and the file keeps
 * the permissions it had.
 */
export async function writeConfigAtomic(configPath: string, text: string): Promise<void> {
  const target = await realpath(configPath).catch(() => configPath);
  const mode = await stat(target).then((s) => s.mode & 0o777, () => null);
  const tmp = target + TMP_SUFFIX;
  try {
    await writeFile(tmp, text);
    if (mode !== null) await chmod(tmp, mode);
    await rename(tmp, target);
  } catch (err) {
    await unlink(tmp).catch(() => {});
    throw err;
  }
}

/**
 * Backups are namespaced by a digest of the config's absolute path. Without that,
 * every config that ever got backed up into one state directory shares a pool, and
 * `--revert` — which restores the newest — could write a backup taken from some
 * other config over your real one.
 */
function configTag(configPath: string): string {
  return new Bun.CryptoHasher("sha256").update(configPath).digest("hex").slice(0, 8);
}

/** Colons are stripped so the name is safe on every filesystem; the ISO stamp keeps it sortable. */
export function backupPath(stateDir: string, configPath: string, now: Date): string {
  const stamp = now.toISOString().replace(/:/g, "-").replace(/\.\d+Z$/, "");
  return join(stateDir, `${BACKUP_PREFIX}${configTag(configPath)}.${stamp}`);
}

export async function backupConfig(
  configPath: string,
  stateDir: string,
  now = new Date(),
): Promise<string> {
  await mkdir(stateDir, { recursive: true });
  const dest = backupPath(stateDir, configPath, now);
  await copyFile(configPath, dest);
  return dest;
}

async function backupsFor(stateDir: string, configPath: string): Promise<string[]> {
  try {
    const prefix = `${BACKUP_PREFIX}${configTag(configPath)}.`;
    return (await readdir(stateDir)).filter((e) => e.startsWith(prefix)).sort();
  } catch {
    return [];
  }
}

export async function pruneBackups(
  stateDir: string,
  configPath: string,
  keep: number,
): Promise<void> {
  const backups = await backupsFor(stateDir, configPath);
  const doomed = backups.slice(0, Math.max(0, backups.length - keep));
  await Promise.all(doomed.map((name) => unlink(join(stateDir, name))));
}

/** Newest first. */
export async function listBackups(stateDir: string, configPath: string): Promise<string[]> {
  const backups = await backupsFor(stateDir, configPath);
  return backups.reverse().map((e) => join(stateDir, e));
}
