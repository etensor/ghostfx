# ghostfx

**Mix shaders for your [Ghostty](https://ghostty.org) terminal like you'd build a playlist.**

![Four of the bundled shaders behind real code: a Julia set, a hydrogen atom, a Sierpinski zoom and the three-body problem](docs/backdrops.jpg)

Ghostty can run several shaders at once, each one drawing on top of the last. It looks
fantastic and it's a pain to set up: you edit a config file by hand, guess which of twenty
`.glsl` files does what, get the order wrong, reload, repeat. So you pick one look and
never touch it again.

ghostfx turns that into a list. Tick what you want, in the order you want it, and watch
your terminal change while you do it.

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

- **The order you tick is the order they run.** The numbers show it as you go.
- **Live mode** applies every change right away. Or press `w` to try a mix in a throwaway
  window first.
- **Presets** for the moods you come back to: `ghostfx --preset focus`.
- **It respects your config.** Only the shader lines change; comments, spacing and
  everything else stay exactly as you left them, with backups in case.
- **It spots broken shaders** before one bad download takes all the others down.

## Try it

You need Ghostty and [Bun](https://bun.sh). There are no other dependencies and no build step.

```bash
git clone https://github.com/etensor/ghostfx
cd ghostfx && ./install.sh
ghostfx
```

Press `space` to pick shaders, `L` for live mode and `?` for help. If you regret everything,
`ghostfx --revert` brings back your previous config.

Reloading on its own works on Linux. On macOS the config is written the same way, but you
reload it yourself with `cmd+shift+,`.

## The four backdrops

These come with it. They react to your typing and stay out of the way of your text.

| Shader | What is going on | What typing does |
|---|---|---|
| `mandelbrot` | the Julia set of a point riding the edge of the Mandelbrot set, with a map in the corner | moves the point, so the fractal reshapes as you cross a line |
| `orbitals` | a hydrogen atom moving through 2p 3d 4f 5d 4p 3s, sloshing between states | emits a photon in a Balmer-line colour; the cloud flares as it passes |
| `sierpinski` | an endless zoom, drawn by testing `u AND v == 0` bit by bit | sends a shock out from the cursor |
| `threebody` | the figure-eight solution to the three-body problem, with its gravitational field | the cursor is a fourth mass, heavier for a moment on each key |

They take their colours from your theme, draw only on empty background, and dim around text.
Each has its knobs at the top of the file, `STRENGTH` first. At 1080p on an Intel HD 530 they
cost 5 to 11 ms a frame, so run one at a time on integrated graphics.

## The three cursor effects

Each one draws a different part of a jump, so they work alone or stacked.

![The three cursor shaders alone, and stacked together](docs/cursors.png)

| Shader | The part it draws | What typing does |
|---|---|---|
| `cursor_rain` | the wake: cells along the path turn to glyphs, and code drips from them | sheds a glyph or two |
| `cursor_circuit` | the route: a circuit-board track with 45° bends, and a pulse running down it | nothing |
| `cursor_lock` | the arrival: brackets swing in and snap shut around the cursor | a small nudge |

They use your theme's green and your cursor's colour, on dark and light themes. For all three,
tick them in that order and put any screen effect last. At 1080p on the same HD 530 each costs
1 to 3 ms a frame while it plays, about 7.5 ms for the stack, and under 1 ms each the rest of the time.

ghostfx picks up any `.glsl` file in `~/.config/ghostty/shaders/ghostty/`. Two good places to find more:
[sahaj-b/ghostty-cursor-shaders](https://github.com/sahaj-b/ghostty-cursor-shaders) for cursor effects and
[m-ahdal/ghostty-shaders](https://github.com/m-ahdal/ghostty-shaders) for screen effects.

## The details

<details>
<summary><b>Every key</b></summary>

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

</details>

<details>
<summary><b>Managing presets</b></summary>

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

</details>

<details>
<summary><b>From scripts and aliases</b></summary>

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

</details>

<details>
<summary><b>Why order matters</b></summary>

The first `custom-shader` line receives the raw terminal image. Each line after it
receives the **previous shader's output**. So the last line is the outermost layer.

In practice: put cursor effects first and screen effects last, and the screen
effect also covers the cursor trail drawn before it. Put `crt` first instead and
your trail stays crisp and un-scanlined. Both are legitimate — ghostfx hints at the
usual order and never enforces it.

</details>

<details>
<summary><b>How throwaway windows work</b></summary>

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

</details>

<details>
<summary><b>Can I have a different shader per tab?</b></summary>

Not possible. `custom-shader` is process-wide and Ghostty has no per-surface
configuration, so every tab and split in one instance shares a pipeline. Per-window
works only by running a second instance, which is what `w` does.

</details>

<details>
<summary><b>What happens to my config file</b></summary>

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

</details>

<details>
<summary><b>What "broken" means</b></summary>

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

</details>

## How it was made

I wanted this tool, so I gave the same idea to two coding agents to see what each would do
with it. ghostfx is the one I made with help from Claude: I decided what it should do and
what it must never touch, and it helped me build it. The other one, made with Codex, is
[Afterglow](https://github.com/etensor/afterglow). They ended up with quite different
personalities, so I kept both.

It has 184 tests (`bun test`), many of them there to protect your config file. If something
breaks or you have an idea, [open an issue](https://github.com/etensor/ghostfx/issues).

MIT licensed.
