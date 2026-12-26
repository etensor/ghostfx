import { expect, test } from "bun:test";

import { launchThrowaway, reloadArgs, reloadConfig, throwawayArgs } from "../src/ghostty";

test("the reload call targets ghostty's reload-config action over the session bus", () => {
  const args = reloadArgs();
  expect(args[0]).toBe("gdbus");
  expect(args).toContain("--session");
  expect(args).toContain("com.mitchellh.ghostty");
  expect(args).toContain("/com/mitchellh/ghostty");
  expect(args).toContain("org.gtk.Actions.Activate");
  expect(args).toContain("reload-config");
});

test("throwaway args reset the chain before adding shaders", () => {
  const args = throwawayArgs(["/s/a.glsl", "/s/b.glsl"], "/d/demo.ts");
  const reset = args.indexOf("--custom-shader=");
  expect(reset).toBeGreaterThan(-1);
  expect(args.indexOf("--custom-shader=/s/a.glsl")).toBeGreaterThan(reset);
});

test("throwaway args run a separate instance so the stack is independent", () => {
  // Without this the window joins the single-instance process and inherits its shaders.
  expect(throwawayArgs([], "/d/demo.ts")).toContain("--gtk-single-instance=false");
});

test("throwaway args keep shader order", () => {
  const args = throwawayArgs(["/s/a.glsl", "/s/b.glsl"], "/d/demo.ts");
  expect(args.indexOf("--custom-shader=/s/b.glsl")).toBeGreaterThan(
    args.indexOf("--custom-shader=/s/a.glsl"),
  );
});

test("a shader path with a space is passed as one argument", () => {
  // Args go to spawn as an array and are never shell-interpolated.
  expect(throwawayArgs(["/s/my shader.glsl"], "/d/demo.ts")).toContain(
    "--custom-shader=/s/my shader.glsl",
  );
});

test("throwaway args run the demo script rather than a shell", () => {
  const args = throwawayArgs([], "/d/demo.ts");
  const e = args.indexOf("-e");
  expect(e).toBeGreaterThan(-1);
  expect(args.slice(e + 1)).toContain("/d/demo.ts");
});

test("an empty stack still resets the chain, giving a window with no shaders", () => {
  const args = throwawayArgs([], "/d/demo.ts");
  expect(args.filter((a) => a.startsWith("--custom-shader="))).toEqual(["--custom-shader="]);
});

test("reloadConfig reports success only on a zero exit", async () => {
  expect(await reloadConfig(async () => 0)).toBe(true);
  expect(await reloadConfig(async () => 1)).toBe(false);
});

test("reloadConfig reports failure when gdbus is absent rather than throwing", async () => {
  expect(
    await reloadConfig(async () => {
      throw new Error("ENOENT: gdbus not found");
    }),
  ).toBe(false);
});

test("launchThrowaway spawns detached so closing ghostfx does not kill the window", async () => {
  let sawDetached: boolean | undefined;
  await launchThrowaway(
    async (_cmd, detached) => {
      sawDetached = detached;
      return 0;
    },
    ["/s/a.glsl"],
    "/d/demo.ts",
  );
  expect(sawDetached).toBe(true);
});
