import { readdir, stat } from "node:fs/promises";
import { basename, join, relative } from "node:path";

/**
 * `broken` is a heuristic, not a compile — see the README. It catches the one
 * failure mode that actually shows up on disk: a truncated or failed download
 * saved with a .glsl extension. That matters more than it sounds, because
 * Ghostty compiles the whole chain as one pipeline: a single bad shader takes
 * every other shader down with it.
 */
export type ShaderClass = "cursor" | "screen" | "broken" | "missing";

export interface Shader {
  name: string;
  relPath: string;
  absPath: string;
  size: number;
  klass: ShaderClass;
}

const CURSOR_UNIFORMS = /iCurrentCursor|iPreviousCursor|iTimeCursorChange/;
/**
 * A backdrop that merely reacts to the cursor uses the same uniforms as a cursor
 * trail, so the source can settle it with a `// ghostfx: screen` comment.
 */
const DECLARED_CLASS = /^\s*\/\/\s*ghostfx:\s*(cursor|screen)\b/m;
const HTTP_STATUS_LINE = /^\s*\d{3}:\s/;
const MIN_PLAUSIBLE_BYTES = 50;

export function classifySource(src: string, size: number): ShaderClass {
  const broken =
    size < MIN_PLAUSIBLE_BYTES ||
    !src.includes("mainImage(") ||
    src.trimStart().startsWith("<") ||
    HTTP_STATUS_LINE.test(src);

  if (broken) return "broken";
  const declared = src.match(DECLARED_CLASS)?.[1];
  if (declared) return declared as "cursor" | "screen";
  return CURSOR_UNIFORMS.test(src) ? "cursor" : "screen";
}

export async function listShaders(shaderDir: string, configDir: string): Promise<Shader[]> {
  let entries: string[];
  try {
    entries = await readdir(shaderDir);
  } catch {
    // A missing or unreadable shader directory is an empty collection, not a
    // crash — the TUI renders an empty state pointing at where to get shaders.
    return [];
  }

  const shaders = await Promise.all(
    entries
      .filter((e) => e.endsWith(".glsl"))
      .map(async (file): Promise<Shader> => {
        const absPath = join(shaderDir, file);
        const relPath = relative(configDir, absPath);
        try {
          const { size } = await stat(absPath);
          const src = await Bun.file(absPath).text();
          const klass = classifySource(src, size);
          return { name: basename(file, ".glsl"), relPath, absPath, size, klass };
        } catch {
          // A dangling symlink or an unreadable file. One bad entry should be
          // flagged, not take the whole list down.
          return missingShader(relPath, configDir);
        }
      }),
  );

  return shaders.sort((a, b) => a.name.localeCompare(b.name));
}

/**
 * A config can reference a shader that has since been deleted. Showing it as a
 * ticked, flagged entry is deliberate: a broken stack should always have a
 * visible cause on screen rather than silently rendering nothing.
 */
export function missingShader(relPath: string, configDir: string): Shader {
  return {
    name: basename(relPath, ".glsl"),
    relPath,
    absPath: join(configDir, relPath),
    size: 0,
    klass: "missing",
  };
}
