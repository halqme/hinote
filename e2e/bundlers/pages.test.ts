import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { type Page, withPage } from "./browser.ts";

const here = import.meta.dir;
let out: string;

beforeAll(async () => {
  out = await mkdtemp(join(tmpdir(), "hinote-pages-"));
  const proc = Bun.spawn(
    ["bunx", "hinote", "build", "pages.tsx", "-o", join(out, "site")],
    {
      cwd: here,
      stdout: "pipe",
      stderr: "pipe",
      env: { ...process.env, HINOTE_PRESENTER: "1" },
    },
  );
  const [stderr, code] = await Promise.all([
    new Response(proc.stderr).text(),
    proc.exited,
  ]);
  if (code !== 0) throw new Error(`hinote build:\n${stderr}`);
}, 120_000);

afterAll(() => rm(out, { recursive: true, force: true }));

const MOVING = `document.getAnimations().some((a) => a.effect?.pseudoElement === "::view-transition-new(hinote-stage)")`;

const PAGE_TRANSFORMS = `(() => {
  const group = document.getAnimations().find((a) => a.effect?.pseudoElement === "::view-transition-group(hinote-page)");
  const frames = group?.effect?.getKeyframes() ?? [];
  return frames.length > 0 ? [frames[0].transform, frames.at(-1).transform] : null;
})()`;

const NUMBER = `document.querySelector(".is-active > .hinote-page")?.textContent`;

async function turn(page: Page) {
  await page.press("ArrowRight");
  await page.until(MOVING);
  const place = await page.read(PAGE_TRANSFORMS);
  await page.until(`!(${MOVING})`);
  return { place, number: await page.read(NUMBER) };
}

function serveLikeStaticHost() {
  return Bun.serve({
    port: 0,
    async fetch(request) {
      const path = new URL(request.url).pathname;
      for (const candidate of [path, `${path}.html`, `${path}index.html`]) {
        const file = Bun.file(join(out, "site", candidate));
        if (await file.exists()) return new Response(file);
      }
      return new Response("Not found", { status: 404 });
    },
  });
}

test("the page number stays put while slide and zoom transitions move the slide", async () => {
  const site = serveLikeStaticHost();
  try {
    const seen = await withPage(async (page) => {
      const watch = async (path: string) => {
        await page.open(`http://localhost:${site.port}${path}`);
        await page.until(`${NUMBER} === "1 / 3"`);
        return [await turn(page), await turn(page)];
      };
      return {
        view: await watch("/1"),
        presenter: await watch("/presenter/1"),
        errors: await page.errors(),
      };
    });

    expect(seen.errors).toEqual([]);
    for (const turns of [seen.view, seen.presenter]) {
      expect(turns.map(({ number }) => number)).toEqual(["2 / 3", "3 / 3"]);
      for (const { place } of turns) {
        const [from, to]: unknown[] = Array.isArray(place) ? place : [];
        expect(from).toEqual(expect.any(String));
        expect(to).toBe(from);
      }
    }
  } finally {
    await site.stop(true);
  }
}, 120_000);

test("the view moves from its previous and next icons", async () => {
  const site = serveLikeStaticHost();
  try {
    const seen = await withPage(async (page) => {
      await page.open(`http://localhost:${site.port}/1`);
      await page.until(`${NUMBER} === "1 / 3"`);
      await page.moveMouse();
      await page.click('#hinote-nav [data-action="next"]');
      await page.until(`${NUMBER} === "2 / 3" && !(${MOVING})`);
      const forward = await page.read("location.pathname");
      await page.moveMouse();
      await page.click('#hinote-nav [data-action="prev"]');
      await page.until(`${NUMBER} === "1 / 3" && !(${MOVING})`);
      const back = await page.read("location.pathname");
      return { forward, back, errors: await page.errors() };
    });
    expect(seen).toEqual({ forward: "/2", back: "/1", errors: [] });
  } finally {
    await site.stop(true);
  }
}, 120_000);
