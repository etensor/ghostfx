/**
 * Colours are resolved once, against what the terminal actually advertises, so
 * the TUI degrades instead of spraying escape codes a 16-colour terminal will
 * print as garbage.
 *
 * The accent is Ghostty's own cursor amber — the tool should look like it
 * belongs to the terminal it configures.
 */

type Depth = "truecolor" | "ansi256" | "basic" | "none";

function detectDepth(env: Record<string, string | undefined>): Depth {
  if (env["NO_COLOR"] !== undefined) return "none";
  const colorterm = env["COLORTERM"] ?? "";
  if (/truecolor|24bit/i.test(colorterm)) return "truecolor";
  if (/256/.test(env["TERM"] ?? "")) return "ansi256";
  return "basic";
}

const depth = detectDepth(process.env);

const fg256 = (n: number) => `\x1b[38;5;${n}m`;
const fgRGB = (r: number, g: number, b: number) => `\x1b[38;2;${r};${g};${b}m`;

/** [truecolor rgb, ansi256 index, basic ansi code] */
const PALETTE = {
  accent: [[234, 179, 8], 220, 33] as const, // #eab308, Ghostty's cursor
  cursorFg: [[125, 211, 252], 117, 36] as const,
  screenFg: [[167, 139, 250], 141, 35] as const,
  broken: [[248, 113, 113], 203, 31] as const,
  dim: [[106, 115, 140], 245, 90] as const,
  text: [[197, 205, 225], 252, 37] as const,
  ok: [[134, 239, 172], 114, 32] as const,
} satisfies Record<string, readonly [readonly [number, number, number], number, number]>;

export type ColorName = keyof typeof PALETTE;

export const RESET = "\x1b[0m";
export const BOLD = "\x1b[1m";
export const DIM = "\x1b[2m";
export const REVERSE = "\x1b[7m";

export function color(name: ColorName): string {
  if (depth === "none") return "";
  const [rgb, idx, basic] = PALETTE[name];
  if (depth === "truecolor") return fgRGB(rgb[0], rgb[1], rgb[2]);
  if (depth === "ansi256") return fg256(idx);
  return `\x1b[${basic}m`;
}

export function paint(name: ColorName, text: string): string {
  if (depth === "none") return text;
  return color(name) + text + RESET;
}

/** A shader's own colour. Where the terminal cannot show it, the name still says it. */
export function paintHex(hex: string, text: string): string {
  if (depth !== "truecolor") return paint("accent", text);
  const [r, g, b] = [0, 2, 4].map((i) => parseInt(hex.slice(i, i + 2), 16));
  return fgRGB(r!, g!, b!) + text + RESET;
}

export function bold(text: string): string {
  return depth === "none" ? text : BOLD + text + RESET;
}

export function dim(text: string): string {
  return depth === "none" ? text : DIM + text + RESET;
}
