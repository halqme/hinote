// Compares hinote with Slidev, Marp, and hono-decks.
//   bun bench/run.ts            install, build, and dev start-up
//   bun bench/run.ts --browser  also time the first render with agent-browser
// Every CLI runs as published, on Node. Hinote main is this checkout, packed and installed
// from tarballs, and is built both as a site and as one file (--single).
// Hinote release is hinote@latest and @hinotejs/code@latest from npm, fetched by
// the timed install, and is built as a site only. The other decks stay at the
// versions pinned in their package.json. A run writes bench/report/. Installs
// use an empty Bun cache, so they include downloads.
import { spawn, spawnSync } from "node:child_process";
import {
  cpSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { cpus, tmpdir } from "node:os";
import { join } from "node:path";
import { gzipSync } from "node:zlib";

const benchDir = import.meta.dir;
const repoRoot = join(benchDir, "..");
const TITLE = "週末の焙煎をコードで回す";

type Revision = "main" | "release" | "pinned";

type Tool = {
  name: string;
  dir: string;
  revision: Revision;
  build: string[];
  // A second build of the same install, timed and sized like build.
  single?: { build: string[]; dir: string };
  dev: string[];
  buildDir?: string;
  deliverable?: boolean;
  env?: Record<string, string>;
  url: string;
  versionOf: string;
};

type DeckPackage = {
  name: string;
  dependencies?: Record<string, string>;
  devDependencies?: Record<string, string>;
};

export type PackPaths = {
  hinote: string;
  code: string;
  core: string;
  types: string;
  shared: string;
};

export type ConsumerPackage = {
  name: string;
  private: true;
  type: "module";
  dependencies: Record<string, string>;
  devDependencies?: Record<string, string>;
  overrides?: Record<string, string>;
};

type Output = { files: number; kb: number; gzipKb: number };

type Row = {
  tool: string;
  revision: Revision;
  version?: string;
  packages: number;
  nodeModulesMB: number;
  installSeconds: number;
  buildSeconds?: number;
  output?: Output;
  single?: { buildSeconds: number; output: Output };
  devReadySeconds?: { first: number; warm: number };
  devRenderSeconds?: { first: number; warm: number };
  resolved?: Record<string, string | undefined>;
};

// `file:` plus an absolute path. The consumer lives in a temp directory, so a
// relative pack path would not survive the copy.
function fileDep(path: string) {
  return `file:${path}`;
}

// Adds hinote, @hinotejs/code, and the hono that hinote asks for to the deck's
// other dependencies. packs sets overrides for the checkout tarballs: a packed
// @hinotejs/code would otherwise ask npm for @hinotejs/shared.
function consumerPackage(options: {
  name: string;
  dependencies: Record<string, string>;
  devDependencies?: Record<string, string>;
  hinote: string;
  code: string;
  hono: string;
  packs?: PackPaths;
}): ConsumerPackage {
  const dependencies = {
    ...options.dependencies,
    hono: options.hono,
    hinote: options.hinote,
    "@hinotejs/code": options.code,
  };
  const pkg: ConsumerPackage = {
    name: options.name,
    private: true,
    type: "module",
    dependencies,
  };
  if (
    options.devDependencies &&
    Object.keys(options.devDependencies).length > 0
  ) {
    pkg.devDependencies = { ...options.devDependencies };
  }
  if (options.packs) {
    pkg.overrides = {
      "@hinotejs/core": fileDep(options.packs.core),
      "@hinotejs/types": fileDep(options.packs.types),
      "@hinotejs/shared": fileDep(options.packs.shared),
    };
  }
  return pkg;
}

// hono is the range the installed hinote takes as its peer: main and release
// can need different majors.
export function hinoteConsumer(
  deck: DeckPackage,
  source: "main" | "release",
  packs: PackPaths,
  hono: string,
) {
  const checkout = source === "main";
  return consumerPackage({
    name: deck.name,
    dependencies: deck.dependencies ?? {},
    devDependencies: deck.devDependencies,
    hinote: checkout ? fileDep(packs.hinote) : "latest",
    code: checkout ? fileDep(packs.code) : "latest",
    hono,
    packs: checkout ? packs : undefined,
  });
}

const now = () => performance.now() / 1000;
const median = (values: number[]) =>
  [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)] ?? 0;

