#!/usr/bin/env bun
import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";

import {
  backupConfig,
  listBackups,
  pruneBackups,
  readShaderPaths,
  spliceShaderLines,
  writeConfigAtomic,
} from "./config";
import { SUGGESTED, addCollection, parseRepo } from "./collections";
import { COLOUR_NAMES, makeVariants, refreshVariants } from "./colours";
import { canReload, ghosttyVersion, launchThrowaway, reloadConfig, spawnReal } from "./ghostty";
import {
  classifySource,
  listShaders,
  missingShader,
  resolveNames,
  shaderFor,
  stackIndex,
  type Shader,
} from "./shaders";
import { allPresets, deletePreset, renamePreset, samePaths, savePreset } from "./presets";
import { installSkill } from "./skill";
import { handleKey } from "./ui/app";
import { render, type AppState } from "./ui/render";
import { draw, enterAlt, exitAlt, onKey, onResize, size } from "./ui/term";

const VERSION = "0.1.0";
const KEEP_BACKUPS = 10;
const APPLY_DEBOUNCE_MS = 200;
const REDRAW_AFTER_RELOAD_MS = 250;

const XDG_CONFIG = process.env["XDG_CONFIG_HOME"] ?? join(homedir(), ".config");
/** Ghostty used to call its config `config`, and still reads it. Most people have that one. */
function defaultConfig(): string {
  const [current, older] = ["config.ghostty", "config"].map((f) => join(XDG_CONFIG, "ghostty", f)) as [string, string];
  return !existsSync(current) && existsSync(older) ? older : current;
}
const XDG_STATE = process.env["XDG_STATE_HOME"] ?? join(homedir(), ".local", "state");

interface Options {
  configPath: string;
  shaderDir: string;
  presetsPath: string;
  /** Afterglow's saved looks. Only ever read. */
  vibesDir: string;
  stateDir: string;
  live: boolean;
  json: boolean;
  command:
    | "tui"
    | "add"
    | "list"
    | "clear"
    | "revert"
    | "help"
    | "version"
    | "preset"
    | "set"
    | "installSkill"
    | "savePreset"
    | "deletePreset"
    | "renamePreset";
  /** Names given to --add, --set and the preset commands, in order. */
  names: string[];
}

const HELP = `ghostfx — compose Ghostty's stacked GLSL shaders

  ghostfx                 open the stack editor
  ghostfx --list          print the current stack, shaders and presets
  ghostfx --list --json   the same and more, for scripts and agents
  ghostfx --set NAME[@COLOUR]...     replace the stack, in this order, and exit
  ghostfx --add OWNER/REPO           download a shader collection, or update it
  ghostfx --add           suggest some collections
  ghostfx --preset NAME   apply a saved preset and exit
  ghostfx --save-preset NAME         save the current stack, replacing NAME
  ghostfx --rename-preset OLD NEW    rename a preset
  ghostfx --delete-preset NAME       delete a preset
  ghostfx --install-skill            teach Claude Code to use ghostfx
  ghostfx --clear         remove every custom-shader line and exit
  ghostfx --revert        restore the most recent config backup

  --config PATH    config file   (default ~/.config/ghostty/config.ghostty, or config)
  --shaders DIR    shader dir    (default ~/.config/ghostty/shaders/ghostty)
  --presets PATH   presets file  (default ~/.config/ghostfx/presets.json)
  --state DIR      backup dir    (default ~/.local/state/ghostfx)
  --no-live        start with live mode off
  --help, --version

Shaders with an ACCENT setting take a colour, as in cursor_lambda@green. Colours are
${COLOUR_NAMES.join(", ")}, or six hex digits
like ff8800. \`cursor\` follows your theme's cursor.

Shaders are applied in order: the first line receives the raw terminal and each
one after it receives the previous shader's output. The last line is therefore
the outermost layer — which is why screen effects usually belong at the end,
where they also cover the cursor trail drawn before them.
`;

