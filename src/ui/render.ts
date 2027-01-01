import { hexOf, parseVariant } from "../colours";
import { type Preset, samePaths } from "../presets";
import { type Shader, type ShaderClass, shaderFor, stackIndex } from "../shaders";
import type { Effect } from "./app";
import { bold, dim, paint, paintHex, RESET, REVERSE } from "./theme";

export type SortKind = "cursor" | "screen";

export interface AppState {
  shaders: Shader[];
  stack: string[];
  /** Index into listed(), which is what is on screen, not into shaders. */
  cursor: number;
  scroll: number;
  live: boolean;
  /** In "search", `input` is what the list is filtered by. */
  mode: "list" | "search" | "presets" | "help" | "save" | "rename" | "confirm";
  /** The kind of shader listed first. Null is alphabetical. */
  first: SortKind | null;
  /** The screen a prompt was opened from, and returns to. */
  home: "list" | "presets";
  /** What a confirm prompt is asking, and what happens on yes. */
  confirm: { question: string; effect: Effect } | null;
  input: string;
  message: string | null;
  presets: Preset[];
  presetCursor: number;
  /** Name of the preset the stack was last loaded from or saved to. */
  active: string | null;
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

const plain = (text: string) => text.toLowerCase().replace(/[\s_-]+/g, " ").trim();

/** Every word, in any order, and "cursor blaze" finds cursor_blaze. */
function search(shaders: Shader[], query: string): Shader[] {
  const words = plain(query).split(" ");
  const having = (text: (s: Shader) => string) =>
    shaders.filter((s) => words.every((word) => plain(text(s)).includes(word)));
  const named = having((s) => s.name);
  // What a shader says about itself only counts when no name fits.
  return named.length > 0 ? named : having((s) => `${s.name} ${s.about ?? ""}`);
}

/** The shaders on screen: filtered while searching, with the chosen kind first. */
export function listed(s: AppState): Shader[] {
  const found = s.mode === "search" ? search(s.shaders, s.input) : s.shaders;
  if (!s.first) return found;
  const rank = ({ klass }: Shader) =>
    klass === s.first ? 0 : klass === "cursor" || klass === "screen" ? 1 : 2;
  return found.toSorted((a, b) => rank(a) - rank(b));
}

export function selectedShader(s: AppState): Shader | undefined {
  return listed(s)[s.cursor];
}

/** The preset being worked on, if it still exists. */
export function activePreset(s: AppState): Preset | null {
  return s.presets.find((p) => p.name === s.active) ?? null;
}

export function isModified(s: AppState): boolean {
  const preset = activePreset(s);
  return preset !== null && !samePaths(preset.paths, s.stack);
}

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

/** The colour a shader has in the stack, if it is there in one. */
function colourOf(s: AppState, shader: Shader): string | null {
  const path = s.stack[stackIndex(s.shaders, s.stack, shader)];
  return path === undefined || path === shader.relPath ? null : (parseVariant(path)?.colour ?? null);
}

function paintColour(colour: string, text: string): string {
  const hex = hexOf(colour);
  return hex === null ? paint("accent", text) : paintHex(hex, text);
}

/**
 * Capped rather than stretched to the full width: on a wide terminal a
 * full-width name column leaves the order badge marooned far from its name,
 * and the badge is the thing you are reading.
 */
const listNameWidth = (width: number) => Math.min(MAX_NAME_WIDTH, Math.max(8, width - 17));

function listRows(s: AppState): string[] {
  if (s.shaders.length === 0) {
    return [
      "",
      `  ${paint("dim", "No shaders found.")}`,
      `  ${dim("Drop .glsl files into shaders/ghostty/ under your ghostty config dir.")}`,
      `  ${dim("A good starting set: github.com/sahaj-b/ghostty-cursor-shaders")}`,
    ];
  }

  const shaders = listed(s);
  const rows = visibleRows(s.height, s.stack.length);
  // Padded while searching, so the rows below stay put as the list shrinks.
  const padded = (lines: string[]) =>
    s.mode === "search" ? [...lines, ...Array(Math.max(0, rows - lines.length)).fill("")] : lines;
  if (shaders.length === 0) return padded([`  ${paint("dim", `Nothing matches "${s.input}".`)}`]);

  const scroll = fitScroll(s.scroll, s.cursor, rows, shaders.length);
  const nameWidth = listNameWidth(s.width);
  const slice = shaders.slice(scroll, scroll + rows);

  return padded(slice.map((shader, i) => {
    const index = scroll + i;
    const position = stackIndex(s.shaders, s.stack, shader) + 1;
    const selected = index === s.cursor;
    const inStack = position > 0;

    const sel = selected ? paint("accent", "▸") : " ";
    const mark = inStack ? paint("accent", MARK[shader.klass]) : dim("○");
    const colour = colourOf(s, shader);
    const tag = colour === null ? "" : ` @${colour}`;
    // Next to the name rather than in a column of its own, so it reads as --set takes it.
    const name = fit(shader.name, Math.min(shader.name.length, nameWidth - tag.length));
    const label =
      (selected ? bold(name) : paint("text", name)) +
      (colour === null ? "" : paintColour(colour, tag)) +
      " ".repeat(Math.max(0, nameWidth - name.length - tag.length));
    const pos = inStack ? paint("accent", badge(position)) : " ";
    const klass = paint(CLASS_COLOR[shader.klass], fit(shader.klass, 7));

    // rowPart() knows these columns too.
    return ` ${sel} ${mark} ${label} ${pos} ${klass}`;
  }));
}

function previewRows(s: AppState, stack: string[]): string[] {
  if (stack.length === 0) {
    return [`  ${dim("no shaders in the stack — applying removes every custom-shader line")}`];
  }

  const budget = previewHeight(s.height, stack.length);
  // The last row becomes the "and more" line when they do not all fit.
  const shown = stack.slice(0, stack.length > budget ? budget - 1 : budget);
  const rows = shown.map((relPath) => {
    const found = (shaderFor(s.shaders, relPath)?.klass ?? "missing") !== "missing";
    const gone = found ? "" : ` ${paint("broken", "⚠ missing")}`;
    return `  ${dim("custom-shader = ")}${paint("text", relPath)}${gone}`;
  });
  if (stack.length > shown.length) {
    rows.push(`  ${dim(`… and ${stack.length - shown.length} more`)}`);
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
  const classes = s.stack.map((p) => shaderFor(s.shaders, p)?.klass);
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

const passCount = (n: number) => (n === 1 ? "1 pass" : `${n} passes`);

function presetRows(s: AppState): string[] {
  if (s.presets.length === 0) {
    return [
      "",
      `  ${paint("dim", "No presets yet.")}`,
      `  ${dim("Tick some shaders, then press s to save the stack under a name.")}`,
    ];
  }

  const selected = s.presets[s.presetCursor];
  const rows = visibleRows(s.height, selected?.paths.length ?? 0);
  const scroll = fitScroll(0, s.presetCursor, rows, s.presets.length);
  const nameWidth = Math.min(MAX_NAME_WIDTH, Math.max(8, s.width - 36));

  return s.presets.slice(scroll, scroll + rows).map((preset, i) => {
    const index = scroll + i;
    const isSelected = index === s.presetCursor;
    const sel = isSelected ? paint("accent", "▸") : " ";
    const key = index < 9 ? paint("accent", String(index + 1)) : " ";
    const name = fit(preset.name, nameWidth);
    const label = isSelected ? bold(name) : paint("text", name);
    const count = dim(fit(passCount(preset.paths.length), 9));
    const state =
      preset.name !== s.active ? "" : paint("ok", isModified(s) ? "loaded, modified" : "loaded");
    const from = preset.from ? dim("from Afterglow ") : "";
    return ` ${sel} ${key} ${label} ${count} ${from}${state}`;
  });
}

function statusRow(s: AppState): string {
  const n = s.stack.length;
  const parts = [paint(n === 0 ? "dim" : "ok", passCount(n))];
  if (s.presets.length > 0) {
    const listed = s.presets
      .slice(0, 9)
      .map(({ name }, i) => {
        const label =
          name === s.active ? bold(name + (isModified(s) ? "*" : "")) : paint("text", name);
        return `${paint("accent", String(i + 1))} ${label}`;
      })
      .join(dim(" "));
    parts.push(`${dim("presets:")} ${listed}`);
  }
  return `  ${parts.join(dim(" · "))}`;
}

function footer(s: AppState): string {
  const block = `${REVERSE} ${RESET}`;
  if (s.message) return `  ${paint("accent", s.message)}`;
  if (s.mode === "save") {
    const target = activePreset(s);
    const ghost = s.input === "" && target ? dim(` ${target.name} — enter updates it, or type a new name`) : "";
    return `  ${bold("save preset:")} ${paint("text", s.input)}${block}${ghost}`;
  }
  if (s.mode === "search") {
    return `  ${dim("type to filter · ↑ ↓ move · enter toggle · esc back to the full list")}`;
  }
  if (s.mode === "rename") return `  ${bold("rename to:")} ${paint("text", s.input)}${block}`;
  if (s.mode === "confirm" && s.confirm) {
    return `  ${paint("accent", s.confirm.question)} ${bold("y")}${dim("/n")}`;
  }
  if (s.mode === "presets") {
    return `  ${dim("enter load · e edit · u update · r rename · d delete · esc back")}`;
  }
  // Only offered where it does something, in the place of the longest hint.
  if (selectedShader(s)?.takesColour) {
    return `  ${dim("space toggle · c colour · J/K order · s save · p presets · ? help · q quit")}`;
  }
  return `  ${dim("space toggle · J/K order · w window · s save · p presets · ? help · q quit")}`;
}

function selectedDetail(s: AppState): string {
  const shader = selectedShader(s);
  if (!shader) return "";
  const kb = shader.size > 0 ? `${(shader.size / 1024).toFixed(1)} KB` : "file not found";
  const note =
    shader.klass === "broken"
      ? "not a usable shader — would break the whole pipeline"
      : shader.klass === "missing"
        ? "referenced by your config but missing from disk"
        : `${shader.klass} effect${shader.takesColour ? " · takes a colour" : ""}`;
  return `  ${paint("text", shader.name)}${dim(".glsl")} ${dim("·")} ${dim(kb)} ${dim("·")} ${dim(note)}`;
}

function helpRows(): string[] {
  return [
    `  ${bold("keys")}`,
    "",
    `  ${paint("accent", "↑ ↓ / k j")}   move the selection`,
    `  ${paint("accent", "space")}       toggle — appends to the end of the stack, or removes`,
    `  ${paint("accent", "/")}           search by name; enter toggles, esc goes back`,
    `  ${paint("accent", "t")}           cursor effects first, then screen effects first, then a-z`,
    `  ${paint("accent", "K / J")}       move the selected entry earlier / later in the stack`,
    `  ${paint("accent", "c")}           next colour, for a shader in the stack that takes one`,
    `  ${paint("accent", "L")}           live mode: write and reload on every change`,
    `  ${paint("accent", "a")}           apply now (when live is off)`,
    `  ${paint("accent", "w")}           throwaway window running this stack, config untouched`,
    `  ${paint("accent", "s")}           save the current stack as a preset`,
    `  ${paint("accent", "1-9")}         load a preset`,
    `  ${paint("accent", "p")}           manage presets: load, edit, update, rename, delete`,
    `  ${paint("accent", "0")}           clear the stack and apply`,
    `  ${paint("accent", "r")}           re-read the shader directory`,
    `  ${paint("accent", "q / esc")}     quit`,
    "",
    `  ${dim("Click a cursor or screen tag to list that kind first, or a circle to toggle it.")}`,
    `  ${dim("Shaders chain in order: the first is innermost, the last is outermost.")}`,
    `  ${dim("A throwaway window is a separate ghostty process with its own tabs.")}`,
  ];
}

function titleRow(s: AppState, title: string, count: string): string {
  const gap = Math.max(1, s.width - title.length - count.length - 4);
  return `  ${dim(title)}${" ".repeat(gap)}${dim(count)}`;
}

const SORTS: { label: string; first: SortKind | null }[] = [
  { label: "a-z", first: null },
  { label: "cursor", first: "cursor" },
  { label: "screen", first: "screen" },
];

const foundCount = (s: AppState) =>
  s.mode === "search" ? `${listed(s).length} of ${s.shaders.length}` : `${s.shaders.length} found`;

/** Where the sort labels begin. Each takes its own length and one more, for the marker. */
function sortColumn(s: AppState): number {
  const labels = SORTS.reduce((sum, { label }) => sum + label.length + 2, 0);
  return s.width - 2 - foundCount(s).length - 2 - labels;
}

function listTitle(s: AppState): string {
  const at = sortColumn(s);
  const room = at - 7;
  const bar =
    s.mode === "search"
      ? `  ${paint("accent", "/")} ${paint("text", s.input.slice(-room))}${REVERSE} ${RESET}`
      : `  ${dim("SHADERS")}   ${paint("accent", "/")} ${dim("search")}`;
  const sorts = SORTS.map(({ label, first }) =>
    first === s.first ? `${paint("accent", `▾${label}`)} ` : ` ${dim(label)} `,
  ).join("");
  return `${bar}${" ".repeat(Math.max(1, at - vlen(bar)))}${sorts}  ${dim(foundCount(s))}`;
}

/** Header, gap and title come before the first shader. */
const TITLE_ROW = 2;
const LIST_TOP = 3;

export type Target =
  | { kind: "search" }
  | { kind: "sort"; first: SortKind | null }
  | { kind: "row"; index: number; part: "mark" | "name" | "tag" };

function rowPart(s: AppState, x: number): "mark" | "name" | "tag" {
  if (x <= 4) return "mark";
  const tag = 5 + listNameWidth(s.width) + 3;
  return x >= tag && x < tag + 7 ? "tag" : "name";
}

/** What a click lands on, on the shader list. Kept beside the layout it has to agree with. */
export function targetAt(s: AppState, x: number, y: number): Target | null {
  if (y === TITLE_ROW) {
    let at = sortColumn(s);
    if (x < at) return { kind: "search" };
    for (const { label, first } of SORTS) {
      at += label.length + 2;
      if (x < at) return { kind: "sort", first };
    }
    return null;
  }
  const rows = visibleRows(s.height, s.stack.length);
  const count = listed(s).length;
  const index = fitScroll(s.scroll, s.cursor, rows, count) + y - LIST_TOP;
  if (y < LIST_TOP || y >= LIST_TOP + rows || index >= count) return null;
  return { kind: "row", index, part: rowPart(s, x) };
}

export function render(s: AppState): string {
  if (s.width < MIN_WIDTH || s.height < MIN_HEIGHT) {
    return `ghostfx needs a bigger window (${MIN_WIDTH}x${MIN_HEIGHT} or more)`;
  }

  const onPresets = s.mode === "presets" || (s.mode !== "list" && s.home === "presets");
  const lines: string[] =
    s.mode === "help"
      ? [header(s), "", ...helpRows()]
      : onPresets
        ? [
            header(s),
            "",
            titleRow(s, "PRESETS", `${s.presets.length} saved`),
            ...presetRows(s),
            "",
            ...previewRows(s, s.presets[s.presetCursor]?.paths ?? []).filter(() => s.presets.length > 0),
            "",
            footer(s),
          ]
      : [
          header(s),
          "",
          listTitle(s),
          ...listRows(s),
          "",
          selectedDetail(s),
          "",
          ...previewRows(s, s.stack),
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
