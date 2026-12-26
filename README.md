# ghostfx

A terminal UI for stacking [Ghostty](https://ghostty.org)'s GLSL shaders.

Ghostty applies `custom-shader` lines cumulatively, so a look is a *stack*, not a
choice. Editing that stack by hand means remembering which of twenty `.glsl` files
does what, getting the order right, and reloading. ghostfx makes it a thing you
change on demand.

```
 ghostfx · ghostty 1.4.0                                              LIVE

  SHADERS                                                         19 found
   ○ bloom                             screen
 ▸ ● crt                            ①  screen
   ○ cursor_blaze                      cursor
   ○ cursor_lighting                   broken
   ● cursor_warp                    ②  cursor
   ○ inside-the-matrix                 screen

  crt.glsl · 9.0 KB · screen effect

  custom-shader = shaders/ghostty/crt.glsl
  custom-shader = shaders/ghostty/cursor_warp.glsl

  ↑ screen effects usually go last
  2 passes · presets: 1 focus 2 showoff

  space toggle · J/K order · w window · s save · p presets · ? help · q quit
```

The tick mark is the position number, so the order you tick things in *is* the
order they are applied, and you can see it while you build it. The block above
the status line is the literal text destined for your config.

## Install

Needs [Bun](https://bun.sh). No other dependencies — not a transitive one.

```bash
git clone https://github.com/etensor/ghostfx
cd ghostfx && ./install.sh
```

That symlinks `src/cli.ts` into `~/.local/bin/ghostfx`, and the bundled backdrops
into `~/.config/ghostty/shaders/ghostty/`. A shader already there under the same name
is left alone. There is no build step.

## Order matters, and this is the rule

The first `custom-shader` line receives the raw terminal image. Each line after it
receives the **previous shader's output**. So the last line is the outermost layer.

In practice: put cursor effects first and screen effects last, and the screen
effect also covers the cursor trail drawn before it. Put `crt` first instead and
your trail stays crisp and un-scanlined. Both are legitimate — ghostfx hints at the
usual order and never enforces it.

## Keys

| Key | Action |
|---|---|
| `↑` `↓` / `k` `j` | move the selection |
| `space` / `enter` | toggle — appends to the end of the stack, or removes |
| `K` `J` | move the selected entry earlier / later in the stack |
| `L` | live mode: write and reload on every change |
| `a` | apply now (when live is off) |
| `w` | throwaway window running this stack, config untouched |
| `s` | save the current stack as a preset; `enter` alone saves back to the loaded one |
| `p` | manage presets |
| `1`–`9` | load a preset |
| `0` | clear the stack and apply |
| `r` | re-read the shader directory |
| `?` | help |
| `q` / `esc` | quit |

## Presets

`p` opens the manager. It shows what each preset contains and flags any shader that
has since gone missing.

| Key | Action |
|---|---|
| `enter` | load it, and stay here, so you can flick through looks |
| `e` | edit: load it and go to the stack; `s` `enter` saves it back |
| `u` | update it to the current stack |
| `r` | rename |
| `d` | delete |
| `esc` | back |

Deleting, updating and saving over a different preset ask first. In the status line
the loaded preset is bold, with a `*` once the stack has drifted from it.

They live in `~/.config/ghostfx/presets.json`. If a hand edit leaves that file
unparseable, ghostfx refuses to write to it rather than replace what is in there.

## Non-interactive

```bash
ghostfx --list             # print the stack, every available shader and preset
ghostfx --preset showoff   # apply a saved preset and exit
ghostfx --save-preset NAME           # save the configured stack, replacing NAME
ghostfx --rename-preset OLD NEW
ghostfx --delete-preset NAME
ghostfx --clear            # remove every custom-shader line
ghostfx --revert           # restore the most recent backup
```

`--preset` is the scriptable one: bind it to a shell alias and switch looks without
opening anything.

## Throwaway windows

`w` opens a *separate* Ghostty process running only the shaders you have ticked,
with your config untouched:

```
ghostty --gtk-single-instance=false --custom-shader= --custom-shader=… -e <demo>
```

The bare `--custom-shader=` matters: without it, CLI shaders **append** to whatever
your config already set, and you would see your config's stack plus the new one. The
window runs a demo that prints lorem ipsum and then throws the cursor around —
cursor shaders only draw between positions, so a window sitting at a prompt shows
you almost nothing.

Caveats: it is a separate process, so it gets its own taskbar entry and its own
tabs, and it costs a second Ghostty's memory. Everything other than the shaders
comes from your normal config.

## Per-tab shaders

Not possible. `custom-shader` is process-wide and Ghostty has no per-surface
configuration, so every tab and split in one instance shares a pipeline. Per-window
works only by running a second instance, which is what `w` does.

## Your config is edited surgically

`ghostfx` rewrites nothing but the `custom-shader` lines. Comments, blank lines,
section headers, line-ending style, and whether the file ends with a newline all
survive byte-identical — the file is never round-tripped through a parser. Clearing
the stack and restoring it returns the original bytes exactly, which matters because
live mode performs that cycle on every toggle.

Writes go to a temp file and are renamed over the target, so an interrupted write
cannot leave a torn config. The first write of each run copies your config to
`~/.local/state/ghostfx/backups/`, keeping the last ten; `--revert` restores the
newest.

Two things are deliberately left alone: `custom-shader-animation`, which is a
different key, and any `# custom-shader = …` line you have commented out on purpose.

## About "broken"

A shader is flagged `broken` if it is implausibly small, has no `mainImage(` entry
point, or looks like HTML or an HTTP error body. That catches the failure mode that
actually happens — a download that saved an error page as `.glsl` — and it matters
because Ghostty compiles the chain as one pipeline, so a single bad file takes every
other shader down with it.

A shader that reads the cursor is taken for a cursor effect. If yours is really a
backdrop, a `// ghostfx: screen` comment says so.

This is **not** a GLSL compile. A real one needs a GL context, and Ghostty's
ShaderToy dialect (no `#version`, implicit uniforms) makes `glslangValidator`
false-positive on perfectly good shaders. A shader ghostfx calls fine can still fail
to compile.

## Shaders

ghostfx reads whatever `.glsl` files are in `~/.config/ghostty/shaders/ghostty/`, so it
picks up anything you add. Four come with it.

![mandelbrot, orbitals, sierpinski and threebody running in Ghostty](docs/backdrops.jpg)

| Shader | What is going on | What typing does |
|---|---|---|
| `mandelbrot` | the Julia set of a point riding the edge of the Mandelbrot set, with a map in the corner | moves the point, so the fractal reshapes as you cross a line |
| `orbitals` | a hydrogen atom moving through 2p 3d 4f 5d 4p 3s, sloshing between states | emits a photon in a Balmer-line colour; the cloud flares as it passes |
| `sierpinski` | an endless zoom, drawn by testing `u AND v == 0` bit by bit | sends a shock out from the cursor |
| `threebody` | the figure-eight solution to the three-body problem, with its gravitational field | the cursor is a fourth mass, heavier for a moment on each key |

They take their colours from your theme, draw only on empty background, and dim
around text. Each has its knobs at the top of the file, `STRENGTH` first. Put them
after cursor effects. At 1080p on an Intel HD 530 they cost 5 to 11 ms a frame, so run
one at a time on integrated graphics.

More to add:

- [sahaj-b/ghostty-cursor-shaders](https://github.com/sahaj-b/ghostty-cursor-shaders) — cursor effects
- [m-ahdal/ghostty-shaders](https://github.com/m-ahdal/ghostty-shaders) — screen effects

## Platforms

Linux, where the reload goes over D-Bus and needs no window focus. Elsewhere the
config is still written correctly and ghostfx tells you to reload by hand
(`ctrl+shift+r`, or `cmd+shift+,` on macOS).

## License

MIT
