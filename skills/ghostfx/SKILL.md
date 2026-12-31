---
name: ghostfx
description: Change how the user's Ghostty terminal looks by picking and stacking shaders with the ghostfx command, live. Use when the user says "pimp my terminal", "change my terminal shaders", "change my terminal's look", "make my terminal retro / matrix / CRT / calmer / green", asks for a new cursor effect or backdrop, wants their terminal to react to music, or wants the previous look back.
---

# ghostfx

`ghostfx` sets the stack of shaders Ghostty runs, and reloads it. The user sees the result
in the terminal they are reading you in, so act, then talk.

If `ghostfx` is not on PATH, tell the user how to get it (https://github.com/etensor/ghostfx) and stop.
Never edit the Ghostty config yourself. ghostfx keeps backups and touches only the shader lines.

## 1. Look

```bash
ghostfx --list --json
```

- `stack`: what is on now, in order. `preset`: the saved look it matches, or null.
- `shaders`: `name`, `class`, `about`, `collection`, `takesColour`. Use only `cursor` and `screen` ones.
- `colours`: what works after `@`. Six hex digits work too.
- `presets`: saved looks. Ones with `source: "afterglow"` are read only. Skip any with `missing` entries.
- `liveReload`: false means the user has to reload by hand.

## 2. Keep what they have

If `stack` is not empty and `preset` is null, save it first, under a name not in `presets`:

```bash
ghostfx --save-preset before
```

It replaces a preset of the same name without asking, so check. `before-2` is fine.

## 3. Choose

Build it in this order. The first shader is the innermost, the last covers everything:

1. At most one backdrop (class `screen`, a scene drawn behind the text).
2. One to three cursor effects (class `cursor`).
3. Screen effects last (class `screen`, such as CRT, bloom or VHS), one or two.

- Follow the words they used. "Retro" is a CRT and green or amber. "Matrix" is falling glyphs in green.
  "Calm" is one cursor effect and nothing else.
- Give the shaders with `takesColour` one colour, or two that go together. `cursor` follows their theme.
- Match shaders by `about` and name. If neither says enough, read the opening comment of the file in
  `~/.config/ghostty/shaders/ghostty/`.
- Check the background with `ghostty +show-config | grep '^background ='` (nothing means the dark default).
  On a light one, skip CRTs and `fibonacci`, `acid`, `tunnel` and `halftone`, and choose a deep colour as
  hex: the named ones are made for dark terminals.
- Every shader is a full pass over the window on every frame. On integrated graphics, or on a laptop when
  you cannot tell, stay at three or fewer, with one backdrop at most.
- Text has to stay readable. When unsure, use fewer.

## 4. Apply

```bash
ghostfx --set mandelbrot cursor_lambda@green bettercrt
```

It replaces the whole stack and reloads. If a name is wrong it changes nothing and suggests others.

## 5. Tell them

One or two sentences: what they got, and how to go back. `ghostfx --preset before` returns to the look
you saved, or `ghostfx --clear` if there was none. `ghostfx --revert` undoes only the last change. If the output says to reload, pass that on.

Then adjust to what they say: `--set` again with one thing changed. When they like it, offer to save it
with `--save-preset NAME`.

## More

- More shaders: `ghostfx --add` lists collections and `ghostfx --add OWNER/REPO` downloads one. It fetches
  code from GitHub that will draw over their terminal, so tell them which one and why before you run it.
- Music: if `afterglow` is on PATH, `afterglow launch shell NAME --audio` opens a new window that moves with
  what is playing. NAME can be a ghostfx preset with a lowercase name. `launch claude` and `launch codex`
  open an agent in it. It is a new window, so ask first.
