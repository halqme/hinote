import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import {
  cp,
  mkdir,
  mkdtemp,
  rename,
  rm,
  symlink,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const repo = resolve(import.meta.dir, "..");
// Tools shared by the workspace are installed at its root.
const workspace = resolve(repo, "../..");
const node = Bun.which("node");

// The CLI has to work without Bun. These tests build hinote and the
// @hinotejs/core it depends on as `prepack` does, and run the CLI with Node in
// a project that has what installing hinote brings.
describe.skipIf(!node)("the built package under Node", () => {
  let dir: string;
  let app: string;

  async function project(path: string, packages: string[]) {
    await mkdir(join(path, "node_modules/@hinotejs"), { recursive: true });
    for (const name of ["hinote", "@hinotejs/core", "@hinotejs/shared"])
      await cp(join(dir, name), join(path, "node_modules", name), {
        recursive: true,
      });
    for (const name of packages)
      await symlink(
        join(repo, "node_modules", name),
        join(path, "node_modules", name),
      );
    // @hinotejs/core's declarations import it.
    await symlink(
      resolve(repo, "../types"),
      join(path, "node_modules/@hinotejs/types"),
    );
    await writeFile(
      join(path, "deck.tsx"),
      `import { Script, Hinote } from "hinote";
import style from "./style.css" with { type: "text" };
import widget from "./widget.client.tsx";
export default new Hinote({ css: style })
.slide(() => <div><h1>node</h1><Script module={widget} /></div>);`,
    );
    await writeFile(
      join(path, "widget.client.tsx"),
      `/** @jsxImportSource hono/jsx/dom */
import { clientModule } from "hinote";
import { render } from "hono/jsx/dom";
export default clientModule(import.meta.url, () => {
  render(<i>{"widget-" + "on-node"}</i>, document.body);
});`,
    );
    await writeFile(join(path, "style.css"), "h1 { color: teal; }");
  }

  function hinote(
    cwd: string,
    args: string[],
    env: Record<string, string> = {},
  ) {
    return Bun.spawnSync([node!, "node_modules/hinote/dist/cli.js", ...args], {
      cwd,
      env: { ...process.env, ...env },
      stdout: "pipe",
      stderr: "pipe",
    });
  }

  beforeAll(async () => {
    // Outside the repository, so Node cannot find the repository's own
    // packages by walking up from the project.
    dir = await mkdtemp(join(tmpdir(), "hinote-dist-"));
    // The tarballs npm gets: `prepack` builds dist/, and the catalog and
    // workspace ranges in package.json become plain versions.
    for (const [name, source] of [
      ["hinote", repo],
      ["@hinotejs/core", resolve(repo, "../core")],
      ["@hinotejs/shared", resolve(repo, "../shared")],
    ] as const) {
      const tarball = join(dir, "package.tgz");
      const packed = Bun.spawnSync(
        ["bun", "pm", "pack", "--filename", tarball, "--quiet"],
        { cwd: source, stderr: "pipe" },
      );
      if (packed.exitCode !== 0) throw new Error(packed.stderr.toString());
      const untar = Bun.spawnSync(["tar", "xzf", tarball, "-C", dir], {
        stderr: "pipe",
      });
      if (untar.exitCode !== 0) throw new Error(untar.stderr.toString());
      await mkdir(join(dir, name, ".."), { recursive: true });
      await rename(join(dir, "package"), join(dir, name));
    }
    app = join(dir, "app");
    await project(app, ["hono", "rolldown"]);
  }, 60_000);

  afterAll(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  test("the CLI finds its skills and checks a deck under Node", async () => {
    const guide = hinote(app, ["skills", "get", "core"]);
    expect(guide.exitCode).toBe(0);
    expect(guide.stdout.toString()).toContain("name: hinote");
    const checked = hinote(app, ["check", "--json"]);
    expect(checked.exitCode).toBe(0);
    expect(JSON.parse(checked.stdout.toString()).ok).toBe(true);
  });

  test("the CLI builds and serves on Node", async () => {
    const built = hinote(app, ["build", "deck.tsx", "-o", "out"]);
    expect(built.stderr.toString()).toBe("");
    const html = await Bun.file(join(app, "out/index.html")).text();
    expect(html).toContain("<h1>node</h1>");
    expect(await Bun.file(join(app, "out/_hinote/deck.css")).text()).toContain(
      "h1 { color: teal; }",
    );
    // <Script> bundled for the browser, into the file the import map names.
    const map = JSON.parse(
      /<script type="importmap">(.*?)<\/script>/.exec(html)?.[1] ?? "{}",
    ) as { imports?: Record<string, string> };
    const [script] = Object.values(map.imports ?? {});
    expect(script).toStartWith("./_hinote/scripts/");
    expect(await Bun.file(join(app, "out", script ?? "")).text()).toContain(
      "widget-",
    );
    const single = hinote(app, [
      "build",
      "deck.tsx",
      "--single",
      "-o",
      "one.html",
    ]);
    expect(single.stderr.toString()).toBe("");
    expect(await Bun.file(join(app, "one.html")).text()).toContain(
      "h1 { color: teal; }",
    );

    const dev = Bun.spawn(
      [
        node!,
        "node_modules/hinote/dist/cli.js",
        "dev",
        "--port",
        "0",
        "--json",
      ],
      { cwd: app, stdout: "pipe", stderr: "pipe" },
    );
    try {
      const reader = dev.stdout.getReader();
      const decoder = new TextDecoder();
      let buffer = "";
      let line = "";
      while (!line) {
        const chunk = await reader.read();
        if (chunk.done) break;
        buffer += decoder.decode(chunk.value, { stream: true });
        const nl = buffer.indexOf("\n");
        if (nl >= 0) line = buffer.slice(0, nl);
      }
      await reader.cancel().catch(() => {});
      const listening = JSON.parse(line) as {
        event: string;
        data: { urls: Array<{ deck: string; presenter?: string }> };
      };
      expect(listening.event).toBe("listening");
      const presenterUrl = listening.data.urls[0]?.presenter;
      expect(presenterUrl).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/presenter$/);
      const page = await (await fetch(presenterUrl!)).text();
      expect(page).toContain("<h1>node</h1>");
    } finally {
      dev.kill();
      await dev.exited;
    }
  }, 30_000);

  test("hinote/build runs and typechecks under Node", async () => {
    const script = join(app, "run-build.mjs");
    await writeFile(
      script,
      `import { build, check, HinoteError, isHinoteError } from "hinote/build";
const checked = await check("deck.tsx");
if (!checked.ok || checked.slides !== 1) throw new Error("check failed");
const mem = await build("deck.tsx", { presenter: true });
const paths = mem.files.map((f) => f.path);
if (!paths.includes("index.html") || !paths.includes("presenter.html")) {
  throw new Error("missing pages: " + paths.join(","));
}
const written = await build("deck.tsx", { outDir: "api-out" });
if (!written.outDir || written.problems.length !== 0) {
  throw new Error("write failed");
}
let caught = false;
try {
  await build("does-not-exist.tsx");
} catch (error) {
  caught = error instanceof HinoteError && isHinoteError(error) && error.code === "deck-not-found";
}
if (!caught) throw new Error("expected HinoteError");
console.log(JSON.stringify({ ok: true, count: mem.files.length }));
`,
    );
    const ran = Bun.spawnSync([node!, script], {
      cwd: app,
      stdout: "pipe",
      stderr: "pipe",
    });
    expect(ran.stderr.toString()).toBe("");
    expect(ran.exitCode).toBe(0);
    expect(JSON.parse(ran.stdout.toString())).toMatchObject({ ok: true });
    expect(await Bun.file(join(app, "api-out/index.html")).text()).toContain(
      "<h1>node</h1>",
    );

    const typed = join(app, "typed-build");
    await mkdir(typed, { recursive: true });
    await symlink(join(app, "node_modules"), join(typed, "node_modules"));
    await writeFile(
      join(typed, "tsconfig.json"),
      JSON.stringify({
        compilerOptions: {
          target: "ESNext",
          module: "ESNext",
          moduleResolution: "bundler",
          strict: true,
          noEmit: true,
          skipLibCheck: true,
        },
        include: ["use-build.ts"],
      }),
    );
    await writeFile(
      join(typed, "use-build.ts"),
      `import {
  build,
  check,
  HinoteError,
  isHinoteError,
  type BuildFile,
  type BuildOptions,
  type BuildResult,
  type CheckResult,
} from "hinote/build";

const options: BuildOptions = { outDir: "out", presenter: true };
export async function run(): Promise<{
  built: BuildResult;
  checked: CheckResult;
  first: BuildFile | undefined;
}> {
  const checked = await check("deck.tsx");
  const built = await build("deck.tsx", options);
  if (isHinoteError(new HinoteError("x", { code: "test" }))) {
    return { built, checked, first: built.files[0] };
  }
  return { built, checked, first: undefined };
}
`,
    );
    const tsc = Bun.spawnSync(
      [join(workspace, "node_modules/.bin/tsc"), "-p", "tsconfig.json"],
      { cwd: typed, stdout: "pipe", stderr: "pipe" },
    );
    expect(tsc.stdout.toString()).toBe("");
    expect(tsc.exitCode).toBe(0);
  }, 30_000);

  test("the CLI resolves import.meta.url, import.meta.resolve, and createRequire under Node", async () => {
    await mkdir(join(app, "node_modules/@test-scope/fake-font"), {
      recursive: true,
    });
    await mkdir(join(app, "node_modules/fake-esm-only"), { recursive: true });
    await mkdir(join(app, "helpers"), { recursive: true });
    await writeFile(
      join(app, "node_modules/@test-scope/fake-font/package.json"),
      JSON.stringify({
        name: "@test-scope/fake-font",
        exports: { "./400.css": "./400.css" },
      }),
    );
    await writeFile(
      join(app, "node_modules/@test-scope/fake-font/400.css"),
      "node-fake-font-400",
    );
    await writeFile(
      join(app, "node_modules/fake-esm-only/package.json"),
      JSON.stringify({
        name: "fake-esm-only",
        type: "module",
        exports: { ".": { import: "./index.mjs" } },
      }),
    );
    await writeFile(
      join(app, "node_modules/fake-esm-only/index.mjs"),
      "export const ok = true;\n",
    );
    await writeFile(join(app, "helpers/sibling.txt"), "node-sibling-content");
    await writeFile(
      join(app, "helpers/read.ts"),
      `import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

export const fromUrl = readFileSync(new URL("./sibling.txt", import.meta.url), "utf8");
export const fromResolve = readFileSync(
  fileURLToPath(import.meta.resolve("./sibling.txt")),
  "utf8",
);
`,
    );
    await writeFile(
      join(app, "resolve-deck.tsx"),
      `import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { Hinote } from "hinote";
import { fromResolve, fromUrl } from "./helpers/read.ts";

const fontCss = readFileSync(
  fileURLToPath(import.meta.resolve("@test-scope/fake-font/400.css")),
  "utf8",
);
const esmEntry = import.meta.resolve("fake-esm-only");
const req = createRequire(import.meta.url);
const fontViaRequire = readFileSync(
  req.resolve("@test-scope/fake-font/400.css"),
  "utf8",
);

export default new Hinote().slide(() => (
  <div>
    <p>{fromUrl}</p>
    <p>{fromResolve}</p>
    <p>{fontCss}</p>
    <p>{fontViaRequire}</p>
    <p>{esmEntry.endsWith("fake-esm-only/index.mjs") ? "node-esm-ok" : esmEntry}</p>
  </div>
));
`,
    );
    const built = hinote(app, [
      "build",
      "resolve-deck.tsx",
      "--single",
      "-o",
      "resolved.html",
    ]);
    expect(built.stderr.toString()).toBe("");
    expect(built.exitCode).toBe(0);
    const html = await Bun.file(join(app, "resolved.html")).text();
    expect(html).toContain("node-sibling-content");
    expect(html).toContain("node-fake-font-400");
    expect(html).toContain("node-esm-ok");
  }, 30_000);

  test("the deck init writes typechecks with tsc, CSS import included", async () => {
    const made = hinote(app, ["init", "typed", "--no-install"]);
    expect(made.exitCode).toBe(0);
    const typed = join(app, "typed");
    await symlink(join(app, "node_modules"), join(typed, "node_modules"));
    const tsc = Bun.spawnSync(
      [join(workspace, "node_modules/.bin/tsc"), "-p", "tsconfig.json"],
      { cwd: typed, stdout: "pipe", stderr: "pipe" },
    );
    expect(tsc.stdout.toString()).toBe("");
    expect(tsc.exitCode).toBe(0);
  }, 30_000);
});
