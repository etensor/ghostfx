import type { Shader, ShaderClass } from "../shaders";
import { bold, dim, paint, RESET, REVERSE } from "./theme";

export interface AppState {
  shaders: Shader[];
  stack: string[];
  cursor: number;
  scroll: number;
  live: boolean;
  mode: "list" | "help" | "save";
  input: string;
  message: string | null;
  presets: string[];
  width: number;
  height: number;
  version: string;
}

const MIN_WIDTH = 56;
const MIN_HEIGHT = 16;

/** Rows around the list that are always there: header, titles, detail, hint, footer, gaps. */
const FIXED_ROWS = 11;
const MAX_PREVIEW_ROWS = 5;
/** The preview gives way before the list does, so a short window can still browse. */
const MIN_LIST_ROWS = 4;
const MAX_NAME_WIDTH = 30;

function previewHeight(height: number, stackSize: number): number {
  const room = Math.min(MAX_PREVIEW_ROWS, height - FIXED_ROWS - MIN_LIST_ROWS);
  return Math.max(1, Math.min(stackSize, room));
}

/**
 * The preview grows with the stack, so the list has to shrink by the same amount.
 * Budgeting for a fixed preview pushes the footer off the bottom of the window,
 * and the footer is where messages and the save prompt live.
 */
export function visibleRows(height: number, stackSize = 0): number {
  return Math.max(0, height - FIXED_ROWS - previewHeight(height, stackSize));
}

/** The nearest scroll offset that keeps the selection in view and the list full. */
export function fitScroll(scroll: number, cursor: number, rows: number, count: number): number {
  if (rows <= 0) return 0;
  const following = Math.min(Math.max(scroll, cursor - rows + 1), cursor);
  return Math.max(0, Math.min(following, count - rows));
}

const CIRCLED = "①②③④⑤⑥⑦⑧⑨⑩⑪⑫⑬⑭⑮⑯⑰⑱⑲⑳";

function badge(position: number): string {
  return position <= CIRCLED.length ? CIRCLED[position - 1]! : String(position);
}

const MARK: Record<ShaderClass, string> = {
  cursor: "●",
  screen: "●",
  broken: "✗",
  missing: "⚠",
};

const CLASS_COLOR: Record<ShaderClass, Parameters<typeof paint>[0]> = {
  cursor: "cursorFg",
  screen: "screenFg",
  broken: "broken",
  missing: "broken",
};