function parseArgs(argv: string[]): Options | { error: string } {
  const opts: Options = {
    configPath: defaultConfig(),
    shaderDir: join(XDG_CONFIG, "ghostty", "shaders", "ghostty"),
    presetsPath: join(XDG_CONFIG, "ghostfx", "presets.json"),
    vibesDir: join(XDG_CONFIG, "afterglow", "vibes"),
    stateDir: join(XDG_STATE, "ghostfx"),
    live: true,
    json: false,
    command: "tui",
    names: [],
  };

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]!;
    const next = () => {
      const v = argv[++i];
      if (v === undefined) throw new Error(`${arg} needs a value`);
      return v;
    };
    try {
      switch (arg) {
        case "--config": opts.configPath = next(); break;
        case "--shaders": opts.shaderDir = next(); break;
        case "--presets": opts.presetsPath = next(); break;
        case "--state": opts.stateDir = next(); break;
        case "--no-live": opts.live = false; break;
        case "--json": opts.json = true; break;
        case "--list": opts.command = "list"; break;
        case "--add":
          opts.command = "add";
          opts.names = argv[i + 1] && !argv[i + 1]!.startsWith("--") ? [next()] : [];
          break;
        case "--set":
          opts.command = "set";
          opts.names = [];
          while (argv[i + 1] !== undefined && !argv[i + 1]!.startsWith("--")) opts.names.push(next());
          if (opts.names.length === 0) throw new Error("--set needs shader names (--clear empties the stack)");
          break;
        case "--install-skill": opts.command = "installSkill"; break;
        case "--clear": opts.command = "clear"; break;
        case "--revert": opts.command = "revert"; break;
        case "--help": case "-h": opts.command = "help"; break;
        case "--version": case "-v": opts.command = "version"; break;
        case "--preset": opts.command = "preset"; opts.names = [next()]; break;
        case "--save-preset": opts.command = "savePreset"; opts.names = [next()]; break;
        case "--delete-preset": opts.command = "deletePreset"; opts.names = [next()]; break;
        case "--rename-preset": opts.command = "renamePreset"; opts.names = [next(), next()]; break;
        default: return { error: `unknown option ${arg}` };
      }
    } catch (err) {
      return { error: (err as Error).message };
    }
  }

  if (opts.json && opts.command !== "list") return { error: "--json goes with --list" };
  return opts;
}

// `ghostfx --list | head` closes stdout while we are still writing. That is an
// ordinary pipeline, not an error, so exit quietly instead of throwing EPIPE.
process.stdout.on("error", (err: NodeJS.ErrnoException) => {
  if (err.code === "EPIPE") process.exit(0);
  throw err;
});

// A function declaration, not a const arrow: TypeScript only propagates the
// `never` return (and so only narrows after a call) for the declaration form.
function die(message: string): never {
  process.stderr.write(`ghostfx: ${message}\n`);
  process.exit(1);
}

async function readConfig(configPath: string): Promise<string> {
  const file = Bun.file(configPath);
  if (!(await file.exists())) {
    die(`no config file at ${configPath}\n  (Ghostty on this machine may use a different name — check that path)`);
  }
  return await file.text();
}

/**
 * Every write goes through here: back up once per run, splice, write atomically,
 * then ask the running Ghostty to reload. The backup is once per run rather than
 * per write so live mode doesn't fill the state directory while you browse.
 */
function makeApplier(opts: Options) {
  let backedUp = false;

  return async function apply(stack: string[]): Promise<boolean> {
    const original = await readConfig(opts.configPath);
    // Before the config names them, so a colour that cannot be made changes nothing.
    await makeVariants(stack, dirname(opts.configPath), opts.shaderDir);
    const next = spliceShaderLines(original, stack);
    // Re-applying the same stack must not back up: ten of those would push every
    // useful backup out of the pool.
    if (next === original) return await reloadConfig(spawnReal);

    if (!backedUp) {
      backedUp = true;
      await backupConfig(opts.configPath, opts.stateDir);
      await pruneBackups(opts.stateDir, opts.configPath, KEEP_BACKUPS);
    }

    await writeConfigAtomic(opts.configPath, next);
    return await reloadConfig(spawnReal);
  };
}

async function loadShaders(opts: Options, stack: string[]): Promise<Shader[]> {
  // Ghostty resolves a relative custom-shader path against the directory holding
  // the config file, so that is the only correct base. Deriving it from the
  // shader directory's layout happens to work for the default
  // <config dir>/shaders/ghostty and breaks for every other --shaders value.
  const configDir = dirname(opts.configPath);

  const found = await listShaders(opts.shaderDir, configDir);
  // A path in the config with no file behind it still gets a row, so a broken
  // stack always has a visible cause instead of silently rendering nothing.
  const ghosts = stack.filter((p) => !shaderFor(found, p)).map((p) => missingShader(p, configDir));
  return [...found, ...ghosts];
}

