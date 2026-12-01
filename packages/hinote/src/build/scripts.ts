import { existsSync } from "node:fs";
import { basename } from "node:path";
import { fileURLToPath } from "node:url";

import type { DocumentOptions, Hinote } from "@hinote/core/internal";

import { HinoteError } from "../errors.ts";
import { type BrowserChunk, bundleBrowser } from "./runtime.ts";

const PLACEHOLDER =
  /<script type="module" data-hinote-src="([^"]+)"><\/script>/g;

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

const hrefOf = (attribute: string) => attribute.replace(/&amp;/g, "&");

// The <Script> files a page names, each once.
function scriptHrefs(html: string): string[] {
  return [
    ...new Set([...html.matchAll(PLACEHOLDER)].map((m) => hrefOf(m[1] ?? ""))),
  ];
}

// Safe inside a <script>: no "<" survives to end it.
const scriptJson = (value: unknown) =>
  JSON.stringify(value).replace(/</g, "\\u003c");

// The import map ends <head>: after <base>, which its URLs are relative
// to, and before any module script, which all sit in <body>.
function withImportMap(html: string, imports: Record<string, string>): string {
  const map = `<script type="importmap">${scriptJson({ imports })}</script>`;
  const at = html.indexOf("</head>");
  return at < 0 ? map + html : html.slice(0, at) + map + html.slice(at);
}

// Module scripts run in document order once the page is parsed, so these go
// at the end of <body>, after the runtime that defines window.hinote. Each is
// named after its file, so a page that fetches another slide carrying the
// same script does not run it twice.
function withScripts(html: string, tags: readonly string[]): string {
  const page = html.replace(PLACEHOLDER, "");
  const end = page.lastIndexOf("</body>");
  const tail = tags.join("");
  return end < 0 ? page + tail : page.slice(0, end) + tail + page.slice(end);
}

export type Scripts = {
  // The bundled files, by name under SCRIPTS_DIR.
  readonly files: ReadonlyMap<string, string>;
  // A page that loads each <Script> file it names from SCRIPTS_DIR, with an
  // import map that names every file of the deck by its source URL, so code
  // in the page, such as a chart's, can import the module the server did.
  page(html: string): string;
  // The same page with every file inside it, for one HTML file that opens
  // without a server: the import map holds each file as a data: URL.
  single(html: string): string;
};

// Every <Script> file the deck names, in one build: what they share is
// bundled once, into a chunk of its own. `html` is a page with every slide.
export async function bundleScripts(html: string): Promise<Scripts> {
  const hrefs = scriptHrefs(html);
  const sources = new Map(
    hrefs.map((href) => [scriptPath(fileURLToPath(href)), href]),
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
  const files = new Map(chunks.map((chunk) => [chunk.fileName, chunk.code]));
  // Each <Script> file's href, with the bundled file it became.
  const entries = new Map<string, string>();
  for (const chunk of chunks) {
    const href = chunk.entry ? sources.get(chunk.entry) : undefined;
    if (href) entries.set(href, chunk.fileName);
  }
  const served = (name: string) => `${SCRIPTS_DIR}/${name}`;
  return {
    files,
    page(page) {
      if (entries.size === 0) return page;
      const named = scriptHrefs(page);
      // Every page carries the whole map, scripts or not: a page fetches the
      // next slide and runs its scripts, and a page cannot add to its import
      // map once it has loaded a module.
      const imports: Record<string, string> = {};
      // An import map takes a relative URL only as ./ or ../, against
      // <base>, the deck root.
      for (const [href, name] of entries) imports[href] = `./${served(name)}`;
      return withImportMap(
        withScripts(
          page,
          named.map(
            (href) =>
              `<script type="module" src="${served(entries.get(href) ?? "")}"></script>`,
          ),
        ),
        imports,
      );
    },
    single(page) {
      const named = scriptHrefs(page);
      if (named.length === 0) return page;
      // A data: URL has no directory to resolve "./chunk.js" against, so each
      // file imports the others by a name the import map holds.
      const specifier = (name: string) => `hinote-scripts/${name}`;
      const imports: Record<string, string> = {};
      for (const chunk of chunks) {
        let code = chunk.code;
        for (const name of chunk.imports)
          code = code.replace(
            new RegExp(`(["'\`])\\./${RegExp.escape(name)}\\1`, "g"),
            (_, quote: string) => `${quote}${specifier(name)}${quote}`,
          );
        imports[specifier(chunk.fileName)] =
          `data:text/javascript;base64,${Buffer.from(code).toString("base64")}`;
      }
      for (const [href, name] of entries)
        imports[href] = imports[specifier(name)] ?? "";
      return withImportMap(
        withScripts(
          page,
          named.map(
            (href) =>
              `<script type="module" data-hinote-script="${href.replace(/"/g, "&quot;")}">import ${JSON.stringify(href)};</script>`,
          ),
        ),
        imports,
      );
    },
  };
}

// One HTML file with every <Script> file inside it.
export async function inlineScripts(html: string): Promise<string> {
  return (await bundleScripts(html)).single(html);
}

// Has the deck's pages load its <Script> files from SCRIPTS_DIR, which the
// deck answers too, as a site serves its bundled scripts. They are bundled
// once, from every slide, when a page first needs them, so the deck belongs
// to one load: `hinote dev` makes a new one when it loads the deck again.
export function serveScripts(
  deck: Hinote<DocumentOptions>,
): () => Promise<Scripts> {
  let built: Promise<Scripts> | undefined;
  const scripts = () => (built ??= deck.render().then(bundleScripts));
  deck.transform = async (html) => (await scripts()).page(html);
  deck.get(`/${SCRIPTS_DIR}/:name`, async (c) => {
    const code = (await scripts()).files.get(c.req.param("name"));
    return code === undefined
      ? c.notFound()
      : c.body(code, 200, {
          "content-type": "text/javascript; charset=utf-8",
        });
  });
  return scripts;
}