function textCommand(command: string, args: string[], cwd = repoRoot) {
  const result = spawnSync(command, args, { cwd, encoding: "utf8" });
  return result.status === 0 ? result.stdout.trim() : undefined;
}

function command(cwd: string, cmd: string[]): [string, string[]] {
  const [bin = "", ...args] = cmd;
  if (bin === "sh") {
    return [
      "sh",
      ["-c", `PATH="${join(cwd, "node_modules/.bin")}:$PATH"; ${args[1]}`],
    ];
  }
  return [join(cwd, "node_modules/.bin", bin), args];
}

// Marp reads Markdown from stdin when stdin is not a terminal, so close it.
function run(tool: Tool, cwd: string, cmd: string[]) {
  const [file, args] = command(cwd, cmd);
  const result = spawnSync(file, args, {
    cwd,
    env: { ...process.env, ...tool.env },
    stdio: ["ignore", "ignore", "pipe"],
  });
  if (result.status !== 0)
    throw new Error(`${cmd.join(" ")} failed:\n${result.stderr}`);
}

function sizeOf(dir: string): { bytes: number; gzip: number; files: number } {
  let bytes = 0;
  let gzip = 0;
  let files = 0;
  for (const entry of readdirSync(dir, { recursive: true })) {
    const path = join(dir, String(entry));
    if (!statSync(path).isFile()) continue;
    const data = readFileSync(path);
    bytes += data.length;
    gzip += gzipSync(data, { level: 9 }).length;
    files++;
  }
  return { bytes, gzip, files };
}

function diskKb(dir: string) {
  const out = spawnSync("/usr/bin/du", ["-sk", dir], {
    encoding: "utf8",
  }).stdout;
  return Number(out.split("\t")[0]);
}

function browse(...args: string[]) {
  spawnSync("agent-browser", ["--session", "hinote-bench", ...args], {
    stdio: "ignore",
    timeout: 60_000,
  });
}

async function startUp(tool: Tool, cwd: string, browser: boolean) {
  const [file, args] = command(cwd, tool.dev);
  const start = now();
  const child = spawn(file, args, {
    cwd,
    env: { ...process.env, ...tool.env },
    stdio: "ignore",
    detached: true,
  });
  try {
    while (true) {
      try {
        if ((await fetch(tool.url)).ok) break;
      } catch {}
      if (now() - start > 60) throw new Error(`${tool.name} dev did not start`);
      await Bun.sleep(20);
    }
    const ready = now() - start;
    if (!browser) return { ready };
    browse("open", tool.url);
    browse("wait", "--text", TITLE);
    return { ready, render: now() - start };
  } finally {
    process.kill(-child.pid!, "SIGTERM");
    await new Promise((done) => child.once("exit", done));
    if (browser) browse("open", "about:blank");
    await Bun.sleep(500);
  }
}

// One warm-up, then the median of 5 builds from an empty output directory.
function timeBuild(
  tool: Tool,
  cwd: string,
  cmd: string[],
  dir: string,
  sized: boolean,
) {
  run(tool, cwd, cmd);
  const builds: number[] = [];
  for (let index = 0; index < 5; index++) {
    rmSync(join(cwd, dir), { recursive: true, force: true });
    const start = now();
    run(tool, cwd, cmd);
    builds.push(now() - start);
  }
  const size = sized ? sizeOf(join(cwd, dir)) : undefined;
  return {
    seconds: +median(builds).toFixed(2),
    output: size && {
      files: size.files,
      kb: Math.round(size.bytes / 1024),
      gzipKb: Math.round(size.gzip / 1024),
    },
  };
}

function readDeck(dir: string): DeckPackage {
  return JSON.parse(readFileSync(join(benchDir, dir, "package.json"), "utf8"));
}

function readVersion(cwd: string, name: string) {
  try {
    const path = join(cwd, "node_modules", ...name.split("/"), "package.json");
    const version = JSON.parse(readFileSync(path, "utf8")).version;
    return typeof version === "string" ? version : undefined;
  } catch {
    return undefined;
  }
}

function copyProject(dir: string, dest: string) {
  const src = join(benchDir, dir);
  cpSync(src, dest, {
    recursive: true,
    filter: (path) => {
      const top = path.slice(src.length).split("/").filter(Boolean)[0];
      return (
        top !== "node_modules" &&
        top !== "dist" &&
        top !== ".hono-decks" &&
        top !== "bun.lock"
      );
    },
  });
}

