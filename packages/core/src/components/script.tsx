import { jsx } from "hono/jsx";

import { HinoteError } from "../errors.ts";
import { type ClientModule, isClientModule } from "./client-module.ts";

export type ScriptProps =
  | {
      // A client module the slide imports:
      // import poll from "./poll.client.ts"; <Script module={poll} />.
      module: ClientModule;
      src?: never;
    }
  | {
      // The URL of a script you built yourself, which the page loads as it is.
      module?: never;
      src: string;
    };

// A module script that imports a file by its file URL. Whoever bundles the
// file, the hinote CLI or the deck's own build, names its bundle under that
// URL in the page's import map. It is named after the file, so the page runs
// it once, after window.hinote exists.
export function importModule(href: string, code: string) {
  return jsx("script", {
    type: "module",
    "data-hinote-script": href,
    dangerouslySetInnerHTML: { __html: code.replace(/</g, "\\u003c") },
  });
}

// The file URLs a page's module scripts import, each once: what the import
// map has to name.
export function fileImports(html: string): string[] {
  const found = new Set<string>();
  for (const [, href] of html.matchAll(
    /\bimport\s*(?:[\w${}\s,*]+\bfrom\s*)?"(file:\/\/[^"]+)"/g,
  ))
    if (href) found.add(href);
  return [...found];
}

const MODULE_HINT =
  "Put the code in a client module, export default clientModule(import.meta.url, (hinote) => { ... }), import it in the slide, and pass it: <Script module={poll} />.";

// Puts a client module on the page: the page imports it, once, and runs its
// setup with the page's hinote. A string src is an ordinary module script
// the page loads from that URL, such as one you built yourself.
export function Script(props: ScriptProps) {
  if (props.module !== undefined) {
    if (!isClientModule(props.module))
      throw new HinoteError("<Script module> must be a client module.", {
        code: "script-module",
        hint: MODULE_HINT,
      });
    const url = JSON.stringify(props.module.url);
    return importModule(
      props.module.url,
      `import client from ${url};client.setup(hinote);`,
    );
  }
  if (typeof props.src !== "string" || props.src === "")
    throw new HinoteError(
      "<Script> needs a module, or the src of a built script.",
      {
        code: "script-module",
        hint: MODULE_HINT,
      },
    );
  // A browser loads a string as is, and cannot run TypeScript or JSX.
  if (/\.(?:[cm]?ts|tsx|jsx)(?:[?#].*)?$/.test(props.src))
    throw new HinoteError(
      `<Script src="${props.src}"> names a source file, which the browser cannot load.`,
      { code: "script-src", hint: MODULE_HINT },
    );
  return jsx("script", { type: "module", src: props.src });
}

// A package can put browser code it built itself into a slide as
// `<script type="module" data-hinote-script="name">`, such as the data
// @hinotejs/chart hands each chart. However many slides carry one, the page runs it
// once: the first of each name moves to the end of <body>, after the
// runtime that defines window.hinote, and the rest are dropped.
const PACKAGED =
  /<script type="module" data-hinote-script="([^"]+)">([\s\S]*?)<\/script>/g;

export function gatherScripts(html: string): string {
  const scripts = new Map<string, string>();
  const page = html.replace(PACKAGED, (whole, name: string) => {
    if (!scripts.has(name)) scripts.set(name, whole);
    return "";
  });
  if (scripts.size === 0) return html;
  const end = page.lastIndexOf("</body>");
  const tail = [...scripts.values()].join("");
  return end < 0 ? page + tail : page.slice(0, end) + tail + page.slice(end);
}
