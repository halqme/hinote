import { expect, test } from "bun:test";
import {
  chmod,
  mkdir,
  mkdtemp,
  readdir,
  rm,
  symlink,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

import { fixImportMeta, loadDeckFile } from "../src/build/load.ts";
import { deckSource } from "./support.ts";

const workspace = resolve(import.meta.dir, "../../..");

const values = { url: "file:///deck/a.tsx", dir: "/deck" };

// The bundle runs from elsewhere, so code that reads import.meta gets the
// file's real place. Words that only mention it stay as written.
test("rewrites import.meta in code, and leaves strings, comments, regexes, and slide text alone", () => {
  const source = `const a = import.meta.url; // import.meta.url
/* import.meta.dir */ const s = "import.meta.url";
const t = \`text import.meta.url \${import.meta.dir}\`;
const r = /import.meta.url/;
const spaced = import . meta . url;
const other = import.meta.env;
export const P = () => <p title="import.meta.url">import.meta.url {import.meta.url}</p>;`;
  expect(fixImportMeta(source, values, true))
    .toBe(`const a = "file:///deck/a.tsx"; // import.meta.url
/* import.meta.dir */ const s = "import.meta.url";
const t = \`text import.meta.url \${"/deck"}\`;
const r = /import.meta.url/;
const spaced = "file:///deck/a.tsx";
const other = import.meta.env;
export const P = () => <p title="import.meta.url">import.meta.url {"file:///deck/a.tsx"}</p>;`);
});

// In a .ts file `<T>` is a generic, so what follows is still code.
test("reads a generic in a file without JSX as code", () => {
  const source = "const id = <T>(x: T) => x; const u = import.meta.url;";
  expect(fixImportMeta(source, values, false)).toBe(
    'const id = <T>(x: T) => x; const u = "file:///deck/a.tsx";',
  );
});

test("rewrites import.meta.resolve in code and leaves strings and comments alone", () => {
  const source = `const css = import.meta.resolve("@font/mono/400.css"); // import.meta.resolve
const s = "import.meta.resolve";`;
  expect(fixImportMeta(source, values, false))
    .toBe(`const css = __hinoteResolve("file:///deck/a.tsx")("@font/mono/400.css"); // import.meta.resolve
const s = "import.meta.resolve";
import { resolve as __hinoteResolve } from "hinote:import-meta-resolve";
`);
});

async function makeProject(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), "hinote-load-test-"));
  await mkdir(join(dir, "node_modules/@test-scope/fake-font"), {
    recursive: true,
  });
  await mkdir(join(dir, "node_modules/fake-esm-only"), { recursive: true });
  await mkdir(join(dir, "helpers"), { recursive: true });
  await symlink(
    join(workspace, "node_modules/hono"),
    join(dir, "node_modules/hono"),
  );
  await writeFile(
    join(dir, "node_modules/@test-scope/fake-font/package.json"),
    JSON.stringify({
      name: "@test-scope/fake-font",
      exports: { "./400.css": "./400.css" },
    }),
  );
  await writeFile(
    join(dir, "node_modules/@test-scope/fake-font/400.css"),
    "/* fake-font-400 */",
  );
  await writeFile(
    join(dir, "node_modules/fake-esm-only/package.json"),
    JSON.stringify({
      name: "fake-esm-only",
      type: "module",
      exports: { ".": { import: "./index.mjs" } },
    }),
  );
  await writeFile(
    join(dir, "node_modules/fake-esm-only/index.mjs"),
    "export const ok = true;\n",
  );
  await writeFile(join(dir, "helpers/sibling.txt"), "sibling-content");
  await writeFile(
    join(dir, "helpers/read.ts"),
    `import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

export const fromUrl = readFileSync(new URL("./sibling.txt", import.meta.url), "utf8");
export const fromResolve = readFileSync(
  fileURLToPath(import.meta.resolve("./sibling.txt")),
  "utf8",
);
`,
  );
  await writeFile(
    join(dir, "deck.tsx"),
    deckSource(`import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { fromResolve, fromUrl } from "./helpers/read.ts";

const fontCss = readFileSync(
  fileURLToPath(import.meta.resolve("@test-scope/fake-font/400.css")),
  "utf8",
);
const esmEntry = import.meta.resolve("fake-esm-only");
const req = createRequire(import.meta.url);
const fontViaRequire = readFileSync(
  req.resolve("@test-scope/fake-font/400.css"),
  "utf8",
);

export default new Hinote().slide(() => (
  <div>
    <p>{fromUrl}</p>
    <p>{fromResolve}</p>
    <p>{fontCss}</p>
    <p>{fontViaRequire}</p>
    <p>{esmEntry.endsWith("fake-esm-only/index.mjs") ? "esm-ok" : esmEntry}</p>
  </div>
));`),
  );
  return dir;
}

test("loadDeckFile resolves import.meta.url, import.meta.resolve, and createRequire from source files", async () => {
  const dir = await makeProject();
  try {
    const deck = await loadDeckFile(join(dir, "deck.tsx"));
    const html = await deck.render();
    expect(html).toContain("sibling-content");
    expect(html).toContain("/* fake-font-400 */");
    expect(html).toContain("esm-ok");
    const cacheDir = join(dir, "node_modules/.cache/hinote");
    expect(await readdir(cacheDir)).toEqual([]);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("loadDeckFile falls back to tmpdir when node_modules is read-only", async () => {
  const dir = await makeProject();
  const nodeModules = join(dir, "node_modules");
  try {
    await chmod(nodeModules, 0o555);
    const deck = await loadDeckFile(join(dir, "deck.tsx"));
    const html = await deck.render();
    expect(html).toContain("sibling-content");
    expect(html).toContain("/* fake-font-400 */");
    expect(html).toContain("esm-ok");
  } finally {
    await chmod(nodeModules, 0o755);
    await rm(dir, { recursive: true, force: true });
  }
});
