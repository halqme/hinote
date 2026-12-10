import { mkdir, writeFile } from "node:fs/promises";
import { join, relative } from "node:path";

import { type AnyHinote, presenter } from "@hinotejs/core/internal";
import { Hono } from "hono";
import { toSSG } from "hono/ssg";

import { HinoteError } from "../errors.ts";
import { copyAssets } from "./assets.ts";
import { SCRIPTS_DIR, serveScripts } from "./scripts.ts";

export type WriteSiteOptions = {
  // true or false overrides HINOTE_PRESENTER for this build. Left out,
  // HINOTE_PRESENTER=1 in the environment decides.
  presenter?: boolean;
};

// Writes every page the deck answers, by asking the deck for each of its
// routes as Hono's static site generation does: index.html for the first
// slide, 2.html, 3.html for the rest, and, when the presenter is enabled,
// presenter.html and presenter/2.html; then the stylesheet, the runtime,
// and the bundled <Script> files the pages share, under _hinote/, and the
// files the slides refer to. Pages link to each other relative to the deck
// root, so the site works under any path.
export async function writeSite(
  deck: AnyHinote,
  deckDir: string,
  outDir: string,
  options: WriteSiteOptions = {},
): Promise<{ pages: string[]; copied: string[]; presenter: boolean }> {
  const { files } = await serveScripts(deck);
  const app = new Hono();
  if (options.presenter !== undefined)
    app.use(presenter({ enabled: options.presenter }));
  app.route("/", deck);
  const result = await toSSG(app, { mkdir, writeFile }, { dir: outDir });
  if (!result.success)
    throw result.error instanceof HinoteError
      ? result.error
      : new HinoteError(
          `Could not write the site: ${result.error?.message ?? "unknown error"}`,
        );
  // The <Script> files the pages load, as a site serves its bundled scripts.
  if (files.size > 0)
    await mkdir(join(outDir, SCRIPTS_DIR), { recursive: true });
  for (const [name, code] of files)
    await writeFile(join(outDir, SCRIPTS_DIR, name), code);
  // Every slide is in the single page, so it names every file they load.
  const copied = await copyAssets(await deck.render(), deckDir, outDir);
  const pages = (result.files ?? [])
    .filter((file) => file.endsWith(".html"))
    .sort((a, b) =>
      relative(outDir, a).localeCompare(relative(outDir, b), "en", {
        numeric: true,
      }),
    );
  const wrotePresenter = pages.some(
    (page) => relative(outDir, page) === "presenter.html",
  );
  return { pages, copied, presenter: wrotePresenter };
}
