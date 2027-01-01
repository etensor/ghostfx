/**
 * Raw-mode plumbing. The one hard requirement: never leave the terminal in raw
 * mode or on the alternate screen, whatever happens — a crashed TUI that eats
 * your shell is worse than no TUI at all. Restoration is registered for normal
 * exit, both interrupt signals, and uncaught throws.
 */

const ALT_ON = "\x1b[?1049h";
const ALT_OFF = "\x1b[?1049l";
const CURSOR_HIDE = "\x1b[?25l";
const CURSOR_SHOW = "\x1b[?25h";
// Presses and the wheel only, with coordinates that survive a window wider than 223 columns.
const MOUSE_ON = "\x1b[?1000h\x1b[?1006h";
const MOUSE_OFF = "\x1b[?1006l\x1b[?1000l";
const CLEAR = "\x1b[2J\x1b[H";

let active = false;

export function size(): { width: number; height: number } {
  return {
    width: process.stdout.columns ?? 80,
    height: process.stdout.rows ?? 24,
  };
}

export function enterAlt(): void {
  if (active) return;
  active = true;
  process.stdout.write(ALT_ON + CURSOR_HIDE + MOUSE_ON + CLEAR);
  if (process.stdin.isTTY) process.stdin.setRawMode(true);
  process.stdin.resume();

  process.on("exit", exitAlt);
  process.on("SIGINT", () => {
    exitAlt();
    process.exit(130);
  });
  process.on("SIGTERM", () => {
    exitAlt();
    process.exit(143);
  });
  process.on("uncaughtException", (err) => {
    exitAlt();
    console.error(err);
    process.exit(1);
  });
}

export function exitAlt(): void {
  if (!active) return;
  active = false;
  if (process.stdin.isTTY) process.stdin.setRawMode(false);
  process.stdin.pause();
  process.stdout.write(MOUSE_OFF + CURSOR_SHOW + ALT_OFF);
}

/**
 * Each line is erased just before it is redrawn. Lines are not padded, so without
 * the erase a shorter line leaves the tail of the previous one behind it. Erasing
 * afterwards would be wrong too: a line exactly as wide as the window leaves the
 * cursor parked on its last column, which the erase would then eat.
 *
 * The 2026 pair asks for the frame to be shown all at once. Terminals that do not
 * know it ignore it.
 */
export function frameBytes(frame: string, height: number): string {
  const lines = frame.split("\n");
  const body = lines.map((line) => "\x1b[2K" + line).join("\r\n");
  const below = lines.length < height ? "\r\n\x1b[J" : "";
  return "\x1b[?2026h\x1b[H" + body + below + "\x1b[?2026l";
}

export function draw(frame: string): void {
  process.stdout.write(frameBytes(frame, size().height));
}

/**
 * Decodes the escape sequences worth distinguishing into stable names, so the
 * reducer never sees raw bytes. Anything else is passed through as-is.
 *
 * A left click becomes "click COLUMN ROW", counted from 0. Other mouse reports
 * (releases, other buttons) become "mouse", which nothing acts on.
 */
export function decodeKey(data: string): string {
  const mouse = data.match(/^\x1b\[<(\d+);(\d+);(\d+)([Mm])$/);
  if (mouse) {
    const [, button, column, row, kind] = mouse;
    if (kind === "M" && button === "0") return `click ${Number(column) - 1} ${Number(row) - 1}`;
    if (kind === "M" && button === "64") return "wheel-up";
    if (kind === "M" && button === "65") return "wheel-down";
    return "mouse";
  }
  switch (data) {
    case "\x1b[A":
      return "up";
    case "\x1b[B":
      return "down";
    case "\x1b[C":
      return "right";
    case "\x1b[D":
      return "left";
    case "\r":
    case "\n":
      return "enter";
    case "\x1b":
      return "escape";
    case "\x7f":
    case "\b":
      return "backspace";
    case "\x1b[3~":
      return "delete";
    case "\x15":
      return "ctrl-u";
    case " ":
      return "space";
    case "\x03":
      return "ctrl-c";
    default:
      return data;
  }
}

/**
 * stdin arrives in chunks, not keypresses: typing fast, pasting, or piping input
 * all deliver several keys in one read. Splitting here means the reducer sees one
 * key at a time no matter how they were delivered.
 */
export function splitKeys(data: string): string[] {
  const keys: string[] = [];
  let i = 0;
  while (i < data.length) {
    if (data[i] === "\x1b" && data[i + 1] === "[") {
      // CSI: ESC [ parameters, terminated by a final byte in @-~.
      let end = i + 2;
      while (end < data.length && !/[@-~]/.test(data[end]!)) end++;
      keys.push(decodeKey(data.slice(i, end + 1)));
      i = end + 1;
    } else {
      keys.push(decodeKey(data[i]!));
      i++;
    }
  }
  return keys;
}

/**
 * A sequence can be cut in two by the end of a read. Its second half would be
 * taken for typing, and in a mouse report that is mostly digits, which load
 * presets and clear the stack. So an unfinished one waits for the next chunk.
 */
export function keyReader(): (chunk: string) => string[] {
  let held = "";
  return (chunk) => {
    const data = held + chunk;
    held = data.match(/\x1b\[[0-9;<]*$/)?.[0] ?? "";
    return splitKeys(data.slice(0, data.length - held.length));
  };
}

export function onKey(cb: (key: string) => void): () => void {
  const read = keyReader();
  const handler = (chunk: Buffer | string) => {
    for (const key of read(chunk.toString())) cb(key);
  };
  process.stdin.on("data", handler);
  return () => process.stdin.off("data", handler);
}

export function onResize(cb: () => void): () => void {
  process.stdout.on("resize", cb);
  return () => process.stdout.off("resize", cb);
}
