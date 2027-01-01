# ghostfx

**Mix shaders for your [Ghostty](https://ghostty.org) terminal like you'd build a playlist.**

![Four shaders behind real code: a Julia set, a hydrogen atom, a Sierpinski zoom and the three-body problem](docs/backdrops.jpg)

Ghostty can run several shaders at once, each one drawing on top of the last. It looks
fantastic and it's a pain to set up: you edit a config file by hand, guess which of twenty
`.glsl` files does what, get the order wrong, reload, repeat. So you pick one look and
never touch it again.

ghostfx turns that into a list. Tick what you want, in the order you want it, and watch
your terminal change while you do it.

```
 ghostfx · ghostty 1.4.0                                              LIVE

  SHADERS   / search                       ▾a-z   cursor   screen   19 found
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
- **Find it fast.** Press `/` and type, or click a `cursor` or `screen` tag to list that kind first.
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

## Ask your agent

If you use [Claude Code](https://claude.com/claude-code), teach it ghostfx once:

```bash
ghostfx --install-skill
```

Then say it in your own words: *pimp my terminal*, *something retro and green*, *calmer*,
*put it back how it was*. It saves the look you have, picks shaders that go together and applies
them while you watch. Other agents can read [the same page](skills/ghostfx/SKILL.md).

## Colours

Some shaders take a colour. Press `c` on one in the stack to go through them, or name it:

```bash
ghostfx --set mandelbrot cursor_lambda@green   # these shaders, in this order
ghostfx --set cursor_lambda@ff8800             # any colour, as six hex digits
```

There is `yellow`, `amber`, `green`, `cyan`, `blue`, `purple`, `pink`, `red` and `white`, and
`cursor`, which follows your theme's cursor. `ghostfx --list --json` says which shaders take one.

## Add shaders

ghostfx installs [gtty-shaders](https://github.com/etensor/gtty-shaders), my own collection, which
keeps growing. That is where the ones in the picture live. Other collections are one command away:

```bash
ghostfx --add sahaj-b/cursor-shaders         # cursor trails, ripples and booms
ghostfx --add hackrdotsh/ghostty-shaders     # CRTs, bloom, glitches and more
ghostfx --add OWNER/REPO                     # any GitHub repo with .glsl files
```

Run the same command again to update one. Files of yours with the same name are never replaced.
You can also drop any `.glsl` file into `~/.config/ghostty/shaders/ghostty/` yourself.

## The details

<details>
<summary><b>Every key</b></summary>

| Key | Action |
|---|---|
| `↑` `↓` / `k` `j` | move the selection |
| `space` / `enter` | toggle — appends to the end of the stack, or removes |
| `/` | search by name; `enter` toggles, `esc` goes back to the full list |
| `t` | list cursor effects first, then screen effects first, then a-z |
| `K` `J` | move the selected entry earlier / later in the stack |
| `c` | next colour, for a shader in the stack that takes one |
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

With the mouse: click a circle to toggle a shader, a name to select it, or a tag to list that kind
first. To select text, hold `shift` while you drag.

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

Looks saved in [Afterglow](https://github.com/etensor/afterglow) are listed too, after yours. You
can load them, and `e` then `s` saves a copy here. ghostfx never changes Afterglow's files, and if you
both use a name, yours wins. Afterglow lists your presets the same way.

Your presets live in `~/.config/ghostfx/presets.json`. If a hand edit leaves that file
unparseable, ghostfx refuses to write to it rather than replace what is in there.

</details>

<details>
<summary><b>From scripts and aliases</b></summary>

```bash
ghostfx --list             # print the stack, every available shader and preset
ghostfx --list --json      # the same and more, for programs
ghostfx --preset showoff   # apply a saved preset and exit
ghostfx --set mandelbrot cursor_lambda@green   # replace the stack with these, in order
ghostfx --add              # suggest shader collections
ghostfx --add OWNER/REPO   # download one, or update it
ghostfx --save-preset NAME           # save the configured stack, replacing NAME
ghostfx --rename-preset OLD NEW
ghostfx --delete-preset NAME
ghostfx --clear            # remove every custom-shader line
ghostfx --revert           # restore the most recent backup
```

`--preset` is the scriptable one: bind it to a shell alias and switch looks without
opening anything. `--set` checks every name first. If one is wrong it changes nothing and
suggests what you may have meant.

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
<summary><b>Where added shaders go</b></summary>

`--add` clones the repository into `~/.config/ghostty/collections/OWNER/REPO` and links its
shaders into `~/.config/ghostty/shaders/ghostty/`. To remove a collection, delete its folder;
running `--add` for another one never touches it. It needs `git`.

[Afterglow](https://github.com/etensor/afterglow) uses the same folders, so a collection added
from either tool shows up in both.

Shaders run on your graphics card and cannot read your files, but they do see what is on
your terminal's screen and draw over it. Add collections you trust.

</details>

<details>
<summary><b>How colours work</b></summary>

A shader takes a colour when it has exactly one line like this:

```glsl
#define ACCENT vec3(1.00, 0.78, 0.20) // yellow
```

`cursor_lambda@green` is a copy of the shader with that line replaced, saved next to it as
`cursor_lambda@green.glsl`. It has to be a separate file: Ghostty only recompiles when the list of
shaders changes, not when a file does. The copies are made when something asks for them and
refreshed by `--add`. A file of yours with that name is never overwritten.

They are ordinary shader files, so Afterglow and Ghostty itself can use them too.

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

It has 251 tests (`bun test`), many of them there to protect your config file. If something
breaks or you have an idea, [open an issue](https://github.com/etensor/ghostfx/issues).

MIT licensed.
