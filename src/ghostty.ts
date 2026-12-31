/**
 * Everything that talks to Ghostty or the session bus. Commands are built as
 * string arrays and handed to an injected `Spawn`, never interpolated into a
 * shell — that is what makes a shader path containing a space safe.
 */

/** Injected so the call sites are testable without side effects. */
export type Spawn = (cmd: string[], detached?: boolean) => Promise<number>;

const BUS_NAME = "com.mitchellh.ghostty";
const OBJECT_PATH = "/com/mitchellh/ghostty";

/**
 * Ghostty exports GActions on the session bus; `reload-config` is one of them.
 * Going through D-Bus rather than the `ctrl+shift+r` keybind means the reload
 * needs no window focus, so the TUI can apply changes while it keeps the keyboard.
 */
export function reloadArgs(): string[] {
  return [
    "gdbus",
    "call",
    "--session",
    "--dest",
    BUS_NAME,
    "--object-path",
    OBJECT_PATH,
    "--method",
    "org.gtk.Actions.Activate",
    "reload-config",
    "[]",
    "{}",
  ];
}

/** Whether a reload can work here at all. Asking Ghostty itself would mean reloading it. */
export function canReload(): boolean {
  return process.platform === "linux" && Bun.which("gdbus") !== null;
}

/**
 * A window with its own shader stack and no writes to the config.
 *
 * Two details carry the whole feature. `--gtk-single-instance=false` forces a
 * separate process, because a window handed to the running single instance just
 * inherits its shaders. The bare `--custom-shader=` resets the chain: without it
 * the CLI values *append* to whatever the config file already set, which gives
 * you the config's stack plus yours rather than yours alone.
 */
export function throwawayArgs(absPaths: string[], demoPath: string): string[] {
  return [
    "ghostty",
    "--gtk-single-instance=false",
    "--custom-shader=",
    ...absPaths.map((p) => `--custom-shader=${p}`),
    "--title=ghostfx preview",
    "-e",
    "bun",
    demoPath,
  ];
}

export async function reloadConfig(spawn: Spawn): Promise<boolean> {
  try {
    return (await spawn(reloadArgs())) === 0;
  } catch {
    // No gdbus, no session bus, or no running Ghostty. The config is already
    // written at this point, so the caller falls back to telling the user to
    // reload by hand — this is also the macOS path.
    return false;
  }
}

export async function launchThrowaway(
  spawn: Spawn,
  absPaths: string[],
  demoPath: string,
): Promise<void> {
  // Detached, so quitting ghostfx does not take the preview window with it.
  await spawn(throwawayArgs(absPaths, demoPath), true);
}

export const spawnReal: Spawn = async (cmd, detached = false) => {
  const proc = Bun.spawn(cmd, { stdout: "ignore", stderr: "ignore", stdin: "ignore" });
  if (detached) {
    // Don't await: the preview window should outlive ghostfx.
    proc.unref();
    return 0;
  }
  return await proc.exited;
};

export async function ghosttyVersion(): Promise<string> {
  try {
    const proc = Bun.spawn(["ghostty", "--version"], { stdout: "pipe", stderr: "ignore" });
    const out = await new Response(proc.stdout).text();
    await proc.exited;
    return out.match(/\d+\.\d+\.\d+\S*/)?.[0] ?? "?";
  } catch {
    return "?";
  }
}
