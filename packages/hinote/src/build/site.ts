import { mkdir, writeFile } from "node:fs/promises";
import { join, relative } from "node:path";

import { type AnyHinote, presenter } from "@hinotejs/core/internal";
import { Hono } from "hono";
import { toSSG } from "hono/ssg";

import { HinoteError, isHinoteError } from "../errors.ts";
import { copyAssets, readAssets } from "./assets.ts";
import { SCRIPTS_DIR, serveScripts } from "./scripts.ts";

export type BuildFile = {
  // Path relative to the output root, using forward slashes (e.g. "index.html", "_hinote/deck.css").
  path: string;
  // UTF-8 text for HTML, CSS, and JS; bytes for binary assets.
  content: string | Uint8Array;
};

// Builds every page the deck answers, its shared stylesheet and runtime,
// bundled <Script> files, and referenced assets into memory without touching
// the filesystem.
export async function buildSite(
  deck: AnyHinote,
  deckDir: string,
  options: { presenter?: boolean } = {},
): Promise<{
  files: BuildFile[];
  assetSources: ReadonlyMap<string, string>;
}> {
  const { files: scriptFiles } = await serveScripts(deck);
  const app = new Hono();
  if (options.presenter !== undefined)
    app.use("*", presenter({ enabled: options.presenter }));
  app.route("/", deck);
  const entries = new Map<string, string | Uint8Array>();
  const result = await toSSG(
    app,
    {
      mkdir: async () => undefined,
      writeFile: async (filePath, data) => {
        const normalized = filePath
          .replaceAll("\\", "/")
          .replace(/^\.\//, "")
          .replace(/^\/+/, "");
        entries.set(normalized, data);
      },
    },
    { dir: "." },
  );
  if (!result.success)
    throw isHinoteError(result.error)
      ? result.error
      : new HinoteError(
          `Could not write the site: ${result.error?.message ?? "unknown error"}`,
          { code: "build-failed" },
        );
  for (const [name, code] of scriptFiles)
    entries.set(`${SCRIPTS_DIR}/${name}`, code);
  const assets = await readAssets(await deck.render(), deckDir);
  const assetSources = new Map<string, string>();
  for (const asset of assets) {
    entries.set(asset.path, asset.content);
    assetSources.set(asset.path, asset.source);
  }
  const files: BuildFile[] = [...entries.entries()]
    .map(([path, content]) => ({ path, content }))
    .sort((a, b) => a.path.localeCompare(b.path, "en", { numeric: true }));
  return { files, assetSources };
}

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
  const copied = await copyAssets(await deck.render(), deckDir, outDir);
  const pages = (result.files ?? [])
    .filter((file) => file.endsWith(".html"))
    .sort((a, b) =>
      relative(outDir, a).localeCompare(relative(outDir, b), "en", {
        numeric: true,
      }),
    );
  return { pages, copied };
}
