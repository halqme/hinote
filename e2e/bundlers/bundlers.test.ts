// The deck bundled three ways, opened in Chrome: the hinote CLI's site, the
// CLI's one file, and the deck's own esbuild build behind its own server. The
// CLI is meant to bundle as any bundler does, so all three behave the same.
import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

import { chromeInstalled, type Page, withPage } from "./browser.ts";

const here = import.meta.dir;
let out: string;

async function sh(...command: string[]) {
  const proc = Bun.spawn(command, {
    cwd: here,
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stderr, code] = await Promise.all([
    new Response(proc.stderr).text(),
    proc.exited,
  ]);
  if (code !== 0) throw new Error(`${command.join(" ")}:\n${stderr}`);
}

beforeAll(async () => {
  out = await mkdtemp(join(tmpdir(), "hinote-bundlers-"));
  await sh("bun", "run", "build");
  await sh("bunx", "hinote", "build", "deck.tsx", "-o", join(out, "site"));
  await sh(
    "bunx",
    "hinote",
    "build",
    "deck.tsx",
    "--single",
    "-o",
    join(out, "one.html"),
  );
}, 120_000);

afterAll(() => rm(out, { recursive: true, force: true }));

// A directory served as a static host serves it.
function host(root: string) {
  return Bun.serve({
    port: 0,
    async fetch(request) {
      const path = new URL(request.url).pathname;
      for (const candidate of [path, `${path}.html`, `${path}index.html`]) {
        const file = Bun.file(join(root, candidate));
        if (await file.exists()) return new Response(file);
      }
      return new Response("Not found", { status: 404 });
    },
  });
}

// Each chart's bars, by its label, once the page has drawn every one.
const BARS = `(() => {
  const charts = Object.fromEntries([...document.querySelectorAll(".is-active [data-hinote-chart]")].map((figure) => [
    figure.querySelector("[aria-label]")?.getAttribute("aria-label"),
    [...figure.querySelectorAll(":scope > div .ts-chart__bar rect")].map((bar) => Math.round(bar.getBBox().height)),
  ]));
  const bars = Object.values(charts).flat();
  return bars.length === 4 && bars.every((height) => height > 0) ? charts : null;
})()`;

// What a person sees: the widget's slide, then the charts' slide as it opens
// and after each of its two steps, once the bars stop moving.
async function watch(page: Page, slide: (n: number) => string) {
  await page.open(slide(2));
  await page.until(
    `document.querySelector(".is-active .counter")?.textContent === "ran"`,
  );
  await page.open(slide(3));
  const opened = await page.settled(BARS, null);
  await page.press("ArrowRight");
  const first = await page.settled(BARS, opened);
  await page.press("ArrowRight");
  const second = await page.settled(BARS, first);
  return { bars: [opened, first, second], errors: [...page.errors] };
}

// The bars of one chart in what BARS saw.
function heights(seen: unknown, label: string): number[] {
  const bars: unknown =
    typeof seen === "object" && seen !== null
      ? Object.entries(seen).find(([key]) => key === label)?.[1]
      : undefined;
  return Array.isArray(bars)
    ? bars.filter((height) => typeof height === "number")
    : [];
}

// Each bar three times as tall, give or take a pixel's rounding.
function tripled(from: number[], to: number[]): boolean {
  return (
    from.length > 0 &&
    from.every((height, i) => Math.abs((to[i] ?? 0) - height * 3) <= 3)
  );
}

test.skipIf(!chromeInstalled())(
  "the CLI's site, the CLI's one file, and a server with its own esbuild build behave the same",
  async () => {
    const site = host(join(out, "site"));
    const { app } = await import("./server.ts");
    const own = Bun.serve({ port: 0, fetch: app.fetch });
    try {
      const seen = await withPage(async (page) => ({
        site: await watch(page, (n) => `http://localhost:${site.port}/${n}`),
        single: await watch(
          page,
          (n) => `${pathToFileURL(join(out, "one.html")).href}#${n}`,
        ),
        own: await watch(page, (n) => `http://localhost:${own.port}/${n}`),
      }));

      expect(seen.site).toEqual(seen.own);
      expect(seen.single).toEqual(seen.own);
      // The widget ran, and each step moved its own chart: the built-in one
      // at the first, the module's at the second, with no error on the way.
      // And they work: no error, and each step moved its own chart from the
      // first quarter to the second, three times as tall: the built-in one at
      // the first step, the module's at the second.
      const [opened, first, second] = seen.own.bars;
      expect(seen.own.errors).toEqual([]);
      expect(
        tripled(heights(opened, "Built-in"), heights(first, "Built-in")),
      ).toBe(true);
      expect(heights(first, "Module")).toEqual(heights(opened, "Module"));
      expect(heights(second, "Built-in")).toEqual(heights(first, "Built-in"));
      expect(tripled(heights(first, "Module"), heights(second, "Module"))).toBe(
        true,
      );
    } finally {
      await site.stop(true);
      await own.stop(true);
    }
  },
  120_000,
);