async function runAdd(opts: Options): Promise<void> {
  const [name] = opts.names;
  if (name === undefined) {
    const width = Math.max(...SUGGESTED.map(([repo]) => repo.length));
    process.stdout.write("collections to start from:\n\n");
    for (const [repo, about] of SUGGESTED) process.stdout.write(`  ${repo.padEnd(width)}  ${about}\n`);
    process.stdout.write("\nadd one with: ghostfx --add OWNER/REPO (any GitHub repo with .glsl files works)\n");
    return;
  }

  const repo = parseRepo(name) ?? die(`"${name}" is not a GitHub repo, expected OWNER/REPO`);
  const result = await addCollection(repo, dirname(opts.configPath), opts.shaderDir).catch((err: Error) =>
    die(err.message),
  );
  if (result.total === 0) die(`${repo} has no Ghostty shaders in it`);
  await refreshVariants(opts.shaderDir);

  if (result.stale) process.stderr.write(`ghostfx: could not update ${repo}, using the copy already here\n`);
  process.stdout.write(`${repo}: ${result.total} shaders, ${result.linked.length} new\n`);
  for (const shader of result.linked) process.stdout.write(`  + ${shader}\n`);
  if (result.kept.length > 0) {
    process.stdout.write(`  kept your own ${result.kept.join(", ")}\n`);
  }
}

async function runList(opts: Options): Promise<void> {
  const stack = readShaderPaths(await readConfig(opts.configPath));
  const shaders = await loadShaders(opts, stack);

  if (shaders.length === 0) {
    process.stdout.write(
      `no shaders found in ${opts.shaderDir}\n` +
        `  try: ghostfx --add ${SUGGESTED[0]![0]}\n`,
    );
    return;
  }

  process.stdout.write(stack.length === 0 ? "stack: empty\n\n" : "stack:\n");
  stack.forEach((p, i) => process.stdout.write(`  ${i + 1}. ${p}\n`));
  if (stack.length > 0) process.stdout.write("\n");

  process.stdout.write("available:\n");
  for (const shader of shaders) {
    const position = stackIndex(shaders, stack, shader);
    const mark = position === -1 ? " " : String(position + 1);
    // The relative path is what goes in the config, so print it rather than
    // making the reader reconstruct it from the name.
    process.stdout.write(
      `  ${mark} ${shader.klass.padEnd(8)} ${shader.relPath}\n`,
    );
  }

  const presets = await allPresets(opts.presetsPath, opts.vibesDir);
  if (presets.length > 0) process.stdout.write("\npresets:\n");
  for (const { name, paths, from } of presets) {
    process.stdout.write(`  ${name} (${paths.length})${from ? " from Afterglow" : ""}\n`);
  }
}

/**
 * What an agent or a script needs to pick a look, in one call. Names are written
 * the way --set takes them. Treat the shape as public: add to it, do not rename.
 */
async function runListJson(opts: Options): Promise<void> {
  const stack = readShaderPaths(await readConfig(opts.configPath));
  const shaders = await loadShaders(opts, []);
  const presets = await allPresets(opts.presetsPath, opts.vibesDir);
  const nameOf = (path: string) => basename(path, ".glsl");
  /** Judged by the file itself, since the config can name one from outside the shader directory. */
  const classOf = async (path: string) => {
    const file = Bun.file(resolve(dirname(opts.configPath), path.replace(/^~(?=\/)/, homedir())));
    const src = await file.text().catch(() => null);
    return src === null ? "missing" : (shaderFor(shaders, path)?.klass ?? classifySource(src, file.size));
  };

  const out = {
    stack: await Promise.all(
      stack.map(async (path) => ({ name: nameOf(path), path, class: await classOf(path) })),
    ),
    preset: presets.find((p) => samePaths(p.paths, stack))?.name ?? null,
    shaders: shaders.map((s) => ({
      name: s.name,
      class: s.klass,
      about: s.about ?? null,
      collection: s.collection ?? null,
      takesColour: s.takesColour ?? false,
    })),
    colours: COLOUR_NAMES,
    presets: presets.map((p) => ({
      name: p.name,
      source: p.from ?? "ghostfx",
      shaders: p.paths.map(nameOf),
      missing: p.paths.filter((path) => !shaderFor(shaders, path)).map(nameOf),
    })),
    liveReload: canReload(),
  };
  process.stdout.write(JSON.stringify(out, null, 2) + "\n");
}

