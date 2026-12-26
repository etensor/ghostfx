import { mkdir, writeFile } from "node:fs/promises";
import { dirname } from "node:path";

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

async function write(file: string, pf: PresetFile): Promise<void> {
  await mkdir(dirname(file), { recursive: true });
  await writeFile(file, JSON.stringify(pf, null, 2) + "\n");
}

export async function savePreset(file: string, name: string, relPaths: string[]): Promise<void> {
  const pf = await loadPresets(file);
  pf.presets[name] = [...new Set(relPaths)];
  await write(file, pf);
}

export async function deletePreset(file: string, name: string): Promise<void> {
  const pf = await loadPresets(file);
  delete pf.presets[name];
  await write(file, pf);
}
