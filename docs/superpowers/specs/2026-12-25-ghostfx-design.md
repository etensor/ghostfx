# ghostfx — design

**Date:** 2026-12-25
**Status:** awaiting approval

A terminal UI for composing Ghostty's stacked GLSL shaders. Open it, tick the
shaders you want in the order you want them, see the result immediately, close it.

---

## Intent and why

Ghostty applies `custom-shader` lines cumulatively, in file order. Composing a
look therefore means hand-editing a config file, remembering which of 18 `.glsl`
files does what, getting the order right, and reloading — every time you want a
different mood. The friction means you pick a stack once and leave it.

The goal is to make the shader stack a thing you change *on demand*, the way you'd
change a playlist. "Upgrade my terminal as I see fit for the moment."

Secondary, and real: this is a public repo. Ghostty's shader stacking is
underexposed and there is no tool for it. A small, dependency-free, readable tool
is worth sharing.

## Goals

- Tick multiple shaders; **the order you tick them in becomes the stack order**,
  visible on screen as you build it.
- Preview the literal config lines that will be written, before writing them.
- Write `~/.config/ghostty/config.ghostty` surgically — every comment, blank line
  and section header byte-identical.
- Apply and reload the running terminal without leaving the TUI.
- Save and recall named stacks.
- Invocable as `ghostfx` from anywhere.

## Non-goals

- Editing GLSL. Not an editor, not a compiler.
- Managing any config key other than `custom-shader`. No theme or font editing.
- Per-tab or per-split shaders — **impossible**; Ghostty 1.4 has no per-surface
  config and `custom-shader` is process-wide.
- Fetching or updating the shader collection (`git pull` stays manual).
- Real GLSL validation. See "Validation is a heuristic" below.

## Anti-goals

Things that would make this a failure even if every feature worked:

- **Mangling the config.** `config.ghostty` is 90 hand-organised, commented lines
  across five titled sections. If the tool reflows it, reorders it, strips a
  comment, or truncates it on a crash, the tool is a net negative regardless of
  how good the UI is. This is the dominant design constraint.
- **Slow to open.** If it takes a second to start, it stops being something you
  reach for mid-thought.
- **Modal.** If you have to remember which mode you're in, it failed.

## Constraints (all verified on this machine)

| Fact | Consequence |
|---|---|
| Config lives at `~/.config/ghostty/config.ghostty`, **not** `config` | Hardcoded default must be `config.ghostty`; `config` does not exist |
| Config stores paths **relative** to `~/.config/ghostty/` | Preserve relative form on write, even though `+show-config` echoes absolute |
| Shaders chain: first line gets the raw terminal, each next gets the previous one's output | **Last line = outermost layer.** "Move down" = "applied later / on top" |
| `custom-shader-animation = true` also present | Splice regex must not match it |
| D-Bus `reload-config` works, exit 0 | Reload without stealing focus |
| `gtk-single-instance = true`, one process | All tabs share one pipeline |
| CLI `--custom-shader=path` **appends** to config's chain | Can't override, only extend… |
| CLI `--custom-shader=` (empty) **resets** the chain | …unless you reset first. Enables independent per-window stacks |
| 18 shaders present; dir is a git clone with untracked local additions | Enumerate at runtime, never hardcode |
| `cursor_lighting.glsl` contains the literal text `404: Not Found` | A broken shader kills the **whole** pipeline, not just itself |
| `~/.local/bin` is on `$PATH`; Bun 1.3.14 | Install by symlink, no packaging needed |

## Approaches considered

**Hand-rolled on Bun, zero dependencies — chosen.** The entire UI is one screen:
a list, order badges, a detail line, a config preview. That is raw-mode stdin plus
a render function. ~30 ms startup, total control over the layout, and a repo a
stranger can read top to bottom. The cost is writing the terminal plumbing (alt
screen, raw mode, resize, cleanup) by hand — roughly 150 lines of well-trodden code.

**Ink (React for CLI).** Nicer to express reorder logic in, large ecosystem. Costs
~300 ms startup and a `node_modules` tree, for a tool whose entire job is rewriting
three lines of text. The startup cost directly undermines "reach for it mid-thought."

**OpenTUI (`@opentui/core`).** The prior session's leading candidate. Dropped: the
Zig-backed renderer buys nothing for one static screen, and the young API is a
liability in a tool meant to be readable by others.

**`@clack/prompts`.** Fast and tiny, but a linear prompt flow cannot show a
persistent ordered stack that updates as you tick — which is the entire point.