function installConsumer(cwd: string, cacheRoot: string) {
  const cache = mkdtempSync(join(cacheRoot, "cache-"));
  const start = now();
  const install = spawnSync("bun", ["install"], {
    cwd,
    env: { ...process.env, BUN_INSTALL_CACHE_DIR: cache },
    encoding: "utf8",
  });
  const seconds = now() - start;
  rmSync(cache, { recursive: true, force: true });
  const output = `${install.stdout ?? ""}${install.stderr ?? ""}`;
  if (install.status !== 0)
    throw new Error(`bun install failed in ${cwd}:\n${output}`);
  const packages = /(\d+) packages? installed/.exec(output)?.[1];
  if (!packages)
    throw new Error(`bun install reported no package count:\n${output}`);
  return { packages: Number(packages), seconds };
}

// --filename takes a path; it cannot be combined with --destination.
function packCheckout(dest: string): PackPaths {
  mkdirSync(dest, { recursive: true });
  const packs = {} as PackPaths;
  for (const name of ["hinote", "core", "code", "types", "shared"] as const) {
    const filename = join(dest, `${name}.tgz`);
    const packed = spawnSync(
      "bun",
      ["pm", "pack", "--filename", filename, "--quiet"],
      {
        cwd: join(repoRoot, "packages", name),
        encoding: "utf8",
      },
    );
    if (packed.status !== 0)
      throw new Error(`bun pm pack ${name} failed:\n${packed.stderr}`);
    packs[name] = filename;
  }
  return packs;
}

const releaseSkipped =
  "The release deck was not measured: hinote@latest does not depend on @hinotejs/core, or @hinotejs/code is not on npm.";

// The deck imports hinote and @hinotejs/code. Published hinote has to be the
// split that depends on @hinotejs/core, and @hinotejs/code has to be on npm.
// A network or registry error is thrown; it is not treated as "not published".
// Returns the hono range hinote@latest takes as its peer, or undefined when the
// release deck cannot be measured.
async function releaseHono() {
  const [hinote, code] = await Promise.all([
    fetch("https://registry.npmjs.org/hinote/latest"),
    fetch("https://registry.npmjs.org/@hinotejs%2fcode"),
  ]);
  if (code.status === 404) return undefined;
  if (!hinote.ok || !code.ok) {
    throw new Error(
      `registry lookup failed: hinote ${hinote.status}, @hinotejs/code ${code.status}`,
    );
  }
  const body = (await hinote.json()) as {
    dependencies?: Record<string, string>;
    peerDependencies?: Record<string, string>;
  };
  if (!body.dependencies?.["@hinotejs/core"]) return undefined;
  const hono = body.peerDependencies?.hono;
  if (!hono) throw new Error("hinote@latest does not name a hono peer");
  return hono;
}

// The checkout's hinote takes hono from the workspace catalog.
function mainHono() {
  const root = JSON.parse(
    readFileSync(join(repoRoot, "package.json"), "utf8"),
  ) as { workspaces: { catalog: Record<string, string> } };
  const hono = root.workspaces.catalog.hono;
  if (!hono) throw new Error("the workspace catalog has no hono");
  return hono;
}

function hinoteVersions(cwd: string) {
  return {
    hinote: readVersion(cwd, "hinote"),
    "@hinotejs/code": readVersion(cwd, "@hinotejs/code"),
    "@hinotejs/core": readVersion(cwd, "@hinotejs/core"),
    "@hinotejs/types": readVersion(cwd, "@hinotejs/types"),
    "@hinotejs/shared": readVersion(cwd, "@hinotejs/shared"),
  };
}

