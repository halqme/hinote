import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join, relative } from "node:path";

import type { AnyHinote } from "@hinotejs/core/internal";
import { toSSG } from "hono/ssg";

import { HinoteError } from "../errors.ts";
import { copyAssets, rewriteCssUrls, rewriteHtmlUrls } from "./assets.ts";
import { SCRIPTS_DIR, serveScripts } from "./scripts.ts";

// Writes every page the deck answers, by asking the deck for each of its
// routes as Hono's static site generation does: index.html for the first
// slide, 2.html, 3.html for the rest, and, when the deck turns the presenter
// on, presenter.html and presenter/2.html; then the stylesheet, the runtime,
// and the bundled <Script> files the pages share, under _hinote/, and the
// files the slides refer to. Pages link to each other relative to the deck
// root, so the site works under any path.
export async function writeSite(
  deck: AnyHinote,
  deckDir: string,
  outDir: string,
  allowedRoots: readonly string[] = [],
): Promise<{ pages: string[]; copied: string[] }> {
  const { files } = await serveScripts(deck);
  const result = await toSSG(deck, { mkdir, writeFile }, { dir: outDir });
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
  const { copied, rewrites } = await copyAssets(
    await deck.render(),
    deckDir,
    outDir,
    allowedRoots,
  );
  if (rewrites.size > 0) {
    for (const file of result.files ?? []) {
      if (file.endsWith(".html")) {
        const html = await readFile(file, "utf8");
        const updated = rewriteHtmlUrls(html, rewrites, { keepSuffix: true });
        if (updated !== html) await writeFile(file, updated);
      } else if (file.endsWith(".css")) {
        const cssDir = dirname(file);
        const cssRewrites = new Map(
          [...rewrites].map(([from, to]) => [
            from,
            relative(cssDir, join(outDir, to)).replaceAll("\\", "/"),
          ]),
        );
        const css = await readFile(file, "utf8");
        const updated = rewriteCssUrls(css, cssRewrites);
        if (updated !== css) await writeFile(file, updated);
      }
    }
  }
  const pages = (result.files ?? [])
    .filter((file) => file.endsWith(".html"))
    .sort((a, b) =>
      relative(outDir, a).localeCompare(relative(outDir, b), "en", {
        numeric: true,
      }),
    );
  return { pages, copied };
}