Decided by the user: hand-rolled on Bun.

## Features (v1)

Chosen by the user: live mode, presets, class detection. Added as my call, with
reasons:

- **Backup before first write** — non-negotiable when the target is a hand-maintained
  config. Costs nothing.
- **Broken-shader detection and a panic key** — *because* live mode is in. With live
  reload on, ticking `cursor_lighting.glsl` silently kills every shader at once with
  no indication which toggle did it. A few lines of code each.
- **Throwaway window (`w`)** — fell out of verifying the per-window question. Near-free.

### Live mode

On by default. Every toggle writes the config and fires the D-Bus reload, debounced
200 ms so rapid ticking doesn't thrash. `L` toggles it off, in which case `a` applies
on demand. A `LIVE` indicator sits in the header so the state is never ambiguous.

### Throwaway window (`w`)

Launches a second Ghostty process with the currently ticked stack and **no writes to
the config at all**:

```
ghostty --gtk-single-instance=false --custom-shader= \
        --custom-shader=<a> --custom-shader=<b> -e <demo>
```

`<demo>` is a small script that prints lorem ipsum and then deliberately moves the
cursor — jumps, sweeps, line ends — because a static window reveals nothing about a
cursor trail; the trail only exists in motion.

Caveats, stated in the help overlay: it's a separate process, so it gets its own
taskbar entry and its own tab group, and it costs a second Ghostty's memory. It
inherits the rest of `config.ghostty`; only the shaders differ.

### Presets

`~/.config/ghostfx/presets.json`. `s` saves the current stack under a typed name,
`1`–`9` load by index. Also non-interactive: `ghostfx --preset showoff` applies and
exits, which makes presets scriptable.

### Class detection

Each shader is tagged by reading its source:

- `cursor` — references `iCurrentCursor`, `iPreviousCursor`, or `iTimeCursorChange`
- `screen` — anything else (full-screen post-processing)
- `broken` — see below

When a `screen` shader sits *before* a `cursor` shader in the stack, show a
non-blocking hint that screen effects usually go last, so their treatment also
covers the cursor trail. A hint, never a block — putting `crt` first to keep the
trail crisp is a legitimate choice.

### Validation is a heuristic

A shader is flagged `broken` if it is under 50 bytes, lacks a `mainImage(` entry
point, or looks like HTML or an HTTP error body. That catches the real failure mode
on disk today (a truncated download) and nothing more.

It is explicitly **not** a GLSL compile. A real one needs a GL context, and Ghostty's
ShaderToy dialect (no `#version`, implicit uniforms) would make `glslangValidator`
false-positive on every working shader. Out of scope, stated in the README so nobody
expects otherwise.

## Screen

```
┌─ ghostfx ──────────────────────────── ghostty 1.4.0 · LIVE ─┐
│                                                             │
│  SHADERS                                          18 found  │
│    ●  cursor_warp                   ①   cursor              │
│  ▸ ○  cursor_blaze                      cursor              │
│    ○  cursor_sweep                      cursor              │
│    ●  ripple_rectangle_cursor       ②   cursor              │
│    ○  crt                               screen   ⚡          │
│    ✗  cursor_lighting                   broken              │
│                                                             │
│  cursor_blaze.glsl · 7.6 KB · cursor effect                 │
│                                                             │
│  will write:                                                │
│    custom-shader = shaders/ghostty/cursor_warp.glsl         │
│    custom-shader = shaders/ghostty/ripple_rectangle_cursor.glsl │
│                                                             │
│  space toggle · J/K order · w window · s save · ? help      │
└─────────────────────────────────────────────────────────────┘
```

The tick mark *is* the position number — that's how tick order stays visible without
a second pane. The "will write" block is the order preview, showing the literal lines
destined for the config.

Colour: truecolor, accented with the user's own cursor amber (`#eab308`) against
their background (`#0f111a`), degrading to 256- and 16-colour when `COLORTERM` says so.

### Keys

| Key | Action |
|---|---|
| `↑` `↓` / `k` `j` | move selection |
| `space` / `enter` | toggle — appends to the end of the stack, or removes |
| `K` `J` | nudge the selected stack entry up / down |
| `L` | toggle live mode |
| `a` | apply now (when live is off) |
| `w` | throwaway window with the current stack |
| `s` | save preset |
| `1`–`9` | load preset |
| `0` | panic — clear the stack and reload |
| `r` | re-read the shader directory |
| `?` | help overlay |
| `q` / `esc` | quit |

