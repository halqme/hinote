import { expect, test } from "bun:test";
// One deck, its <Script> file and chart modules bundled by the hinote CLI and
// by another bundler, served and opened in a browser: the page behaves the
// same, since the CLI bundles as any bundler does.
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, extname, join } from "node:path";
import { pathToFileURL } from "node:url";

import { build } from "esbuild";
import { Hono } from "hono";

// The Chromium hinote snapshot drives, found and driven the same way.
import {
  type CapturePage,
  findBrowser,
  withBrowser,
} from "../../packages/hinote/src/snapshot/browser.ts";
import { makeDeck } from "./deck.tsx";

const fixture = import.meta.dir;
const browser = findBrowser();

async function inTempDir(use: (dir: string) => Promise<void>) {
  const dir = await mkdtemp(join(tmpdir(), "hinote-bundlers-"));
  try {
    await use(dir);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

// The hinote CLI as this project installed it.
async function hinote(args: string[]) {
  const proc = Bun.spawn(["bunx", "hinote", ...args], {
    cwd: fixture,
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stderr, code] = await Promise.all([
    new Response(proc.stderr).text(),
    proc.exited,
  ]);
  return { stderr, code };
}

type Seen = {
  // What the <Script> file wrote on its slide.
  counter: unknown;
  // The bars of each chart, by its label, as the slide opens and after each
  // of its two steps, once they stop moving.
  bars: unknown[];
};

const settle = (ms: number) => `new Promise((done) => setTimeout(done, ${ms}))`;

// Waits until the expression is true in the page, for up to five seconds.
const until = (expression: string) => `(async () => {
  for (let i = 0; i < 100; i++) {
    if (${expression}) return true;
    await ${settle(50)};
  }
  return false;
})()`;

const BARS = `Object.fromEntries([...document.querySelectorAll(".is-active [data-hinote-chart]")].map((figure) => [
  figure.querySelector("svg")?.getAttribute("aria-label"),
  // A chart the page drew sits in the container its host made, not in the
  // server's SVG.
  figure.firstElementChild?.tagName === "DIV"
    ? [...figure.querySelectorAll(".ts-chart__bar rect")].map((bar) => Math.round(bar.getBBox().height))
    : "not drawn",
]))`;

// The bars of one chart in what BARS saw, or none.
function heights(seen: unknown, label: string): number[] {
  const bars: unknown =
    typeof seen === "object" && seen !== null
      ? Object.entries(seen).find(([key]) => key === label)?.[1]
      : undefined;
  return Array.isArray(bars)
    ? bars.filter((height) => typeof height === "number")
    : [];
}

// `at(n)` is the URL of slide n.
async function look(page: CapturePage, at: (n: number) => string) {
  const seen: Seen = { counter: undefined, bars: [] };
  await page.goto(at(2));
  await page.evaluate(
    until(
      `document.querySelector(".is-active .counter")?.textContent === "ran"`,
    ),
  );
  seen.counter = await page.evaluate(
    `document.querySelector(".is-active .counter")?.textContent`,
  );
  await page.goto(at(3));
  await page.evaluate(
    until(
      `[...document.querySelectorAll(".is-active [data-hinote-chart] > div")].length === 2`,
    ),
  );
  for (let step = 0; step <= 2; step++) {
    if (step > 0)
      await page.evaluate(
        `document.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight" }))`,
      );
    await page.evaluate(settle(2000));
    seen.bars.push(await page.evaluate(BARS));
  }
  return seen;
}

// A directory served as a static host serves it.
function serveDirectory(root: string) {
  return Bun.serve({
    port: 0,
    async fetch(request) {
      let path = decodeURIComponent(new URL(request.url).pathname);
      if (path.endsWith("/")) path += "index.html";
      for (const candidate of [path, `${path}.html`]) {
        const file = Bun.file(join(root, candidate));
        if (await file.exists()) return new Response(file);
      }
      return new Response("Not found", { status: 404 });
    },
  });
}

// The deck in a server of its own, its scripts bundled by esbuild with code
// splitting, as an app with its own build would serve it.
async function serveWithEsbuild(outdir: string) {
  const result = await build({
    absWorkingDir: fixture,
    entryPoints: {
      counter: "./counter.client.ts",
      sales: "./sales.chart.ts",
      described: "@hinote/chart/described",
    },
    bundle: true,
    splitting: true,
    format: "esm",
    platform: "browser",
    minify: true,
    outdir,
    entryNames: "[name]-[hash]",
    metafile: true,
    logLevel: "silent",
  });
  const urls: Record<string, string> = {};
  for (const [output, meta] of Object.entries(result.metafile.outputs))
    if (meta.entryPoint)
      urls[basename(output).replace(/-[^-]+\.js$/, "")] =
        `/assets/${basename(output)}`;
  const deck = makeDeck({
    counter: urls.counter ?? "",
    described: urls.described ?? "",
    sales: urls.sales ?? "",
  });
  const app = new Hono();
  app.get("/assets/:file", async (c) => {
    const file = Bun.file(join(outdir, basename(c.req.param("file"))));
    return (await file.exists())
      ? c.body(await file.text(), 200, {
          "content-type":
            extname(file.name ?? "") === ".js" ? "text/javascript" : "",
        })
      : c.notFound();
  });
  app.route("/", deck);
  return Bun.serve({ port: 0, fetch: app.fetch });
}

test.skipIf(!browser)(
  "a deck bundled by the hinote CLI and one bundled by esbuild behave the same in the page",
  () =>
    inTempDir(async (dir) => {
      const deckFile = join(fixture, "deck.tsx");
      const site = join(dir, "site");
      const single = join(dir, "one.html");
      for (const args of [
        ["build", deckFile, "-o", site],
        ["build", deckFile, "--single", "-o", single],
      ]) {
        const built = await hinote(args);
        expect(built.stderr).toBe("");
        expect(built.code).toBe(0);
      }
      // The CLI's site, the CLI's one file, and esbuild's server.
      const host = serveDirectory(site);
      const own = await serveWithEsbuild(join(dir, "esbuild"));
      try {
        const seen = await withBrowser(
          { width: 1920, height: 1080 },
          async (page) => ({
            site: await look(page, (n) => `http://localhost:${host.port}/${n}`),
            single: await look(
              page,
              // A query makes each visit a load, not a move within the page.
              (n) => `${pathToFileURL(single).href}?${n}#${n}`,
            ),
            esbuild: await look(
              page,
              (n) => `http://localhost:${own.port}/${n}`,
            ),
          }),
        );
        // The same pages, whichever bundler built them.
        expect(seen.site).toEqual(seen.esbuild);
        expect(seen.single).toEqual(seen.esbuild);
        // And they work: the <Script> file ran, the page drew both charts, and
        // each step moved its own chart, the built-in one at the first and the
        // module's at the second, from the first quarter to the second.
        const [opened, first, second] = seen.esbuild.bars;
        expect(seen.esbuild.counter).toBe("ran");
        const grew = (from: number[], to: number[]) =>
          from.length > 0 &&
          from.every((height, i) => (to[i] ?? 0) > height * 2);
        expect(heights(opened, "Built-in")).toEqual(heights(opened, "Module"));
        expect(
          grew(heights(opened, "Built-in"), heights(first, "Built-in")),
        ).toBe(true);
        expect(heights(first, "Module")).toEqual(heights(opened, "Module"));
        expect(grew(heights(first, "Module"), heights(second, "Module"))).toBe(
          true,
        );
      } finally {
        await host.stop(true);
        await own.stop(true);
      }
    }),
  120_000,
);