async function runPreset(opts: Options, name: string): Promise<void> {
  const presets = await allPresets(opts.presetsPath, opts.vibesDir);
  const stack = presets.find((p) => p.name === name)?.paths;
  if (!stack) {
    const known = presets.map((p) => p.name);
    die(
      `no preset named "${name}"` +
        (known.length > 0 ? `\n  known presets: ${known.join(", ")}` : "\n  no presets saved yet"),
    );
  }
  const reloaded = await makeApplier(opts)(stack);
  process.stdout.write(
    `applied "${name}" (${stack.length} shader${stack.length === 1 ? "" : "s"})` +
      (reloaded ? "\n" : " — reload ghostty to see it (ctrl+shift+r)\n"),
  );
}

async function runSet(opts: Options): Promise<void> {
  // Every name is checked before anything is written.
  const stack = resolveNames(await loadShaders(opts, []), opts.names);
  const reloaded = await makeApplier(opts)(stack);
  process.stdout.write("stack:\n");
  stack.forEach((p, i) => process.stdout.write(`  ${i + 1}. ${p}\n`));
  process.stdout.write(reloaded ? "reloaded ghostty\n" : "reload ghostty to see it (ctrl+shift+r)\n");
}

/** Deleting or renaming one of Afterglow's looks is Afterglow's business. */
async function refuseVibe(opts: Options, name: string): Promise<void> {
  const preset = (await allPresets(opts.presetsPath, opts.vibesDir)).find((p) => p.name === name);
  if (preset?.from) die(`"${name}" is saved in Afterglow, change it there\n  ${join(opts.vibesDir, `${name}.json`)}`);
}

async function runRevert(opts: Options): Promise<void> {
  const backups = await listBackups(opts.stateDir, opts.configPath);
  const newest = backups[0];
  if (!newest) die(`no backups in ${opts.stateDir}`);
  await writeConfigAtomic(opts.configPath, await Bun.file(newest).text());
  const reloaded = await reloadConfig(spawnReal);
  process.stdout.write(
    `restored ${newest}` + (reloaded ? "\n" : " — reload ghostty to see it (ctrl+shift+r)\n"),
  );
}

async function runTui(opts: Options): Promise<void> {
  const apply = makeApplier(opts);
  const stack = readShaderPaths(await readConfig(opts.configPath));
  const presets = await allPresets(opts.presetsPath, opts.vibesDir);
  // Brings coloured shaders up to date. One that cannot be made shows up as missing.
  await makeVariants(stack, dirname(opts.configPath), opts.shaderDir).catch(() => {});
  const { width, height } = size();

  let state: AppState = {
    shaders: await loadShaders(opts, stack),
    stack,
    cursor: 0,
    scroll: 0,
    live: opts.live,
    mode: "list",
    first: null,
    input: "",
    message: null,
    home: "list",
    confirm: null,
    presets,
    presetCursor: 0,
    // Recognise a look applied earlier, so it can be edited without reloading it.
    active: presets.find((p) => samePaths(p.paths, stack))?.name ?? null,
    width,
    height,
    version: await ghosttyVersion(),
  };

  let timer: ReturnType<typeof setTimeout> | null = null;
  let quit = false;

  const paint = () => draw(render(state));

  const setMessage = (message: string) => {
    state = { ...state, message };
    paint();
  };

  /** Coalesced, so holding a key doesn't queue a write and a reload per repeat. */
  const scheduleApply = () => {
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => {
      timer = null;
      const target = [...state.stack];
      apply(target)
        .then((reloaded) => {
          if (!reloaded) return setMessage("config written — reload ghostty with ctrl+shift+r");
          // Ghostty hands a shader the theme's colours on the next redraw. Without
          // one, the first shader of a session stays black until a key is pressed.
          setTimeout(() => quit || paint(), REDRAW_AFTER_RELOAD_MS);
        })
        .catch((err: Error) => setMessage(`could not write config: ${err.message}`));
    }, APPLY_DEBOUNCE_MS);
  };

  const effects: Record<string, () => void | Promise<void>> = {
    apply: scheduleApply,
    throwaway: async () => {
      const configDir = dirname(opts.configPath);
      await makeVariants(state.stack, configDir, opts.shaderDir);
      const paths = state.stack.map((p) => resolve(configDir, p));
      await launchThrowaway(spawnReal, paths, join(import.meta.dir, "demo.ts"));
      setMessage("opened a preview window — your config was not touched");
    },
    rescan: async () => {
      state = { ...state, shaders: await loadShaders(opts, state.stack) };
      setMessage(`found ${state.shaders.length} shaders`);
    },
    quit: () => {
      quit = true;
    },
  };

  enterAlt();
  const offResize = onResize(() => {
    state = { ...state, ...size() };
    paint();
  });

  paint();

  let done: () => void;
  const finished = new Promise<void>((resolve) => {
    done = resolve;
  });

  /** Disk first, then the screen, so a failed write never looks like a success. */
  async function presetsChanged(focus: string | null, active: string | null, message: string) {
    const presets = await allPresets(opts.presetsPath, opts.vibesDir);
    const at = presets.findIndex((p) => p.name === focus);
    const presetCursor =
      at !== -1 ? at : Math.max(0, Math.min(state.presetCursor, presets.length - 1));
    state = { ...state, presets, presetCursor, active, message };
  }

  async function processKey(key: string): Promise<void> {
    const { state: next, effect } = handleKey(state, key);
    state = next;

    if (effect) {
      switch (effect.kind) {
        case "savePreset":
          // Afterglow reads these presets too, and it needs the files to be there.
          await makeVariants(state.stack, dirname(opts.configPath), opts.shaderDir);
          await savePreset(opts.presetsPath, effect.name, state.stack);
          await presetsChanged(effect.name, effect.name, `saved preset "${effect.name}"`);
          break;
        case "renamePreset": {
          await renamePreset(opts.presetsPath, effect.from, effect.to);
          const active = state.active === effect.from ? effect.to : state.active;
          await presetsChanged(effect.to, active, `renamed to "${effect.to}"`);
          break;
        }
        case "deletePreset": {
          await deletePreset(opts.presetsPath, effect.name);
          const active = state.active === effect.name ? null : state.active;
          await presetsChanged(null, active, `deleted preset "${effect.name}"`);
          break;
        }
        default:
          await effects[effect.kind]?.();
      }
    }

    // A preset can name a shader that is not on disk. Give it a row, so the
    // broken stack has a visible cause and can be unticked.
    if (state.stack.some((p) => !shaderFor(state.shaders, p))) {
      state = { ...state, shaders: await loadShaders(opts, state.stack) };
    }

    if (quit) done();
    else paint();
  }

  // Serialised. A batched read delivers several keys at once, and letting their
  // handlers interleave would let one overwrite state the next already read.
  let pending: Promise<void> = Promise.resolve();
  const offKey = onKey((key) => {
    pending = pending.then(() => processKey(key)).catch((err: Error) => setMessage(err.message));
  });

  await finished;
  offKey();
  offResize();
  if (timer) {
    clearTimeout(timer);
    await apply(state.stack).catch(() => {});
  }
  exitAlt();
}