// --single is measured on main only: the release CLI may not take the same
// flags.
function tools(release: boolean): Tool[] {
  const hinote = (name: string, revision: Revision, port: string): Tool => ({
    name,
    dir: "hinote",
    revision,
    build: ["hinote", "build", "deck.tsx", "-o", "dist"],
    dev: ["hinote", "dev", "deck.tsx", "--port", port],
    url: `http://127.0.0.1:${port}/`,
    versionOf: "hinote",
  });
  return [
    {
      ...hinote("hinote main", "main", "4501"),
      single: {
        build: [
          "hinote",
          "build",
          "deck.tsx",
          "--single",
          "--embed",
          "-o",
          "single/index.html",
        ],
        dir: "single",
      },
    },
    ...(release ? [hinote("hinote release", "release", "4506")] : []),
    {
      name: "hono-decks",
      dir: "hono-decks",
      revision: "pinned",
      build: ["hono-decks", "compile"],
      dev: ["sh", "-c", "hono-decks compile && PORT=4505 bun src/index.ts"],
      buildDir: ".hono-decks",
      deliverable: false,
      url: "http://127.0.0.1:4505/decks/talk/presentation",
      versionOf: "hono-decks",
    },
    {
      name: "slidev",
      dir: "slidev",
      revision: "pinned",
      build: ["slidev", "build", "slides.md"],
      dev: ["slidev", "slides.md", "--port", "4502"],
      url: "http://localhost:4502/",
      versionOf: "@slidev/cli",
    },
    {
      name: "marp",
      dir: "marp",
      revision: "pinned",
      build: ["marp", "slides.md", "-o", "dist/index.html"],
      dev: ["marp", "-s", "."],
      env: { PORT: "4503" },
      url: "http://localhost:4503/slides.md",
      versionOf: "@marp-team/marp-cli",
    },
  ];
}

