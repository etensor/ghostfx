import { COLOUR_NAMES, parseVariant, variantPath } from "../colours";
import { type Shader, shaderFor, stackIndex } from "../shaders";
import {
  activePreset,
  type AppState,
  fitScroll,
  listed,
  selectedShader,
  type SortKind,
  targetAt,
  visibleRows,
} from "./render";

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
  | { kind: "renamePreset"; from: string; to: string }
  | { kind: "deletePreset"; name: string }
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
  return fitScroll(s.scroll, cursor, visibleRows(s.height, s.stack.length), listed(s).length);
}

function moveSelection(s: AppState, delta: number): Step {
  const cursor = Math.min(Math.max(0, s.cursor + delta), Math.max(0, listed(s).length - 1));
  return step({ ...s, cursor, scroll: clampScroll(s, cursor) });
}

/** Live mode turns every stack change into a write-and-reload. */
function applied(s: AppState, next: Partial<AppState>): Step {
  const state = { ...s, ...next };
  return step(state, state.live ? { kind: "apply" } : null);
}

function toggle(s: AppState): Step {
  const shader = selectedShader(s);
  if (!shader) return step(s);

  const at = stackIndex(s.shaders, s.stack, shader);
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
  const shader = selectedShader(s);
  if (!shader) return step(s);

  const from = stackIndex(s.shaders, s.stack, shader);
  const to = from + delta;
  if (from === -1 || to < 0 || to >= s.stack.length) return step(s);

  const stack = [...s.stack];
  const [moved] = stack.splice(from, 1);
  stack.splice(to, 0, moved!);
  return applied(s, { stack });
}

/** Off, then every named colour, then off again. The shader keeps its place in the stack. */
function recolour(s: AppState): Step {
  const shader = selectedShader(s);
  if (!shader) return step(s);
  if (!shader.takesColour) return step({ ...s, message: `${shader.name} does not take a colour` });
  const at = stackIndex(s.shaders, s.stack, shader);
  if (at === -1) return step({ ...s, message: "add it with space first, then c changes its colour" });

  const cycle = [null, ...COLOUR_NAMES];
  const now = s.stack[at]!;
  const from = cycle.indexOf(now === shader.relPath ? null : (parseVariant(now)?.colour ?? null));
  for (let i = 1; i <= cycle.length; i++) {
    const path = variantPath(shader.relPath, cycle[(from + i) % cycle.length]!);
    // Skips a colour already in the stack, and a file of yours that has the name.
    if (s.stack.includes(path) || shaderFor(s.shaders, path) !== shader) continue;
    return applied(s, { stack: s.stack.with(at, path) });
  }
  return step(s);
}

function loadPreset(s: AppState, index: number): Step {
  const preset = s.presets[index];
  if (!preset) return step(s);
  const found = (path: string) => (shaderFor(s.shaders, path)?.klass ?? "missing") !== "missing";
  const gone = preset.paths.filter((p) => !found(p)).length;
  const message =
    `loaded "${preset.name}"` +
    (gone > 0 ? ` — ${gone} of its shaders ${gone === 1 ? "is" : "are"} missing from disk` : "");
  return applied(s, { stack: [...preset.paths], active: preset.name, presetCursor: index, message });
}

/** Asks first. The effect only happens on an explicit yes. */
function ask(s: AppState, question: string, effect: Effect): Step {
  return step({ ...s, mode: "confirm", input: "", confirm: { question, effect } });
}

function inConfirm(s: AppState, key: string): Step {
  const back: AppState = { ...s, mode: s.home, confirm: null };
  return step(back, key === "y" || key === "Y" ? (s.confirm?.effect ?? null) : null);
}

function submitSave(s: AppState): Step {
  // Enter on an empty prompt saves back to the preset being worked on.
  const name = s.input.trim() || activePreset(s)?.name;
  if (!name) return step(s);
  const effect: Effect = { kind: "savePreset", name };
  // Taking the name of one of Afterglow's replaces nothing: that one stays in Afterglow.
  if (name !== s.active && s.presets.some((p) => p.name === name && !p.from)) {
    return ask(s, `replace "${name}" with the current stack?`, effect);
  }
  return step({ ...s, mode: s.home, input: "" }, effect);
}

function submitRename(s: AppState): Step {
  const from = s.presets[s.presetCursor]?.name;
  const to = s.input.trim();
  if (!from || !to) return step(s);
  const back: AppState = { ...s, mode: s.home, input: "" };
  if (to === from) return step(back);
  if (s.presets.some((p) => p.name === to)) {
    return step({ ...s, message: `"${to}" is taken — pick another name` });
  }
  return step(back, { kind: "renamePreset", from, to });
}

