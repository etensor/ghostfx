#!/usr/bin/env bun
/**
 * Runs inside a throwaway preview window. Its whole job is to make the cursor
 * move: a cursor shader draws trails, ripples and sweeps *between* positions, so
 * a window sitting at a shell prompt shows almost none of what the stack does.
 * Full-screen effects need something to chew on too, hence the text.
 */

const LOREM = [
  "Lorem ipsum dolor sit amet, consectetur adipiscing elit, sed do",
  "eiusmod tempor incididunt ut labore et dolore magna aliqua. Ut",
  "enim ad minim veniam, quis nostrud exercitation ullamco laboris",
  "nisi ut aliquip ex ea commodo consequat. Duis aute irure dolor",
  "in reprehenderit in voluptate velit esse cillum dolore eu fugiat",
  "nulla pariatur. Excepteur sint occaecat cupidatat non proident,",
  "sunt in culpa qui officia deserunt mollit anim id est laborum.",
];

const out = (s: string) => process.stdout.write(s);
const moveTo = (row: number, col: number) => out(`\x1b[${row};${col}H`);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

const rows = () => process.stdout.rows ?? 24;
const cols = () => process.stdout.columns ?? 80;

function paint() {
  out("\x1b[2J\x1b[H");
  out("\x1b[1m  ghostfx preview\x1b[0m  \x1b[2m— your config is untouched · any key to close\x1b[0m\r\n\r\n");
  for (const line of LOREM) out(`  ${line}\r\n`);
  out("\r\n");
}

/** A horizontal sweep: long travel, the clearest look at a trail's shape. */
async function sweep(row: number, step: number, delay: number) {
  const width = Math.min(cols() - 4, 70);
  for (let c = 3; c < width; c += step) {
    moveTo(row, c);
    await sleep(delay);
  }
  for (let c = width; c > 3; c -= step) {
    moveTo(row, c);
    await sleep(delay);
  }
}

/** Diagonal travel, which separates shaders that handle only one axis well. */
async function diagonal(top: number, bottom: number, delay: number) {
  const width = Math.min(cols() - 6, 60);
  const span = bottom - top;
  for (let i = 0; i <= span; i++) {
    moveTo(top + i, 3 + Math.round((i / span) * width));
    await sleep(delay);
  }
  for (let i = span; i >= 0; i--) {
    moveTo(top + i, 3 + Math.round((i / span) * width));
    await sleep(delay);
  }
}

/** Big discontinuous jumps — the case where warp and boom shaders are loudest. */
async function jumps(top: number, bottom: number, delay: number) {
  const corners: Array<[number, number]> = [
    [top, 3],
    [bottom, Math.min(cols() - 4, 66)],
    [bottom, 3],
    [top, Math.min(cols() - 4, 66)],
  ];
  for (const corner of corners) {
    moveTo(corner[0], corner[1]);
    await sleep(delay);
  }
}

/** Short hops, the motion of actually typing. */
async function typing(row: number, delay: number) {
  for (let c = 3; c < Math.min(cols() - 4, 60); c += 1) {
    moveTo(row, c);
    await sleep(delay);
  }
}

async function main() {
  const restore = () => {
    out("\x1b[?25h\x1b[2J\x1b[H");
    process.exit(0);
  };

  if (process.stdin.isTTY) {
    process.stdin.setRawMode(true);
    process.stdin.resume();
    process.stdin.on("data", restore);
  }
  process.on("SIGINT", restore);
  process.on("SIGTERM", restore);
  process.stdout.on("resize", paint);

  paint();

  const top = 4;
  const bottom = Math.min(rows() - 2, top + LOREM.length + 1);

  for (;;) {
    await sweep(top + 1, 2, 22);
    await sleep(260);
    await diagonal(top, bottom, 30);
    await sleep(260);
    await jumps(top, bottom, 420);
    await sleep(260);
    await typing(bottom - 1, 45);
    await sleep(400);
  }
}

await main();

export {};
