import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { HinoteError } from "../errors.ts";
import { sourceMeta } from "./load.ts";
import { bundle } from "./runtime.ts";

const PLACEHOLDER =
  /<script type="module" data-hinote-src="([^"]+)"><\/script>/g;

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

// Replaces each <Script> placeholder with nothing and appends one inline
// module per file before </body>, after the runtime that defines
// window.hinote. Module scripts run once the page is parsed, and copies of a
// slide (the presenter's previews) do not run them again. Each is named after
// its file, so a page that fetches another slide carrying the same script
// does not run it twice.
//
// The inliner bundles each file once, however many pages carry it, so it
// belongs to one loaded deck: `hinote dev` makes a new one when it loads the
// deck again after an edit.
export function scriptInliner(): (html: string) => Promise<string> {
  const modules = new Map<string, Promise<string>>();
  const module = (href: string) => {
    let code = modules.get(href);
    if (!code) {
      code = inlineModule(href);
      modules.set(href, code);
      code.catch(() => modules.delete(href));
    }
    return code;
  };
  return async (html) => {
    const files = [
      ...new Set([...html.matchAll(PLACEHOLDER)].map((m) => m[1] ?? "")),
    ];
    if (files.length === 0) return html;
    const tail: string[] = [];
    for (const href of files) tail.push(await module(href));
    const page = html.replace(PLACEHOLDER, "");
    const end = page.lastIndexOf("</body>");
    return end < 0
      ? page + tail.join("")
      : page.slice(0, end) + tail.join("") + page.slice(end);
  };
}

export function inlineScripts(html: string): Promise<string> {
  return scriptInliner()(html);
}

async function inlineModule(href: string): Promise<string> {
  const path = scriptPath(fileURLToPath(href.replace(/&amp;/g, "&")));
  let code: string;
  try {
    // import.meta names each file as it does in the deck, so a module the
    // server and the page both run, such as a chart's, knows itself by the
    // same URL in each.
    code = await bundle(path, [sourceMeta], "browser");
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    throw new HinoteError(`Could not bundle <Script> ${path}: ${message}`);
  }
  // The HTML parser ends a script at "</script".
  return `<script type="module" data-hinote-script="${href}">${code.replace(/<\/script/gi, "\\u003c/script")}</script>`;
}
