import { jsx } from "hono/jsx";

import { HinoteError } from "../errors.ts";

export type ScriptProps = {
  // A file to bundle for the browser, `new URL("./chart.client.tsx",
  // import.meta.url)`, or the URL of a script you built yourself.
  src: URL | string;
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

// Marks where a page needs a script. A file URL is imported by that URL, so
// whoever bundles the deck, the hinote CLI or its own build, bundles the file
// and names the bundle in the import map. A string is an ordinary module
// script the page loads from that URL.
export function Script(props: ScriptProps) {
  if (props.src instanceof URL) {
    if (props.src.protocol !== "file:")
      throw new HinoteError(
        `<Script src> must be a file URL or a string, not ${props.src.href}.`,
      );
    return importModule(
      props.src.href,
      `import ${JSON.stringify(props.src.href)};`,
    );
  }
  if (typeof props.src !== "string" || props.src === "")
    throw new HinoteError("<Script> needs src.");
  // A browser loads a string as is, and cannot run TypeScript or JSX.
  if (/\.(?:[cm]?ts|tsx|jsx)(?:[?#].*)?$/.test(props.src))
    throw new HinoteError(
      `<Script src="${props.src}"> names a source file, which the browser cannot load.`,
      {
        code: "script-src",
        hint: `Pass a file URL so hinote bundles it: <Script src={new URL("${props.src}", import.meta.url)} />`,
      },
    );
  return jsx("script", { type: "module", src: props.src });
}

// A package can put browser code it built itself into a slide as
// `<script type="module" data-hinote-script="name">`, such as the data
// @hinote/chart hands each chart. However many slides carry one, the page runs it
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