const parsed = parseArgs(process.argv.slice(2));
if ("error" in parsed) die(parsed.error);

const opts = parsed as Options;
const [name = "", newName = ""] = opts.names;
try {
  switch (opts.command) {
    case "preset":
      await runPreset(opts, name);
      break;
    case "set":
      await runSet(opts);
      break;
    case "savePreset": {
      if (!name.trim()) die("a preset needs a name");
      const stack = readShaderPaths(await readConfig(opts.configPath));
      await savePreset(opts.presetsPath, name.trim(), stack);
      process.stdout.write(`saved "${name.trim()}" (${stack.length})\n`);
      break;
    }
    case "deletePreset":
      await refuseVibe(opts, name);
      await deletePreset(opts.presetsPath, name);
      process.stdout.write(`deleted "${name}"\n`);
      break;
    case "renamePreset":
      if (!newName.trim()) die("a preset needs a name");
      await refuseVibe(opts, name);
      await renamePreset(opts.presetsPath, name, newName.trim());
      process.stdout.write(`renamed "${name}" to "${newName.trim()}"\n`);
      break;
    case "installSkill": {
      const claude = process.env["CLAUDE_CONFIG_DIR"] || join(homedir(), ".claude");
      const { path, fresh } = await installSkill(join(import.meta.dir, "..", "skills", "ghostfx"), claude);
      process.stdout.write(
        (fresh ? `linked ${path}\n` : `already linked at ${path}\n`) +
          'in a new Claude Code session, try: "pimp my terminal"\n',
      );
      break;
    }
    case "help":
      process.stdout.write(HELP);
      break;
    case "version":
      process.stdout.write(`ghostfx ${VERSION}\n`);
      break;
    case "add":
      await runAdd(opts);
      break;
    case "list":
      await (opts.json ? runListJson(opts) : runList(opts));
      break;
    case "clear":
      await makeApplier(opts)([]);
      process.stdout.write("cleared the shader stack\n");
      break;
    case "revert":
      await runRevert(opts);
      break;
    case "tui":
      await runTui(opts);
      break;
  }
} catch (err) {
  die((err as Error).message);
}
