import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join, relative } from "node:path";

import { type AnyHinote, presenter, sync } from "@hinotejs/core/internal";
import { Hono } from "hono";
import { toSSG } from "hono/ssg";

import { HinoteError, isHinoteError } from "../errors.ts";
import {
  copyAssets,
  readAssets,
  rewriteCssUrls,
  rewriteHtmlUrls,
} from "./assets.ts";
import { SCRIPTS_DIR, serveScripts } from "./scripts.ts";

export type BuildFile = {
  path: string;
  content: string | Uint8Array;
};

function withPresenterAndSync(app: Hono, enabled: boolean | undefined) {
  // Static sites have no server hub: presenter pages and audience windows of
  // one browser follow each other through BroadcastChannel, so both switches
  // turn on together when the build includes presenter pages. Omitted follows
  // HINOTE_PRESENTER=1, as before.
  const on = enabled ?? process.env.HINOTE_PRESENTER === "1";
  app.use("*", presenter({ enabled: on }));
  app.use("*", sync({ enabled: on }));
}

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
  withPresenterAndSync(app, options.presenter);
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

export type WriteSiteOptions = {
  presenter?: boolean;
  allowedRoots?: readonly string[];
};
export async function writeSite(
  deck: AnyHinote,
  deckDir: string,
  outDir: string,
  options: WriteSiteOptions = {},
): Promise<{ pages: string[]; copied: string[]; presenter: boolean }> {
  const { files } = await serveScripts(deck);
  const app = new Hono();
  withPresenterAndSync(app, options.presenter);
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
  const { copied, rewrites } = await copyAssets(
    await deck.render(),
    deckDir,
    outDir,
    options.allowedRoots ?? [],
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
  const wrotePresenter = pages.some((page) => {
    const rel = relative(outDir, page).replaceAll("\\", "/");
    return rel === "presenter.html" || rel === "presenter/index.html";
  });
  return { pages, copied, presenter: wrotePresenter };
}
