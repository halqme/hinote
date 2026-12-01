import { expect, test } from "bun:test";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

import { scopeCss } from "../src/deck/css.ts";
import { HinoteError } from "../src/errors.ts";
import { Hinote } from "../src/index.ts";

const slide = (text: string, options = {}) =>
  new Hinote().slide(options, () => <p>{text}</p>);

// The layer order the page declares, weakest first.
const layerOrder = (html: string) =>
  /@layer ([\w-]+(?:,[\w-]+)*);/.exec(html)?.[1]?.split(",");

test("deck, nested deck, and slide CSS land in layers from weakest to strongest", async () => {
  const deck = new Hinote({ css: "h2{color:red}" })
    .slide(slide("a"))
    .slide(
      new Hinote({ css: "h2{color:green}" })
        .slide(slide("b"))
        .slide(slide("c", { css: "h2{color:blue}" })),
    );
  const html = await deck.render();
  expect(layerOrder(html)).toEqual([
    "hinote",
    "hinote-0",
    "hinote-1",
    "hinote-slide",
  ]);
  expect(html).toMatch(
    /@layer hinote-0\{:where\(\.slide\)\{h2\{color:red\}\}\}/,
  );
  // The nested deck's CSS is written once and reaches its two slides only.
  expect(html.match(/h2\{color:green\}/g)).toHaveLength(1);
  const scopes = (html.match(/<section[^>]*>/g) ?? []).map(
    (tag) => /data-hinote-css="([^"]*)"/.exec(tag)?.[1],
  );
  expect(scopes[0]).toBeUndefined();
  expect(scopes[1]).toBe("d0");
  expect(scopes[2]).toBe("d0 s2");
});

test("reads CSS files when the deck renders", async () => {
  const dir = await mkdtemp(join(tmpdir(), "hinote-css-"));
  try {
    const file = join(dir, "deck.css");
    await writeFile(file, "h1 { color: teal; }");
    const deck = new Hinote({
      css: [pathToFileURL(file), "p{margin:1em}"],
    }).slide(slide("x"));
    const html = await deck.render();
    expect(html).toContain("h1 { color: teal; }");
    expect(html).toContain("p{margin:1em}");

    const missing = new Hinote({
      css: pathToFileURL(join(dir, "nope.css")),
    }).slide(slide("x"));
    await expect(missing.render()).rejects.toThrow(HinoteError);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("keeps at-rules that cannot nest at the top, and scopes the rest", () => {
  const css = `
    /* spin */ @keyframes spin { to { transform: rotate(1turn); } }
    @font-face { font-family: X; src: url(x.woff2); }
    @media print { h1 { color: black; } }
    & { padding: 0; }
    .a::before { content: "}"; }
  `;
  const out = scopeCss(css, ".s", "css");
  expect(out.startsWith("/* spin */ @keyframes spin")).toBe(true);
  expect(out).toContain("@font-face { font-family: X;");
  // Everything else sits inside the scope, braces in strings included.
  const scoped = out.slice(out.indexOf(".s{"));
  expect(scoped).toContain("@media print { h1 { color: black; } }");
  expect(scoped).toContain("& { padding: 0; }");
  expect(scoped).toContain('.a::before { content: "}"; }');
  expect(scoped.endsWith("}")).toBe(true);
});

test("rejects CSS it cannot place safely", () => {
  for (const css of [
    "h1{color:red}</style><script>",
    "h1{color:red",
    "h1{color:red}}",
    '@import "x.css";',
    "/* open",
  ])
    expect(() => scopeCss(css, ".s", "css")).toThrow(HinoteError);
  expect(() => new Hinote({ css: 1 } as never).slide(slide("x"))).toThrow(
    HinoteError,
  );
});
