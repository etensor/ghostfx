import { mkdir, readdir } from "node:fs/promises";
import { basename, dirname, join } from "node:path";

import { writeConfigAtomic } from "./config";

export interface Preset {
  name: string;
  paths: string[];
  /** Set for looks saved in Afterglow. They can be used from here, never changed. */
  from?: "afterglow";
}

export interface PresetFile {
  presets: Record<string, string[]>;
}

/**
 * Every read path here is total: a missing, corrupt, or wrongly-shaped sidecar
 * yields an empty set rather than an exception. Presets are a convenience, and a
 * broken convenience file must never stop the tool from doing its actual job.
 */
export async function loadPresets(file: string): Promise<PresetFile> {
  let raw: unknown;
  try {
    raw = JSON.parse(await Bun.file(file).text());
  } catch {
    return { presets: {} };
  }

  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return { presets: {} };
  const presetsField = (raw as { presets?: unknown }).presets;
  if (typeof presetsField !== "object" || presetsField === null || Array.isArray(presetsField)) {
    return { presets: {} };
  }

  const presets: Record<string, string[]> = {};
  for (const [name, value] of Object.entries(presetsField as Record<string, unknown>)) {
    if (!Array.isArray(value)) continue;
    if (!value.every((v): v is string => typeof v === "string")) continue;
    // De-duplicated because Ghostty would run a repeated path as a second
    // full-screen pass — paying twice for an effect you see once.
    presets[name] = [...new Set(value)];
  }

  return { presets };
}

export function presetNames(pf: PresetFile): string[] {
  // Sorted so the number keys 1-9 address the same preset on every run.
  return Object.keys(pf.presets).sort();
}

export function listPresets(pf: PresetFile): Preset[] {
  return presetNames(pf).map((name) => ({ name, paths: pf.presets[name]! }));
}

/** Afterglow saves each look as a JSON array of paths, under names of this shape. */
const VIBE_FILE = /^[a-z0-9][a-z0-9_-]{0,31}\.json$/;

/** Read only, and as forgiving as `loadPresets`: a file that makes no sense is skipped. */
export async function loadVibes(dir: string): Promise<Preset[]> {
  const files = (await readdir(dir).catch(() => [])).filter((f) => VIBE_FILE.test(f)).sort();
  const vibes: Preset[] = [];
  for (const file of files) {
    const paths: unknown = await Bun.file(join(dir, file)).json().catch(() => null);
    // A line break inside a path would write a line of its own into the config.
    const usable = (p: unknown) => typeof p === "string" && p !== "" && !/[\x00-\x1f]/.test(p);
    if (!Array.isArray(paths) || !paths.every(usable)) continue;
    vibes.push({ name: basename(file, ".json"), paths: [...new Set(paths as string[])], from: "afterglow" });
  }
  return vibes;
}

/** Your own presets first, so their number keys do not move when Afterglow saves one. */
export async function allPresets(file: string, vibesDir: string): Promise<Preset[]> {
  const own = listPresets(await loadPresets(file));
  const taken = new Set(own.map((p) => p.name));
  return [...own, ...(await loadVibes(vibesDir)).filter((v) => !taken.has(v.name))];
}

export const samePaths = (a: string[], b: string[]): boolean =>
  a.length === b.length && a.every((path, i) => path === b[i]);

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

/**
 * Writing is stricter than reading. `loadPresets` shrugs at a file it cannot
 * parse, but saving over that shrug would replace everything in it with one
 * preset, so an edit refuses instead. Entries it does not understand are carried
 * through untouched.
 */
async function edit(
  file: string,
  change: (entries: Map<string, unknown>) => void,
): Promise<void> {
  let raw: unknown = { presets: {} };
  if (await Bun.file(file).exists()) {
    try {
      raw = JSON.parse(await Bun.file(file).text());
    } catch {
      raw = null;
    }
  }
  if (!isRecord(raw) || !isRecord(raw["presets"] ?? {})) {
    throw new Error(`${file} is not a presets file — fix or remove it, nothing was changed`);
  }

  const entries = new Map(Object.entries((raw["presets"] ?? {}) as Record<string, unknown>));
  change(entries);
  const next = { ...raw, presets: Object.fromEntries(entries) };
  await mkdir(dirname(file), { recursive: true });
  await writeConfigAtomic(file, JSON.stringify(next, null, 2) + "\n");
}

export async function savePreset(file: string, name: string, relPaths: string[]): Promise<void> {
  await edit(file, (entries) => entries.set(name, [...new Set(relPaths)]));
}

export async function deletePreset(file: string, name: string): Promise<void> {
  await edit(file, (entries) => {
    if (!entries.delete(name)) throw new Error(`no preset named "${name}"`);
  });
}

/** Refuses to land on an existing name: that would be a delete in disguise. */
export async function renamePreset(file: string, from: string, to: string): Promise<void> {
  if (from === to) return;
  await edit(file, (entries) => {
    if (!entries.has(from)) throw new Error(`no preset named "${from}"`);
    if (entries.has(to)) throw new Error(`a preset named "${to}" already exists`);
    entries.set(to, entries.get(from));
    entries.delete(from);
  });
}