function inPresets(s: AppState, key: string): Step {
  const selected = s.presets[s.presetCursor];
  if (selected?.from && ["u", "r", "d", "x", "delete"].includes(key)) {
    return step({ ...s, message: `"${selected.name}" is saved in Afterglow, change it there` });
  }
  const moveTo = (index: number) =>
    step({ ...s, presetCursor: Math.min(Math.max(0, index), Math.max(0, s.presets.length - 1)) });

  switch (key) {
    case "up":
    case "k":
      return moveTo(s.presetCursor - 1);
    case "down":
    case "j":
      return moveTo(s.presetCursor + 1);

    // Loading stays on this screen, so with live on you can flick through looks.
    case "space":
    case "enter":
      return loadPreset(s, s.presetCursor);

    case "e": {
      if (!selected) return step(s);
      const { state, effect } = loadPreset(s, s.presetCursor);
      const message = selected.from
        ? `editing "${selected.name}" from Afterglow — s and enter saves a copy here`
        : `editing "${selected.name}" — change the stack, then s and enter to save it back`;
      return step({ ...state, mode: "list", home: "list", message }, effect);
    }

    case "u":
      if (!selected) return step(s);
      return ask(s, `update "${selected.name}" to the current stack?`, {
        kind: "savePreset",
        name: selected.name,
      });

    case "r":
      if (!selected) return step(s);
      return step({ ...s, mode: "rename", input: selected.name });

    case "d":
    case "x":
    case "delete":
      if (!selected) return step(s);
      return ask(s, `delete preset "${selected.name}"?`, {
        kind: "deletePreset",
        name: selected.name,
      });

    case "s":
      return step({ ...s, mode: "save", input: "" });

    case "p":
    case "escape":
      return step({ ...s, mode: "list", home: "list" });

    case "?":
      return step({ ...s, mode: "help" });

    case "q":
      return step(s, { kind: "quit" });

    default:
      return /^[1-9]$/.test(key) ? loadPreset(s, Number(key) - 1) : step(s);
  }
}

/** From the top, because the point is to see that kind. */
const sortBy = (s: AppState, first: SortKind | null): Step =>
  step({ ...s, first, cursor: 0, scroll: 0 });

const openSearch = (s: AppState): Step =>
  step({ ...s, mode: "search", input: "", cursor: 0, scroll: 0 });

/** Back to the full list, on the shader that was found. */
function closeSearch(s: AppState): Step {
  const found = selectedShader(s);
  const back: AppState = { ...s, mode: "list", input: "" };
  const cursor = Math.max(0, found ? listed(back).indexOf(found) : 0);
  return step({ ...back, cursor, scroll: clampScroll(back, cursor) });
}

/** Letters are typing here, so moving takes the arrows and toggling takes enter. */
function inSearch(s: AppState, key: string): Step {
  if (key === "up") return moveSelection(s, -1);
  if (key === "down") return moveSelection(s, 1);
  if (key === "escape") return closeSearch(s);
  const { state, effect } = inPrompt(s, key, toggle);
  return state.input === s.input ? step(state, effect) : step({ ...state, cursor: 0, scroll: 0 });
}

function onClick(s: AppState, x: number, y: number): Step {
  const target = targetAt(s, x, y);
  switch (target?.kind) {
    case "search":
      return s.mode === "search" ? step(s) : openSearch(s);
    case "sort":
      return sortBy(s, target.first);
    case "row": {
      const at = { ...s, cursor: target.index };
      if (target.part === "mark") return toggle(at);
      const klass = selectedShader(at)?.klass;
      if (target.part === "tag" && (klass === "cursor" || klass === "screen")) {
        // A second click on the kind that is already first goes back to a-z.
        return sortBy(s, s.first === klass ? null : klass);
      }
      return step(at);
    }
    default:
      return step(s);
  }
}

/** The mouse never answers a question or closes a screen: only keys do that. */
function onMouse(s: AppState, event: string): Step {
  const onList = s.mode === "list" || s.mode === "search";
  if (event.startsWith("click ") && onList) {
    const [x, y] = event.split(" ").slice(1).map(Number);
    return onClick({ ...s, message: null }, x!, y!);
  }
  if (event.startsWith("wheel-") && (onList || s.mode === "presets")) {
    return handleKey(s, event === "wheel-up" ? "up" : "down");
  }
  return step(s);
}

/** Shared by every prompt that takes a line of text. */
function inPrompt(s: AppState, key: string, submit: (s: AppState) => Step): Step {
  switch (key) {
    case "escape":
      return step({ ...s, mode: s.home, input: "" });
    case "enter":
      return submit(s);
    case "backspace":
      return step({ ...s, input: s.input.slice(0, -1) });
    case "ctrl-u":
      return step({ ...s, input: "" });
    case "space":
      return step({ ...s, input: s.input + " " });
    default:
      // Single printable characters only; stray escape sequences are ignored.
      if (key.length === 1 && key >= " ") return step({ ...s, input: s.input + key });
      return step(s);
  }
}

export function handleKey(prev: AppState, key: string): Step {
  if (/^(click |wheel-|mouse$)/.test(key)) return onMouse(prev, key);

  // Any keypress dismisses a stale message, so it never outlives its moment.
  const s: AppState = prev.message === null ? prev : { ...prev, message: null };

  if (key === "ctrl-c") return step(s, { kind: "quit" });

  if (s.mode === "help") return step({ ...s, mode: s.home });
  if (s.mode === "search") return inSearch(s, key);
  if (s.mode === "save") return inPrompt(s, key, submitSave);
  if (s.mode === "rename") return inPrompt(s, key, submitRename);
  if (s.mode === "confirm") return inConfirm(s, key);
  if (s.mode === "presets") return inPresets(s, key);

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

    case "/":
      return openSearch(s);
    case "t":
      return sortBy(s, s.first === null ? "cursor" : s.first === "cursor" ? "screen" : null);

    case "J":
      return reorder(s, 1);
    case "K":
      return reorder(s, -1);

    case "c":
      return recolour(s);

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

    case "p":
      return step({ ...s, mode: "presets", home: "presets" });

    case "?":
      return step({ ...s, mode: "help" });

    case "q":
    case "escape":
      return step(s, { kind: "quit" });

    default: {
      if (/^[1-9]$/.test(key)) {
        const index = Number(key) - 1;
        if (index >= s.presets.length) {
          return step({ ...s, message: `no preset ${key} — press s to save the current stack` });
        }
        return loadPreset(s, index);
      }
      return step(s);
    }
  }
}