## How the config gets written

The part that can destroy data, so it is specified exactly.

1. Read `config.ghostty` as an array of lines, preserving the original line ending
   and trailing-newline state.
2. Find every index matching `/^\s*custom-shader\s*=/`. This deliberately does not
   match `custom-shader-animation = true`, since `-animation` follows the key name
   rather than `=`.
3. If matches exist: replace the **first** match with the new block and delete the
   remaining matches. The block therefore keeps its position in the file rather than
   migrating to the end.
4. If none exist: append at EOF, preceded by a blank line if one isn't already there.
5. Empty stack: delete all matching lines and leave no stray blank.
6. Paths are written **relative** to `~/.config/ghostty/`.
7. Write to a temp file in the same directory, `fsync`, then `rename()` over the
   original. An atomic swap — a crash mid-write cannot leave a torn config. This
   matters specifically because live mode writes often.
8. Before the first write of each run (once per run, not per keystroke), copy the
   config to `~/.local/state/ghostfx/backups/config.ghostty.<ISO8601>`, keeping the
   10 most recent. `ghostfx --revert` lists them and restores the newest.

### Edge cases

Settled as my calls while reviewing this document as a builder:

- **A stack entry whose file is gone.** The config can reference a path no longer on
  disk. It appears in the list as a ticked `missing` entry rather than being silently
  dropped — otherwise you'd have a broken pipeline and nothing on screen explaining why.
  Untickable to re-add once removed.
- **No config file.** Exit with a clear message naming the path it looked for. Don't
  create one; this tool edits a config, it doesn't own it.
- **No shader directory, or empty.** Render an empty state pointing at the upstream
  collection, rather than an empty box.
- **Terminal too small.** Below roughly 60×20, show a single "needs a bigger window"
  line instead of a broken layout.
- **More shaders than rows.** The list scrolls within a viewport, keeping the selection
  in view. Already needed at 18 shaders in a short window.

## Shape of the code

```
src/
  cli.ts        entry, arg parsing (--preset, --list, --revert, --no-live)
  config.ts     read / splice / atomic write / backup       ← the dangerous part
  shaders.ts    enumerate, classify, heuristic-validate
  ghostty.ts    D-Bus reload, throwaway-window launch
  presets.ts    JSON sidecar
  ui/
    term.ts     raw mode, alt screen, resize, restore-on-exit
    render.ts   state → string
    app.ts      state machine and key handling
  demo.ts       the lorem-ipsum cursor dance for throwaway windows
```

**Testing.** `config.ts` carries the data-loss risk and gets real tests, with the
user's actual 90-line config copied into `test/fixtures/` as a fixture, asserting
that everything except the shader lines comes out byte-identical — including the scattered-lines case, the
no-lines case, and the empty-stack case. `shaders.ts` classification gets tests
against the real 18 files. `render.ts` gets string assertions. `ghostty.ts` takes
its spawn function by injection so the D-Bus and window-launch paths are testable
without side effects. No tests for the raw-mode plumbing.

**Portability.** D-Bus is Linux-only. Where it's unavailable the tool still writes
the config and tells you to press `ctrl+shift+r`, so the repo is useful to macOS
users rather than broken for them.

## Install

Repo at `/home/etensor/claudex/ghostfx`, public on GitHub, MIT.

```bash
git clone … && cd ghostfx && ./install.sh    # symlinks ~/.local/bin/ghostfx
```

The entry point is a `#!/usr/bin/env bun` script; no build step and no
`node_modules`. `bun build --compile` stays available for anyone wanting a
standalone binary.

## Left to the builder

- Exact box-drawing and colour ramp, within the layout above.
- Whether shader descriptions come from parsing the leading comment block or a
  bundled JSON map. Most files lead with license text rather than a description, so
  showing nothing is acceptable and preferable to showing a URL.
- The `⚡ heavy` tag's threshold (file size and loop count are both weak proxies).
  Advisory only; drop it if it can't be made honest.
- The demo script's exact cursor choreography.

## Vision, explicitly not v1

**An in-TUI live preview** — a panel showing lorem ipsum with the shader stack
actually running on it, animated, inside the TUI. Doing it properly means a headless
EGL context via `bun:ffi`, rendering the chain to a framebuffer, reading pixels back,
and downsampling to half-block characters each frame. That's a larger project than
this whole tool, and it is recorded here as a direction, not a task. The throwaway
window is the pragmatic stand-in: same shaders, same GPU, real cursor motion, in a
separate window instead of a panel.