const stripAnsi = (s: string) => s.replace(/\x1b\[[0-9;]*[A-Za-z]/g, "");
const vlen = (s: string) => stripAnsi(s).length;

function fit(text: string, width: number): string {
  if (text.length <= width) return text.padEnd(width);
  if (width <= 1) return text.slice(0, Math.max(0, width));
  return text.slice(0, width - 1) + "…";
}

/** Final safety net: no frame may ever push the terminal into a horizontal scroll. */
function clampLine(line: string, width: number): string {
  if (vlen(line) <= width) return line;
  let out = "";
  let seen = 0;
  for (const part of line.split(/(\x1b\[[0-9;]*[A-Za-z])/)) {
    if (part.startsWith("\x1b")) {
      out += part;
      continue;
    }
    const room = width - seen;
    if (room <= 0) continue;
    out += part.slice(0, room);
    seen += Math.min(part.length, room);
  }
  return out + RESET;
}

function header(s: AppState): string {
  const left = ` ${bold("ghostfx")} ${dim("·")} ${dim(`ghostty ${s.version}`)}`;
  const right = s.live ? paint("accent", "LIVE ") : dim("paused ");
  const gap = Math.max(1, s.width - vlen(left) - vlen(right));
  return left + " ".repeat(gap) + right;
}

function listRows(s: AppState): string[] {
  if (s.shaders.length === 0) {
    return [
      "",
      `  ${paint("dim", "No shaders found.")}`,
      `  ${dim("Drop .glsl files into shaders/ghostty/ under your ghostty config dir.")}`,
      `  ${dim("A good starting set: github.com/sahaj-b/ghostty-cursor-shaders")}`,
    ];
  }

  const rows = visibleRows(s.height, s.stack.length);
  const scroll = fitScroll(s.scroll, s.cursor, rows, s.shaders.length);
  // Capped rather than stretched to the full width: on a wide terminal a
  // full-width name column leaves the order badge marooned far from its name,
  // and the badge is the thing you are reading.
  const nameWidth = Math.min(MAX_NAME_WIDTH, Math.max(8, s.width - 17));
  const slice = s.shaders.slice(scroll, scroll + rows);

  return slice.map((shader, i) => {
    const index = scroll + i;
    const position = s.stack.indexOf(shader.relPath) + 1;
    const selected = index === s.cursor;
    const inStack = position > 0;

    const sel = selected ? paint("accent", "▸") : " ";
    const mark = inStack ? paint("accent", MARK[shader.klass]) : dim("○");
    const name = fit(shader.name, nameWidth);
    const label = selected ? bold(name) : paint("text", name);
    const pos = inStack ? paint("accent", badge(position)) : " ";
    const klass = paint(CLASS_COLOR[shader.klass], fit(shader.klass, 7));

    return ` ${sel} ${mark} ${label} ${pos} ${klass}`;
  });
}

function previewRows(s: AppState): string[] {
  if (s.stack.length === 0) {
    return [`  ${dim("no shaders in the stack — applying removes every custom-shader line")}`];
  }

  const budget = previewHeight(s.height, s.stack.length);
  // The last row becomes the "and more" line when they do not all fit.
  const shown = s.stack.slice(0, s.stack.length > budget ? budget - 1 : budget);
  const rows = shown.map((relPath) => `  ${dim("custom-shader = ")}${paint("text", relPath)}`);
  if (s.stack.length > shown.length) {
    rows.push(`  ${dim(`… and ${s.stack.length - shown.length} more`)}`);
  }
  return rows;
}

/**
 * Shaders chain in file order, each receiving the previous one's output, so the
 * last line is the outermost layer. Putting a full-screen effect first means it
 * never touches the cursor trail drawn after it — usually not what someone wants,
 * but a legitimate choice, so this is a hint and never a block.
 */
function orderHint(s: AppState): string | null {
  const klassOf = new Map(s.shaders.map((sh) => [sh.relPath, sh.klass]));
  const classes = s.stack.map((p) => klassOf.get(p));
  const firstScreen = classes.indexOf("screen");
  const lastCursor = classes.lastIndexOf("cursor");
  if (firstScreen !== -1 && lastCursor !== -1 && firstScreen < lastCursor) {
    // Kept short so it fits a narrow terminal without being clipped.
    return "screen effects usually go last";
  }
  return null;
}

function hintRow(s: AppState): string {
  const hint = orderHint(s);
  return hint ? `  ${paint("accent", `↑ ${hint}`)}` : "";
}

function statusRow(s: AppState): string {
  const n = s.stack.length;
  const passes = n === 1 ? "1 pass" : `${n} passes`;
  const parts = [paint(n === 0 ? "dim" : "ok", passes)];
  if (s.presets.length > 0) {
    const listed = s.presets
      .slice(0, 9)
      .map((name, i) => `${paint("accent", String(i + 1))} ${paint("text", name)}`)
      .join(dim(" "));
    parts.push(`${dim("presets:")} ${listed}`);
  }
  return `  ${parts.join(dim(" · "))}`;
}

function footer(s: AppState): string {
  if (s.message) return `  ${paint("accent", s.message)}`;
  if (s.mode === "save") return `  ${bold("save preset:")} ${paint("text", s.input)}${REVERSE} ${RESET}`;
  return `  ${dim("space toggle · J/K order · w window · s save · 0 clear · ? help · q quit")}`;
}

function selectedDetail(s: AppState): string {
  const shader = s.shaders[s.cursor];
  if (!shader) return "";
  const kb = shader.size > 0 ? `${(shader.size / 1024).toFixed(1)} KB` : "file not found";
  const note =
    shader.klass === "broken"
      ? "not a usable shader — would break the whole pipeline"
      : shader.klass === "missing"
        ? "referenced by your config but missing from disk"
        : `${shader.klass} effect`;
  return `  ${paint("text", shader.name)}${dim(".glsl")} ${dim("·")} ${dim(kb)} ${dim("·")} ${dim(note)}`;
}

function helpRows(): string[] {
  return [
    `  ${bold("keys")}`,
    "",
    `  ${paint("accent", "↑ ↓ / k j")}   move the selection`,
    `  ${paint("accent", "space")}       toggle — appends to the end of the stack, or removes`,
    `  ${paint("accent", "K / J")}       move the selected entry earlier / later in the stack`,
    `  ${paint("accent", "L")}           live mode: write and reload on every change`,
    `  ${paint("accent", "a")}           apply now (when live is off)`,
    `  ${paint("accent", "w")}           throwaway window running this stack, config untouched`,
    `  ${paint("accent", "s")}           save the current stack as a preset`,
    `  ${paint("accent", "1-9")}         load a preset`,
    `  ${paint("accent", "0")}           clear the stack and apply`,
    `  ${paint("accent", "r")}           re-read the shader directory`,
    `  ${paint("accent", "q / esc")}     quit`,
    "",
    `  ${dim("Shaders chain in order: the first is innermost, the last is outermost.")}`,
    `  ${dim("A throwaway window runs as a separate ghostty process, so it gets its")}`,
    `  ${dim("own taskbar entry and its own tabs.")}`,
  ];
}

export function render(s: AppState): string {
  if (s.width < MIN_WIDTH || s.height < MIN_HEIGHT) {
    return `ghostfx needs a bigger window (${MIN_WIDTH}x${MIN_HEIGHT} or more)`;
  }

  const lines: string[] =
    s.mode === "help"
      ? [header(s), "", ...helpRows()]
      : [
          header(s),
          "",
          `  ${dim("SHADERS")}${" ".repeat(Math.max(1, s.width - 11 - String(s.shaders.length).length - 7))}${dim(`${s.shaders.length} found`)}`,
          ...listRows(s),
          "",
          selectedDetail(s),
          "",
          ...previewRows(s),
          "",
          // Always occupies a row, hint or not, so the chrome height is constant
          // and render's list budget stays in step with visibleRows().
          hintRow(s),
          statusRow(s),
          "",
          footer(s),
        ];

  return lines
    .slice(0, s.height)
    .map((l) => clampLine(l, s.width))
    .join("\n");
}
