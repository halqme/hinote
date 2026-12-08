// The deck's own build, as an app that serves it would have: esbuild bundles
// the files the slides import by file URL, with code splitting, into
// dist/assets/, and dist/importmap.json names each bundle under that URL.
//   bun run build
import { mkdir, writeFile } from "node:fs/promises";
import { basename } from "node:path";
import { fileURLToPath } from "node:url";

import described from "@hinotejs/chart/described";
import { build } from "esbuild";

import counter from "./counter.client.tsx";
import sales from "./sales.chart.ts";

const dist = fileURLToPath(new URL("./dist", import.meta.url));

// Each module a slide puts on the page, by the URL the page imports it by.
const files = {
  counter: counter.url,
  sales: sales.url,
  described: described.url,
};

const result = await build({
  entryPoints: Object.fromEntries(
    Object.entries(files).map(([name, url]) => [name, fileURLToPath(url)]),
  ),
  bundle: true,
  splitting: true,
  format: "esm",
  platform: "browser",
  minify: true,
  outdir: `${dist}/assets`,
  entryNames: "[name]-[hash]",
  metafile: true,
});

const imports: Record<string, string> = {};
for (const [output, { entryPoint }] of Object.entries(result.metafile.outputs))
  for (const [name, url] of Object.entries(files))
    if (entryPoint && basename(output).startsWith(`${name}-`))
      imports[url] = `/assets/${basename(output)}`;

await mkdir(dist, { recursive: true });
await writeFile(`${dist}/importmap.json`, JSON.stringify(imports, null, 2));
