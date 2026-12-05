import { existsSync } from "node:fs";
import { basename } from "node:path";
import { fileURLToPath } from "node:url";

import {
  type DocumentOptions,
  fileImports,
  type Hinote,
} from "@hinotejs/core/internal";

import { HinoteError } from "../errors.ts";
import { type BrowserChunk, bundleBrowser } from "./runtime.ts";

// Where the pages load the bundled scripts from, under the deck root.
export const SCRIPTS_DIR = "_hinote/scripts";

// TypeScript's rule for relative imports: `./x.js` names the file compiled
// from `./x.ts` or `./x.tsx`. A package written that way can point <Script> at
// `new URL("./x.client.js", import.meta.url)` and find its source in src/
// and its build in dist/.
export function scriptPath(path: string): string {
  if (existsSync(path) || !/\.[cm]?js$/.test(path)) return path;
  const stem = path.replace(/\.([cm]?)js$/, ".$1ts");
  for (const source of [stem, `${stem}x`])
    if (existsSync(source)) return source;
  return path;
}

export type Scripts = {
  // The bundled files, by name under SCRIPTS_DIR.
  readonly files: ReadonlyMap<string, string>;
  // Each file URL the pages import, with the bundled file it became.
  readonly entries: ReadonlyMap<string, string>;
  readonly chunks: readonly BrowserChunk[];
};

// Every file the page imports by its file URL, <Script> files and chart
// modules alike, in one build, as any bundler builds a site's scripts: what
// they share is bundled once, into a chunk of its own.
export async function bundleScripts(html: string): Promise<Scripts> {
  const sources = new Map(
    fileImports(html).map((href) => [scriptPath(fileURLToPath(href)), href]),
  );
  let chunks: BrowserChunk[] = [];
  if (sources.size > 0)
    try {
      chunks = await bundleBrowser([...sources.keys()]);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      const files = [...sources.keys()].map((path) => basename(path));
      throw new HinoteError(
        `Could not bundle <Script> ${files.join(", ")}: ${message}`,
      );
    }
  const entries = new Map<string, string>();
  for (const chunk of chunks) {
    const href = chunk.entry ? sources.get(chunk.entry) : undefined;
    if (href) entries.set(href, chunk.fileName);
  }
  return {
    files: new Map(chunks.map((chunk) => [chunk.fileName, chunk.code])),
    entries,
    chunks,
  };
}

// The import map of pages that load the files from SCRIPTS_DIR. An import map
// takes a relative URL only as ./ or ../, against <base>, the deck root.
function servedMap(scripts: Scripts): Record<string, string> {
  const imports: Record<string, string> = {};
  for (const [href, name] of scripts.entries)
    imports[href] = `./${SCRIPTS_DIR}/${name}`;
  return imports;
}

// The import map of one HTML file that opens without a server: every file is
// in it as a data: URL. A data: URL has no directory to resolve "./chunk.js"
// against, so each file imports the others by a name the map holds.
function inlineMap(scripts: Scripts): Record<string, string> {
  const specifier = (name: string) => `hinote-scripts/${name}`;
  const imports: Record<string, string> = {};
  for (const chunk of scripts.chunks) {
    let code = chunk.code;
    for (const name of chunk.imports)
      code = code.replace(
        new RegExp(`(["'\`])\\./${RegExp.escape(name)}\\1`, "g"),
        (_, quote: string) => `${quote}${specifier(name)}${quote}`,
      );
    imports[specifier(chunk.fileName)] =
      `data:text/javascript;base64,${Buffer.from(code).toString("base64")}`;
  }
  for (const [href, name] of scripts.entries)
    imports[href] = imports[specifier(name)] ?? "";
  return imports;
}

// Bundles what the deck's slides import, names the bundles in its import map,
// and has the deck answer SCRIPTS_DIR, as a site serves its bundled scripts.
// The deck belongs to one load: `hinote dev` bundles again when it loads the
// deck again.
export async function serveScripts(
  deck: Hinote<DocumentOptions>,
): Promise<Scripts> {
  const scripts = await bundleScripts(await deck.render());
  deck.importMap = { ...deck.importMap, ...servedMap(scripts) };
  deck.get(`/${SCRIPTS_DIR}/:name`, (c) => {
    const code = scripts.files.get(c.req.param("name"));
    return code === undefined
      ? c.notFound()
      : c.body(code, 200, {
          "content-type": "text/javascript; charset=utf-8",
        });
  });
  return scripts;
}

// The deck as one HTML file, with every file its slides import inside it.
export async function renderSingle(
  deck: Hinote<DocumentOptions>,
): Promise<string> {
  const scripts = await bundleScripts(await deck.render());
  deck.importMap = { ...deck.importMap, ...inlineMap(scripts) };
  return deck.render();
}

// A page rendered elsewhere, with every file it imports inside it, in an
// import map that ends its <head>: what `hinote inline` prints.
export async function inlineScripts(html: string): Promise<string> {
  const imports = inlineMap(await bundleScripts(html));
  if (Object.keys(imports).length === 0) return html;
  const map = `<script type="importmap">${JSON.stringify({ imports }).replace(/</g, "\\u003c")}</script>`;
  const at = html.indexOf("</head>");
  return at < 0 ? map + html : html.slice(0, at) + map + html.slice(at);
}
