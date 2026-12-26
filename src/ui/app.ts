import type { Shader } from "../shaders";
import { type AppState, visibleRows } from "./render";

/**
 * Side effects the runtime loop performs. Keeping them as data rather than
 * calling out directly is what makes every interaction testable without a
 * terminal, a config file, or a running Ghostty.
 */
export type Effect =
  | { kind: "apply" }
  | { kind: "throwaway" }
  | { kind: "rescan" }
  | { kind: "savePreset"; name: string }
  | { kind: "loadPreset"; index: number }
  | { kind: "quit" };

export interface Step {
  state: AppState;
  effect: Effect | null;
}

const step = (state: AppState, effect: Effect | null = null): Step => ({ state, effect });

/** Only shaders that exist and compile are allowed into a new stack. */
function addable(shader: Shader): true | string {
  if (shader.klass === "broken") {
    return "that file is broken — adding it would break every shader in the stack";
  }
  if (shader.klass === "missing") {
    return "that shader is missing from disk — remove it or restore the file";
  }
  return true;
}

function clampScroll(s: AppState, cursor: number): number {
  const rows = visibleRows(s.height);
  if (rows <= 0) return 0;
  if (cursor < s.scroll) return cursor;
  if (cursor >= s.scroll + rows) return cursor - rows + 1;
  return s.scroll;
}

function moveSelection(s: AppState, delta: number): Step {
  const cursor = Math.min(Math.max(0, s.cursor + delta), Math.max(0, s.shaders.length - 1));
  return step({ ...s, cursor, scroll: clampScroll(s, cursor) });
}

/** Live mode turns every stack change into a write-and-reload. */
function applied(s: AppState, next: Partial<AppState>): Step {
  const state = { ...s, ...next };
  return step(state, state.live ? { kind: "apply" } : null);
}

function toggle(s: AppState): Step {
  const shader = s.shaders[s.cursor];
  if (!shader) return step(s);

  const at = s.stack.indexOf(shader.relPath);
  if (at !== -1) {
    // Removal is always allowed, including for broken and missing entries —
    // that is how you get out of a bad stack.
    return applied(s, { stack: s.stack.filter((_, i) => i !== at) });
  }

  const allowed = addable(shader);
  if (allowed !== true) return step({ ...s, message: allowed });

  // Appended, never inserted by list position: this is what makes the order you
  // tick things in the order they are applied.
  return applied(s, { stack: [...s.stack, shader.relPath] });
}

function reorder(s: AppState, delta: number): Step {
  const shader = s.shaders[s.cursor];
  if (!shader) return step(s);

  const from = s.stack.indexOf(shader.relPath);
  const to = from + delta;
  if (from === -1 || to < 0 || to >= s.stack.length) return step(s);

  const stack = [...s.stack];
  const [moved] = stack.splice(from, 1);
  stack.splice(to, 0, moved!);
  return applied(s, { stack });
}

function inSaveMode(s: AppState, key: string): Step {
  switch (key) {
    case "escape":
      return step({ ...s, mode: "list", input: "" });
    case "enter":
      if (s.input.length === 0) return step(s);
      return step({ ...s, mode: "list", input: "" }, { kind: "savePreset", name: s.input });
    case "backspace":
      return step({ ...s, input: s.input.slice(0, -1) });
    case "space":
      return step({ ...s, input: s.input + " " });
    default:
      // Single printable characters only; stray escape sequences are ignored.
      if (key.length === 1 && key >= " ") return step({ ...s, input: s.input + key });
      return step(s);
  }
}

export function handleKey(prev: AppState, key: string): Step {
  // Any keypress dismisses a stale message, so it never outlives its moment.
  const s: AppState = prev.message === null ? prev : { ...prev, message: null };

  if (s.mode === "help") {
    if (key === "ctrl-c") return step(s, { kind: "quit" });
    return step({ ...s, mode: "list" });
  }

  if (s.mode === "save") return inSaveMode(s, key);

  switch (key) {
    case "up":
    case "k":
      return moveSelection(s, -1);
    case "down":
    case "j":
      return moveSelection(s, 1);

    case "space":
    case "enter":
      return toggle(s);

    case "J":
      return reorder(s, 1);
    case "K":
      return reorder(s, -1);

    case "L":
      // Switching live on applies at once, so the screen and the config agree.
      return s.live
        ? step({ ...s, live: false })
        : step({ ...s, live: true }, { kind: "apply" });

    case "a":
      return step(s, { kind: "apply" });

    case "0":
      return step({ ...s, stack: [] }, { kind: "apply" });

    case "w":
      return step(s, { kind: "throwaway" });

    case "r":
      return step(s, { kind: "rescan" });

    case "s":
      return step({ ...s, mode: "save", input: "" });

    case "?":
      return step({ ...s, mode: "help" });

    case "q":
    case "escape":
    case "ctrl-c":
      return step(s, { kind: "quit" });

    default: {
      if (/^[1-9]$/.test(key)) {
        const index = Number(key) - 1;
        if (index >= s.presets.length) {
          return step({ ...s, message: `no preset ${key} — press s to save the current stack` });
        }
        return step(s, { kind: "loadPreset", index });
      }
      return step(s);
    }
  }
}