function escapeHtml(value: string) {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

function shown(value: string | number | undefined, unit = "") {
  return value === undefined ? "—" : `${value}${unit}`;
}

type Report = {
  measuredAt: string;
  gitCommit?: string;
  bun?: string;
  node?: string;
  cpu: string;
  browser: boolean;
  releaseSkipped?: string;
  rows: Row[];
};

function outputCell(output: Output | undefined) {
  return output
    ? `${output.files} files, ${output.kb} KB (${output.gzipKb} KB gzipped)`
    : "—";
}

// The --single build shares the install and dev server of its row, so its
// own line shows only the build and the output.
function renderHtml(report: Report) {
  const body = report.rows
    .map((row) => {
      const cells = (
        tool: string,
        rest: (string | number)[],
        build: number | undefined,
        dev: number | undefined,
        output: Output | undefined,
      ) =>
        `<tr><td>${escapeHtml(tool)}</td>${rest.map((cell) => `<td>${escapeHtml(String(cell))}</td>`).join("")}<td>${escapeHtml(shown(build, " s"))}</td><td>${escapeHtml(shown(dev, " s"))}</td><td>${escapeHtml(outputCell(output))}</td></tr>`;
      const main = cells(
        row.tool,
        [
          shown(row.version),
          row.packages,
          `${row.nodeModulesMB} MB`,
          `${row.installSeconds} s`,
        ],
        row.buildSeconds,
        row.devReadySeconds?.warm,
        row.output,
      );
      if (!row.single) return main;
      return (
        main +
        cells(
          `${row.tool} (--single)`,
          [shown(row.version), "—", "—", "—"],
          row.single.buildSeconds,
          undefined,
          row.single.output,
        )
      );
    })
    .join("");
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>hinote benchmark</title>
<style>
body{font:16px/1.5 ui-sans-serif,system-ui,sans-serif;margin:2rem auto;max-width:960px;padding:0 1rem}
table{border-collapse:collapse;width:100%;font-variant-numeric:tabular-nums}
th,td{border-bottom:1px solid #ccc;padding:.4rem .6rem;text-align:right}
th:first-child,td:first-child{text-align:left}
</style>
</head>
<body>
<h1>hinote benchmark</h1>
<p>Measured ${escapeHtml(report.measuredAt)}${report.gitCommit ? ` at <code>${escapeHtml(report.gitCommit)}</code>` : ""}. Bun ${escapeHtml(report.bun ?? "unknown")}, Node ${escapeHtml(report.node ?? "unknown")}. ${escapeHtml(report.cpu)}.</p>
<p>Every CLI runs as published, on Node. Hinote main is this checkout, installed from packed tarballs; its version is the commit. Hinote main is built twice: as a site, one page per slide, and with <code>--single --embed</code> as one HTML file. Hinote release is <code>hinote@latest</code> and <code>@hinotejs/code@latest</code>, downloaded by the timed install, built as a site. Slidev, Marp, and hono-decks stay at the versions pinned in <code>bench/</code>. The dev server column is the warm median until the server responds.</p>
${report.releaseSkipped ? `<p>${escapeHtml(report.releaseSkipped)}</p>` : ""}
<table>
<thead><tr><th>Tool</th><th>Version</th><th>Packages</th><th>node_modules</th><th>Install</th><th>Build</th><th>Dev server</th><th>Output</th></tr></thead>
<tbody>${body}</tbody>
</table>
<p>${report.browser ? "Browser timing is in latest.json." : "Browser timing was not run."} <a href="latest.json">latest.json</a></p>
</body>
</html>
`;
}

async function main() {
  const browser = process.argv.includes("--browser");
  const outputDir = join(benchDir, "report");
  const work = mkdtempSync(join(tmpdir(), "hinote-bench-"));
  if (browser) browse("open", "about:blank");

  try {
    const releaseRange = await releaseHono();
    const release = releaseRange !== undefined;
    // --exclude '*' keeps describe from naming a tag, so this is the short
    // hash, with -dirty when the checkout has uncommitted changes.
    const commit = textCommand("git", [
      "describe",
      "--always",
      "--dirty",
      "--exclude",
      "*",
    ]);
    const deckTools = tools(release);
    const packs = packCheckout(join(work, "packs"));
    const rows: Row[] = [];
    for (const tool of deckTools) {
      const cwd = join(
        work,
        "consumers",
        tool.name.replaceAll(/[^\w.-]+/g, "-"),
      );
      copyProject(tool.dir, cwd);
      if (tool.revision === "main" || tool.revision === "release") {
        const hono = tool.revision === "main" ? mainHono() : releaseRange;
        if (!hono) throw new Error(`no hono range for ${tool.name}`);
        writeFileSync(
          join(cwd, "package.json"),
          `${JSON.stringify(hinoteConsumer(readDeck(tool.dir), tool.revision, packs, hono), null, 2)}\n`,
        );
      }
      const installed = installConsumer(cwd, work);
      if (tool.revision === "main") {
        const lock = readFileSync(join(cwd, "bun.lock"), "utf8");
        for (const path of [packs.core, packs.types, packs.shared]) {
          if (!lock.includes(path)) {
            throw new Error(`${tool.name} did not install ${path}`);
          }
        }
      }
      const built = timeBuild(
        tool,
        cwd,
        tool.build,
        tool.buildDir ?? "dist",
        tool.deliverable !== false,
      );
      const single =
        tool.single &&
        timeBuild(tool, cwd, tool.single.build, tool.single.dir, true);
      rmSync(join(cwd, "node_modules/.vite"), { recursive: true, force: true });
      const first = await startUp(tool, cwd, browser);
      const warm = [];
      for (let index = 0; index < 3; index++)
        warm.push(await startUp(tool, cwd, browser));
      const row: Row = {
        tool: tool.name,
        revision: tool.revision,
        // Main's package.json may carry a version that is not published, or
        // that names older code, so main is named by its commit.
        version:
          tool.revision === "main" ? commit : readVersion(cwd, tool.versionOf),
        packages: installed.packages,
        nodeModulesMB: +(diskKb(join(cwd, "node_modules")) / 1024).toFixed(1),
        installSeconds: +installed.seconds.toFixed(1),
        buildSeconds: built.seconds,
        output: built.output,
        ...(single && {
          single: { buildSeconds: single.seconds, output: single.output! },
        }),
        devReadySeconds: {
          first: +first.ready.toFixed(2),
          warm: +median(warm.map((sample) => sample.ready)).toFixed(2),
        },
        ...(tool.revision === "release"
          ? { resolved: hinoteVersions(cwd) }
          : {}),
        ...(browser && {
          devRenderSeconds: {
            first: +(first.render ?? 0).toFixed(2),
            warm: +median(warm.map((sample) => sample.render ?? 0)).toFixed(2),
          },
        }),
      };
      rows.push(row);
      console.log(JSON.stringify(row));
    }

    const cpu = cpus()[0];
    const report: Report = {
      measuredAt: new Date().toISOString(),
      gitCommit: textCommand("git", ["rev-parse", "HEAD"]),
      bun: textCommand("bun", ["--version"]),
      node: textCommand("node", ["--version"]),
      cpu: cpu ? `${cpu.model} (${cpus().length} logical CPUs)` : "unknown",
      browser,
      ...(!release && { releaseSkipped }),
      rows,
    };
    mkdirSync(outputDir, { recursive: true });
    writeFileSync(
      join(outputDir, "latest.json"),
      `${JSON.stringify(report, null, 2)}\n`,
    );
    writeFileSync(join(outputDir, "index.html"), renderHtml(report));
    console.log(`Wrote ${outputDir}`);
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}

if (import.meta.main) await main();
