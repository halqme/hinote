import { expect, test } from "bun:test";
import {
  chmod,
  copyFile,
  mkdir,
  readdir,
  readFile,
  rm,
  symlink,
  writeFile,
} from "node:fs/promises";
import { basename, join, relative, resolve } from "node:path";
import { pathToFileURL } from "node:url";

import { Hono } from "hono";

import { loadDeckFile } from "../src/build/load.ts";
import { serve } from "../src/build/runtime.ts";
import { scriptPath } from "../src/build/scripts.ts";
import { createDevApp, resolveInside } from "../src/build/server.ts";
import {
  api,
  cli,
  deckSource,
  inlinedCode,
  inTempDir,
  run,
  tempDir,
} from "./support.ts";

const repo = resolve(import.meta.dir, "..");

test("a misspelled command suggests the one meant", () =>
  inTempDir(async (dir) => {
    const typo = await run(["biuld"], dir);
    expect(typo.code).toBe(2);
    expect(typo.stderr).toContain("Did you mean build?");
    const far = await run(["zzzzzz"], dir);
    expect(far.stderr).not.toContain("Did you mean");
  }));

test("loads a changed deck again instead of the cached module", () =>
  inTempDir(async (dir) => {
    const file = join(dir, "deck.tsx");
    await writeFile(
      file,
      deckSource(`export default new Hinote().slide(() => <p>one</p>)`),
    );
    const first = await (await loadDeckFile(file)).render();
    await writeFile(
      file,
      deckSource(`export default new Hinote().slide(() => <p>two</p>)`),
    );
    const second = await (await loadDeckFile(file)).render();
    expect(first).toContain("one");
    expect(first).not.toContain(">two<");
    expect(second).toContain("two");
  }));

// A package that loads a worker or WebAssembly from next to itself finds it
// through import.meta.url.
test("import.meta in a package the deck imports points at the package", () =>
  inTempDir(async (dir) => {
    const pkg = join(dir, "node_modules/near-file");
    await mkdir(pkg, { recursive: true });
    await writeFile(
      join(pkg, "package.json"),
      '{"name":"near-file","type":"module","exports":"./index.js"}',
    );
    await writeFile(join(pkg, "word.txt"), "from the package");
    await writeFile(
      join(pkg, "index.js"),
      `import { readFileSync } from "node:fs";
export const word = readFileSync(new URL("./word.txt", import.meta.url), "utf8");`,
    );
    await writeFile(
      join(dir, "deck.tsx"),
      deckSource(
        `import { word } from "near-file";\nexport default new Hinote().slide(() => <p>{word}</p>)`,
      ),
    );
    const html = await (await loadDeckFile(join(dir, "deck.tsx"))).render();
    expect(html).toContain("<p>from the package</p>");
  }));

test("import.meta in deck files points at the files, not the bundle", () =>
  inTempDir(async (dir) => {
    await mkdir(join(dir, "slides"));
    await mkdir(join(dir, "data"));
    await writeFile(join(dir, "data/talk.json"), '{"title":"from data"}');
    await writeFile(
      join(dir, "slides/data.tsx"),
      deckSource(`
async function Title() {
  const data = await Bun.file(new URL("../data/talk.json", import.meta.url)).json();
  return <h1>{data.title}</h1>;
}
export default new Hinote().slide(() => <div><Title /><p>{import.meta.dir}</p></div>)`),
    );
    await writeFile(
      join(dir, "deck.tsx"),
      deckSource(
        `import data from "./slides/data.tsx"\nexport default new Hinote().slide(data)`,
      ),
    );
    const html = await (await loadDeckFile(join(dir, "deck.tsx"))).render();
    expect(html).toContain("<h1>from data</h1>");
    expect(html).toContain(`<p>${join(dir, "slides")}</p>`);
  }));

test("CSS imported as text reaches the page, under hinote and in a server of your own", async () => {
  const dir = await tempDir();
  const probe = Bun.serve({ port: 0, fetch: () => new Response() });
  const port = probe.port;
  await probe.stop(true);
  try {
    await writeFile(join(dir, "style.css"), "h1 { color: teal; }");
    await writeFile(join(dir, "logo.svg"), "<svg/>");
    await writeFile(
      join(dir, "deck.tsx"),
      deckSource(`import style from "./style.css" with { type: "text" }
export default new Hinote({ css: style }).slide(() => <div><h1>x</h1><img src="./logo.svg" /></div>)`),
    );
    const html = await (await loadDeckFile(join(dir, "deck.tsx"))).render();
    expect(html).toContain("h1 { color: teal; }");

    // The Bun server in skills/core/references/serving.md: the deck mounted next to what hinote assets copied.
    expect((await run(["assets", "deck.tsx", "-o", "public"], dir)).code).toBe(
      0,
    );
    // Bun reads JSX settings from tsconfig.json, as a project from init has.
    await writeFile(
      join(dir, "tsconfig.json"),
      JSON.stringify({
        compilerOptions: { jsx: "react-jsx", jsxImportSource: "hono/jsx" },
      }),
    );
    await writeFile(
      join(dir, "server.ts"),
      `import { Hono } from "hono";
import { serveStatic } from "@hono/bun";
import deck from "./deck.tsx";
const app = new Hono();
app.route("/", deck);
app.use("/*", serveStatic({ root: "./public" }));
Bun.serve({ fetch: app.fetch, port: ${port} });`,
    );
    const proc = Bun.spawn(["bun", "server.ts"], {
      cwd: dir,
      stdout: "pipe",
      stderr: "pipe",
    });
    try {
      const page = await (
        await waitFor(`http://127.0.0.1:${port}/`, proc)
      ).text();
      const stylesheet = /<link rel="stylesheet" href="([^"]*)"/.exec(
        page,
      )?.[1];
      expect(
        await (await fetch(`http://127.0.0.1:${port}/${stylesheet}`)).text(),
      ).toContain("h1 { color: teal; }");
      expect(
        await (await fetch(`http://127.0.0.1:${port}/logo.svg`)).text(),
      ).toBe("<svg/>");
      expect((await fetch(`http://127.0.0.1:${port}/deck.tsx`)).status).toBe(
        404,
      );
    } finally {
      proc.kill();
      await proc.exited;
    }
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("CSS imported as an object says how to import it as text", async () => {
  const { Hinote } = await import("../src/index.ts");
  expect(() => new Hinote({ css: {} as never })).toThrow(
    'with { type: "text" }',
  );
});

test("a default export that is not a deck is refused", () =>
  inTempDir(async (dir) => {
    const file = join(dir, "deck.tsx");
    await writeFile(file, deckSource(`export default <p>x</p>`));
    await expect(loadDeckFile(file)).rejects.toThrow("must be a Hinote");
  }));

test("build --single writes one html file and leaves nothing behind on failure", () =>
  inTempDir(async (dir) => {
    await writeFile(
      join(dir, "deck.tsx"),
      deckSource(
        `export default new Hinote({ theme: { colors: { accent: "#222222" } } }).slide(() => <h1>Built</h1>)`,
      ),
    );
    const built = await run(
      ["build", "deck.tsx", "--single", "-o", "site/index.html"],
      dir,
    );
    expect(built.code).toBe(0);
    const html = await readFile(join(dir, "site/index.html"), "utf8");
    expect(html).toContain("Built");
    expect(html).toContain("--hinote-color-accent:#222222");
    expect(html).not.toContain("<script src");
    expect(html).not.toContain('id="hinote-panel"');

    const missing = join(dir, "missing.html");
    const failed = await run(
      ["build", "missing.tsx", "--single", "-o", "missing.html"],
      dir,
    );
    expect(failed.code).toBe(1);
    expect(await Bun.file(missing).exists()).toBe(false);

    const thrown = join(dir, "thrown.html");
    await writeFile(
      join(dir, "bad.tsx"),
      deckSource(
        `export default new Hinote().slide(() => { throw new Error("boom") })`,
      ),
    );
    const boom = await run(
      ["build", "bad.tsx", "--single", "-o", "thrown.html"],
      dir,
    );
    expect(boom.code).toBe(1);
    expect(await Bun.file(thrown).exists()).toBe(false);

    const rejected = await run(
      ["build", "deck.tsx", "--nope", "-o", "nope.html"],
      dir,
    );
    // A command used wrongly exits 2, apart from a deck that fails (1).
    expect(rejected.code).toBe(2);
    expect(await Bun.file(join(dir, "nope.html")).exists()).toBe(false);
  }));

test("build copies the files the page refers to, and only those", () =>
  inTempDir(async (dir) => {
    await mkdir(join(dir, "images"));
    await writeFile(join(dir, "images/logo.svg"), "<svg/>");
    await writeFile(join(dir, "images/unused.svg"), "<svg/>");
    await writeFile(join(dir, "bg.png"), "png");
    await writeFile(join(dir, "secret.txt"), "secret");
    await writeFile(
      join(dir, "deck.tsx"),
      deckSource(`export default new Hinote({ css: "& { background: url(bg.png); }" })
.slide(() => <div><img src="./images/logo.svg" /><img src="../outside.png" /><a href="secret.txt#x">s</a></div>)`),
    );
    const built = await run(["build", "deck.tsx", "-o", "out"], dir);
    expect(built.code).toBe(0);
    expect(built.stdout).toContain("copied 3 files");
    expect(await readFile(join(dir, "out/images/logo.svg"), "utf8")).toBe(
      "<svg/>",
    );
    expect(await Bun.file(join(dir, "out/bg.png")).exists()).toBe(true);
    expect(await Bun.file(join(dir, "out/secret.txt")).exists()).toBe(true);
    expect(await Bun.file(join(dir, "out/images/unused.svg")).exists()).toBe(
      false,
    );

    // Building next to the deck copies nothing onto itself.
    const beside = await run(
      ["build", "deck.tsx", "--single", "-o", "index.html"],
      dir,
    );
    expect(beside.code).toBe(0);
    expect(beside.stdout).not.toContain("copied");
    expect(await readFile(join(dir, "images/logo.svg"), "utf8")).toBe("<svg/>");
  }));

test("assets copies only the files the slides refer to", () =>
  inTempDir(async (dir) => {
    await mkdir(join(dir, "images"));
    await writeFile(join(dir, "images/logo.svg"), "<svg/>");
    await writeFile(join(dir, "bg.png"), "png");
    await writeFile(
      join(dir, "deck.tsx"),
      deckSource(`export default new Hinote({ css: "& { background: url(bg.png); }" })
.slide(() => <img src="./images/logo.svg" />)`),
    );
    const done = await run(["assets", "deck.tsx", "-o", "public"], dir);
    expect(done.code).toBe(0);
    expect(await readFile(join(dir, "public/images/logo.svg"), "utf8")).toBe(
      "<svg/>",
    );
    expect(await readFile(join(dir, "public/bg.png"), "utf8")).toBe("png");
    // No pages and no source: just what the slides load.
    expect(await Bun.file(join(dir, "public/index.html")).exists()).toBe(false);
    expect(await Bun.file(join(dir, "public/deck.tsx")).exists()).toBe(false);
  }));

test("build writes a page for each route, which a static host serves under any path", () =>
  inTempDir(async (dir) => {
    await writeFile(join(dir, "logo.svg"), "<svg/>");
    await writeFile(
      join(dir, "deck.tsx"),
      deckSource(`export default new Hinote()
.slide(() => <img src="./logo.svg" />)
.slide(() => <p>two</p>)`),
    );
    const done = await run(["build", "deck.tsx", "-o", "site", "--json"], dir, {
      HINOTE_PRESENTER: "1",
    });
    expect(done.code).toBe(0);
    expect(
      JSON.parse(done.stdout).data.pages.map((page: string) =>
        relative(join(dir, "site"), page),
      ),
    ).toEqual([
      "1.html",
      "2.html",
      "index.html",
      "presenter.html",
      "presenter/1.html",
      "presenter/2.html",
    ]);
    for (const [path, base] of [
      ["index.html", "./"],
      ["1.html", "./"],
      ["2.html", "./"],
      ["presenter.html", "./"],
      ["presenter/2.html", "../"],
    ] as const) {
      const html = await readFile(join(dir, "site", path), "utf8");
      // Relative to the deck root, so the site works under any path.
      expect(html).toContain(`<base href="${base}"/>`);
      expect(html).toContain('data-sync="broadcast"');
    }
    expect(
      await readFile(join(dir, "site/presenter/2.html"), "utf8"),
    ).toContain('id="hinote-panel"');
    const second = await readFile(join(dir, "site/2.html"), "utf8");
    expect(second).not.toContain('id="hinote-panel"');
    expect(second).toContain("<p>two</p>");
    expect(second).not.toContain("logo.svg");
    // The files the pages share and the ones the slides load.
    expect((await readdir(join(dir, "site/_hinote"))).toSorted()).toEqual([
      "client.js",
      "deck.css",
    ]);
    expect(await readFile(join(dir, "site/logo.svg"), "utf8")).toBe("<svg/>");

    // Without HINOTE_PRESENTER=1, the site has the audience view only, with no sync.
    await writeFile(
      join(dir, "plain.tsx"),
      deckSource(
        `export default new Hinote().slide({ notes: "secret" }, () => <p>one</p>)`,
      ),
    );
    expect(
      (
        await run(["build", "plain.tsx", "-o", "plain"], dir, {
          HINOTE_PRESENTER: undefined,
        })
      ).code,
    ).toBe(0);
    const plain = await readFile(join(dir, "plain/index.html"), "utf8");
    expect(plain).not.toContain("data-sync");
    expect(plain).not.toContain("secret");
    expect(await Bun.file(join(dir, "plain/presenter.html")).exists()).toBe(
      false,
    );

    // Only one file can carry the files inside it.
    const embed = await run(["build", "deck.tsx", "--embed", "-o", "e"], dir);
    expect(embed.code).toBe(2);
  }));

test("build --presenter and --no-presenter override HINOTE_PRESENTER and report presenter in output", () =>
  inTempDir(async (dir) => {
    await writeFile(
      join(dir, "deck.tsx"),
      deckSource(`export default new Hinote()
.slide({ notes: "speaker secret" }, () => <p>one</p>)
.slide(() => <p>two</p>)`),
    );

    const withFlag = await run(
      ["build", "deck.tsx", "--presenter", "-o", "with-flag", "--json"],
      dir,
      { HINOTE_PRESENTER: undefined },
    );
    expect(withFlag.code).toBe(0);
    const withFlagData = JSON.parse(withFlag.stdout).data;
    expect(withFlagData.presenter).toBe(true);
    expect(
      withFlagData.pages.map((page: string) =>
        relative(join(dir, "with-flag"), page),
      ),
    ).toEqual([
      "1.html",
      "2.html",
      "index.html",
      "presenter.html",
      "presenter/1.html",
      "presenter/2.html",
    ]);
    expect(
      await readFile(join(dir, "with-flag/presenter.html"), "utf8"),
    ).toContain("speaker secret");
    expect(await readFile(join(dir, "with-flag/1.html"), "utf8")).toContain(
      'data-sync="broadcast"',
    );

    const withFlagText = await run(
      ["build", "deck.tsx", "--presenter", "-o", "with-flag-text"],
      dir,
      { HINOTE_PRESENTER: undefined },
    );
    expect(withFlagText.code).toBe(0);
    expect(withFlagText.stdout).toContain("6 pages (including presenter)");

    const noFlag = await run(
      ["build", "deck.tsx", "--no-presenter", "-o", "no-flag", "--json"],
      dir,
      { HINOTE_PRESENTER: "1" },
    );
    expect(noFlag.code).toBe(0);
    const noFlagData = JSON.parse(noFlag.stdout).data;
    expect(noFlagData.presenter).toBe(false);
    expect(
      noFlagData.pages.map((page: string) =>
        relative(join(dir, "no-flag"), page),
      ),
    ).toEqual(["1.html", "2.html", "index.html"]);
    expect(await Bun.file(join(dir, "no-flag/presenter.html")).exists()).toBe(
      false,
    );
    const audienceOnly = await readFile(join(dir, "no-flag/1.html"), "utf8");
    expect(audienceOnly).not.toContain("data-sync");
    expect(audienceOnly).not.toContain("speaker secret");

    const noFlagText = await run(
      ["build", "deck.tsx", "--no-presenter", "-o", "no-flag-text"],
      dir,
      { HINOTE_PRESENTER: "1" },
    );
    expect(noFlagText.code).toBe(0);
    expect(noFlagText.stdout.trim().split("\n").at(-1)).toBe("3 pages");

    const envOn = await run(
      ["build", "deck.tsx", "-o", "env-on", "--json"],
      dir,
      { HINOTE_PRESENTER: "1" },
    );
    expect(envOn.code).toBe(0);
    expect(JSON.parse(envOn.stdout).data.presenter).toBe(true);

    const envOff = await run(
      ["build", "deck.tsx", "-o", "env-off", "--json"],
      dir,
      { HINOTE_PRESENTER: undefined },
    );
    expect(envOff.code).toBe(0);
    expect(JSON.parse(envOff.stdout).data.presenter).toBe(false);

    const singlePresenter = await run(
      ["build", "deck.tsx", "--single", "--presenter", "-o", "single.html"],
      dir,
    );
    expect(singlePresenter.code).toBe(2);
    expect(singlePresenter.stderr).toContain("--single");

    const singleNoPresenter = await run(
      ["build", "deck.tsx", "--single", "--no-presenter", "-o", "single.html"],
      dir,
      { HINOTE_PRESENTER: "1" },
    );
    expect(singleNoPresenter.code).toBe(0);
  }));

test("build with document.trailingSlash writes directory index.html pages", () =>
  inTempDir(async (dir) => {
    await writeFile(join(dir, "logo.svg"), "<svg/>");
    await writeFile(
      join(dir, "deck.tsx"),
      `import { Hinote, Link } from ${JSON.stringify(api)}
      export default new Hinote({ document: { trailingSlash: true } })
        .slide(<><img src="logo.svg"/><Link to="two">two</Link></>)
        .slide({ id: "two", notes: "note" }, <p>two</p>);
      `,
    );
    const done = await run(["build", "deck.tsx", "-o", "site", "--json"], dir, {
      HINOTE_PRESENTER: "1",
    });
    expect(done.code).toBe(0);
    expect(
      JSON.parse(done.stdout).data.pages.map((page: string) =>
        relative(join(dir, "site"), page),
      ),
    ).toEqual([
      "1/index.html",
      "2/index.html",
      "index.html",
      "presenter/1/index.html",
      "presenter/2/index.html",
      "presenter/index.html",
    ]);
    for (const [path, base] of [
      ["index.html", "./"],
      ["1/index.html", "../"],
      ["2/index.html", "../"],
      ["presenter/index.html", "../"],
      ["presenter/2/index.html", "../../"],
    ] as const) {
      const html = await readFile(join(dir, "site", path), "utf8");
      expect(html).toContain(`<base href="${base}"/>`);
      expect(html).toContain('data-hinote-trailing-slash=""');
    }
    expect(await readFile(join(dir, "site/index.html"), "utf8")).toContain(
      '<a href="2/" data-hinote-to="two">two</a>',
    );
    expect(await readFile(join(dir, "site/logo.svg"), "utf8")).toBe("<svg/>");

    const loaded = await loadDeckFile(join(dir, "deck.tsx"));
    const dev = createDevApp(() => loaded, dir);
    expect((await dev.request("/logo.svg")).status).toBe(200);
    expect((await dev.request("/2")).status).toBe(301);
    expect((await dev.request("/2/")).status).toBe(200);
  }));

// The bundler's reason is the useful part: an import that does not exist,
// a package that is not installed.
test("a deck that does not bundle is reported with the bundler's reason", () =>
  inTempDir(async (dir) => {
    for (const [source, reason] of [
      [`import { Nope } from ${JSON.stringify(api)}`, "Nope"],
      [
        `import { Nope } from "@hinotejs/not-installed"`,
        "@hinotejs/not-installed",
      ],
    ] as const) {
      await writeFile(
        join(dir, "deck.tsx"),
        deckSource(`${source}
export default new Hinote().slide(() => <Nope />)`),
      );
      const checked = await run(["check", "deck.tsx", "--json"], dir);
      const problem = JSON.parse(checked.stdout).data.problems[0];
      expect(problem.code).toBe("deck-load");
      expect(problem.message).toContain(reason);
    }
  }));

// Mistakes that render, or fail with a bare message, reported with what to do.
test("check says how to fix a relative URL without a base, JSX passed as a slide, and a step in a list", () =>
  inTempDir(async (dir) => {
    const check = async (body: string) => {
      await writeFile(join(dir, "deck.tsx"), deckSource(body));
      return JSON.parse(
        (await run(["check", "deck.tsx", "--json"], dir)).stdout,
      );
    };
    const url = await check(`export default new Hinote()
.slide(() => <p>{new URL("./widget.client.tsx").href}</p>)`);
    expect(url.data.problems[0]).toMatchObject({
      code: "render",
      slides: [1],
      hint: expect.stringContaining("import.meta.url"),
    });

    // Through the real bundler, which rewrites import.meta.url in hinote too.
    const script = await check(`import { Script } from ${JSON.stringify(api)}
export default new Hinote().slide(() => <Script src="./w.client.tsx" />)`);
    expect(script.data.problems[0]).toMatchObject({
      code: "script-src",
      hint: expect.stringContaining("clientModule(import.meta.url"),
    });

    const shape = await check(
      `export default new Hinote().slide([<p>a</p>, <p>b</p>] as never)`,
    );
    expect(shape.data.problems[0]).toMatchObject({
      code: "slide-shape",
      hint: expect.stringContaining("app.slide(<>...</>)"),
    });

    const list = await check(`import { Step } from ${JSON.stringify(api)}
export default new Hinote()
.slide(() => <ul><Step>a</Step><Step as="li">b</Step></ul>)
.slide(() => <ul><Step as="li">c</Step></ul>)`);
    expect(list.ok).toBe(true);
    expect(list.data.warnings).toEqual([
      expect.objectContaining({ code: "step-in-list", slides: [1] }),
    ]);
  }));

// One file to attach or send: what the slides load goes into the HTML.
test("build --embed puts the files the slides load into the HTML, and copies none", () =>
  inTempDir(async (dir) => {
    await writeFile(join(dir, "a.png"), "png-a");
    await writeFile(join(dir, "b.svg"), "<svg/>");
    await writeFile(
      join(dir, "deck.tsx"),
      deckSource(`export default new Hinote()
.slide(() => <div style={'background: url("./b.svg")'}><img src="./a.png" srcset="./a.png 1x, ./b.svg 2x" /><img src="./gone.png" /></div>)`),
    );
    const built = await run(
      ["build", "--single", "--embed", "-o", "out/talk.html", "--json"],
      dir,
    );
    expect(built.code).toBe(0);
    expect(JSON.parse(built.stdout).data.embedded.sort()).toEqual([
      "./a.png",
      "./b.svg",
    ]);
    const html = await readFile(join(dir, "out/talk.html"), "utf8");
    const png = `data:image/png;base64,${Buffer.from("png-a").toString("base64")}`;
    const svg = `data:image/svg+xml;base64,${Buffer.from("<svg/>").toString("base64")}`;
    expect(html).toContain(`src="${png}"`);
    expect(html).toContain(`srcset="${png} 1x, ${svg} 2x"`);
    expect(html).toContain(svg);
    expect(html).not.toContain("./a.png");
    expect(html).not.toContain("./b.svg");
    // A file that is not there stays as written; check reports it.
    expect(html).toContain('src="./gone.png"');
    expect(await readdir(join(dir, "out"))).toEqual(["talk.html"]);
  }));

// The built page opens without a server, but not these files without a network.
test("check warns about files a slide loads from the network, and not about links", () =>
  inTempDir(async (dir) => {
    await writeFile(
      join(dir, "deck.tsx"),
      deckSource(`export default new Hinote()
.slide(() => <img src="https://example.com/a.png" />)
.slide(() => <a href="https://example.com/">a link</a>)`),
    );
    const checked = JSON.parse((await run(["check", "--json"], dir)).stdout);
    expect(checked.ok).toBe(true);
    expect(checked.data.warnings).toEqual([
      expect.objectContaining({
        code: "remote-file",
        slides: [1],
        message: expect.stringContaining("https://example.com/a.png"),
      }),
    ]);
  }));

// So a package can name its client by its built name, from src/ and dist/.
test("a <Script> .js that does not exist is its .ts or .tsx source", () =>
  inTempDir(async (dir) => {
    await writeFile(join(dir, "a.client.ts"), "");
    await writeFile(join(dir, "b.client.tsx"), "");
    await writeFile(join(dir, "c.client.js"), "");
    await writeFile(join(dir, "c.client.ts"), "");
    expect(scriptPath(join(dir, "a.client.js"))).toBe(join(dir, "a.client.ts"));
    expect(scriptPath(join(dir, "b.client.js"))).toBe(
      join(dir, "b.client.tsx"),
    );
    // A .js that exists is used as it is.
    expect(scriptPath(join(dir, "c.client.js"))).toBe(join(dir, "c.client.js"));
    expect(scriptPath(join(dir, "gone.js"))).toBe(join(dir, "gone.js"));
  }));

// As any bundler builds a site's scripts: one build, with what the files
// share in a chunk of its own.
test("build bundles the deck's <Script> files in one build, and each page imports its own through the import map", () =>
  inTempDir(async (dir) => {
    await writeFile(
      join(dir, "shared.ts"),
      `export const SIGN = "shared-" + "code";`,
    );
    for (const name of ["a", "b"])
      await writeFile(
        join(dir, `${name}.client.tsx`),
        `/** @jsxImportSource hono/jsx/dom */
import { render } from "hono/jsx/dom";
import { clientModule } from ${JSON.stringify(api)};
import { SIGN } from "./shared.ts";
export default clientModule(import.meta.url, (hinote) => {
  hinote.on("position", () => {});
  for (const el of document.querySelectorAll<HTMLElement>(".slot")) render(<b>{SIGN + "-${name}"}</b>, el);
});`,
      );
    await writeFile(
      join(dir, "deck.tsx"),
      deckSource(`import { Script } from ${JSON.stringify(api)}
import a from "./a.client.tsx"
import b from "./b.client.tsx"
export default new Hinote()
.slide(<h1>Start</h1>)
.slide(() => <div class="slot"><Script module={a} /></div>)
.slide(() => <div class="slot"><Script module={b} /></div>)
.slide(() => <div class="slot"><Script module={a} /></div>)`),
    );
    expect((await run(["build", "deck.tsx", "-o", "site"], dir)).code).toBe(0);
    const scripts = join(dir, "site/_hinote/scripts");
    const files = await readdir(scripts);
    const code = await Promise.all(
      files.map((file) => readFile(join(scripts, file), "utf8")),
    );
    // Two entries and the chunk they share, which holds the shared code once.
    expect(files).toHaveLength(3);
    expect(code.filter((text) => text.includes("shared-code"))).toHaveLength(1);
    // Every page carries the whole map, a page without scripts too: it
    // fetches the next slides and runs theirs, and cannot add to its import
    // map once a module has loaded.
    const href = (name: string) =>
      pathToFileURL(join(dir, `${name}.client.tsx`)).href;
    const pageOf = (page: string) => readFile(join(dir, "site", page), "utf8");
    const mapOf = (html: string) =>
      (
        JSON.parse(
          /<script type="importmap">(.*?)<\/script>/.exec(html)?.[1] ?? "{}",
        ) as { imports?: Record<string, string> }
      ).imports ?? {};
    const pages = await Promise.all(
      ["index.html", "2.html", "3.html", "4.html"].map(pageOf),
    );
    for (const html of pages) {
      const map = mapOf(html);
      expect(Object.keys(map).sort()).toEqual([href("a"), href("b")]);
      // It names the files the build wrote.
      for (const target of Object.values(map))
        expect(files).toContain(basename(target));
    }
    // Each page imports the file its slide needs, after the runtime that
    // defines window.hinote, so a page that fetches the next slide imports
    // the next file, and the same one runs once.
    const imported = (html: string) =>
      [
        ...html.matchAll(
          /<script type="module" data-hinote-script="[^"]+">import client from "([^"]+)";client\.setup\(hinote\);<\/script>/g,
        ),
      ].map((m) => {
        expect(html.indexOf(m[0])).toBeGreaterThan(
          html.indexOf("_hinote/client.js"),
        );
        return m[1];
      });
    expect(pages.map(imported)).toEqual([
      [],
      [href("a")],
      [href("b")],
      [href("a")],
    ]);

    // In one file, the same files sit in the import map.
    const built = await run(
      ["build", "deck.tsx", "--single", "-o", "out/index.html"],
      dir,
    );
    expect(built.stderr).toBe("");
    const html = await readFile(join(dir, "out/index.html"), "utf8");
    expect(Object.keys(mapOf(html))).toEqual(
      expect.arrayContaining([href("a"), href("b")]),
    );
    expect(inlinedCode(html).split("shared-code")).toHaveLength(2);

    await writeFile(join(dir, "b.client.tsx"), "export const = ;");
    const broken = await run(
      ["build", "deck.tsx", "--single", "-o", "broken/index.html"],
      dir,
    );
    expect(broken.code).toBe(1);
    expect(broken.stderr).toContain("b.client.tsx");
    expect(await Bun.file(join(dir, "broken/index.html")).exists()).toBe(false);
  }));

test("init writes a deck that renders, and never overwrites", () =>
  inTempDir(async (dir) => {
    const project = join(dir, "talk");
    const created = await run(["init", "talk", "--no-install"], dir);
    expect(created.code).toBe(0);
    // Stand in for `bun install`: hinote and its @hinotejs/core as `prepack`
    // builds them, and hono, linked into the project.
    const built = join(dir, "hinote");
    const core = join(built, "node_modules/@hinotejs/core");
    for (const [source, out, script] of [
      [repo, built, "../../scripts/build-package.ts"],
      [resolve(repo, "../core"), core, "scripts/build.ts"],
    ] as const) {
      const build = Bun.spawnSync(["bun", script, join(out, "dist")], {
        cwd: source,
        stderr: "pipe",
      });
      if (build.exitCode !== 0) throw new Error(build.stderr.toString());
      await copyFile(join(source, "package.json"), join(out, "package.json"));
    }
    await mkdir(join(project, "node_modules"));
    await symlink(built, join(project, "node_modules/hinote"));
    await symlink(
      join(repo, "node_modules/hono"),
      join(project, "node_modules/hono"),
    );
    const deck = await loadDeckFile(join(project, "deck.tsx"));
    const html = await deck.render();
    expect(deck.slides.length).toBeGreaterThan(1);
    expect(html).toContain('class="hinote-card"');
    // The starter deck imports its style.css.
    expect(html).toContain("--hinote-color-accent");
    const pkg = JSON.parse(
      await readFile(join(project, "package.json"), "utf8"),
    );
    expect(Object.keys(pkg.dependencies)).toEqual(["hinote", "hono"]);

    const before = await readFile(join(project, "deck.tsx"), "utf8");
    const again = await run(["init", "talk", "--no-install"], dir);
    expect(again.code).toBe(1);
    expect(await readFile(join(project, "deck.tsx"), "utf8")).toBe(before);

    // An existing package.json is the author's: init adds only the deck,
    // installs nothing, and says what to add.
    const own = join(dir, "own");
    await mkdir(own);
    await writeFile(join(own, "package.json"), "{}\n");
    const npm = await fakePackageManager(dir, "npm", 0);
    const added = await run(["init", "own"], dir, npm);
    expect(added.code).toBe(0);
    expect(added.stdout).toContain("npm install hinote hono");
    expect(await readFile(join(own, "package.json"), "utf8")).toBe("{}\n");
    expect(await Bun.file(join(own, "deck.tsx")).exists()).toBe(true);
    expect(await Bun.file(join(own, "ran-npm")).exists()).toBe(false);
  }));

test("dev explains a port that is already in use", async () => {
  const dir = await tempDir();
  const busy = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    fetch: () => new Response("busy"),
  });
  try {
    await writeFile(
      join(dir, "deck.tsx"),
      deckSource(`export default new Hinote().slide(() => <p>x</p>)`),
    );
    const result = await run(
      ["dev", "deck.tsx", "--port", String(busy.port)],
      dir,
    );
    expect(result.code).toBe(1);
    expect(result.stderr).toContain(`Port ${busy.port} is in use`);

    const tooHigh = await run(["dev", "deck.tsx", "--port", "65536"], dir);
    expect(tooHigh.code).toBe(2);
    expect(tooHigh.stderr).toContain("--port must be from 0 to 65535.");
  } finally {
    await busy.stop(true);
    await rm(dir, { recursive: true, force: true });
  }
});

test("dev --port 0 picks a free port and reports the bound URLs", async () => {
  const dir = await tempDir();
  try {
    await writeFile(
      join(dir, "deck.tsx"),
      deckSource(`export default new Hinote().slide(() => <p>ephemeral</p>)`),
    );

    const jsonProc = Bun.spawn(
      ["bun", cli, "dev", "deck.tsx", "--port", "0", "--json"],
      { cwd: dir, stdout: "pipe", stderr: "pipe" },
    );
    try {
      const [line] = await readLines(jsonProc.stdout, 1);
      const event = JSON.parse(line ?? "{}") as {
        event: string;
        data: { urls: Array<{ deck: string; presenter?: string }> };
      };
      expect(event.event).toBe("listening");
      const url = event.data.urls[0];
      expect(url).toBeDefined();
      const match = /^http:\/\/127\.0\.0\.1:(\d+)\/$/.exec(url?.deck ?? "");
      const port = Number(match?.[1]);
      expect(port).toBeGreaterThan(0);
      expect(url?.presenter).toBe(`http://127.0.0.1:${port}/presenter`);
      expect(await (await fetch(url!.deck)).text()).toContain("ephemeral");
      expect((await fetch(url!.presenter!)).status).toBe(200);
    } finally {
      jsonProc.kill();
      await jsonProc.exited;
    }

    const textProc = Bun.spawn(["bun", cli, "dev", "deck.tsx", "--port", "0"], {
      cwd: dir,
      stdout: "pipe",
      stderr: "pipe",
    });
    try {
      const lines = await readLines(textProc.stdout, 2);
      const match = /^hinote dev (http:\/\/127\.0\.0\.1:(\d+))$/.exec(
        lines[0] ?? "",
      );
      const port = Number(match?.[2]);
      expect(port).toBeGreaterThan(0);
      expect(lines[1]).toBe(`presenter http://127.0.0.1:${port}/presenter`);
      expect(await (await fetch(`${match![1]}/`)).text()).toContain(
        "ephemeral",
      );
    } finally {
      textProc.kill();
      await textProc.exited;
    }
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}, 20_000);

function occupyPortIfFree(
  port: number,
): ReturnType<typeof Bun.serve> | undefined {
  try {
    return Bun.serve({
      port,
      hostname: "127.0.0.1",
      fetch: () => new Response("busy"),
    });
  } catch (error) {
    if ((error as NodeJS.ErrnoException)?.code === "EADDRINUSE") {
      return undefined;
    }
    throw error;
  }
}

test("dev advances to the next free port when default port 4321 is in use", async () => {
  const dir = await tempDir();
  const blocker = occupyPortIfFree(4321);
  try {
    await writeFile(
      join(dir, "deck.tsx"),
      deckSource(`export default new Hinote().slide(() => <p>fallback</p>)`),
    );
    const proc = Bun.spawn(["bun", cli, "dev", "deck.tsx", "--json"], {
      cwd: dir,
      stdout: "pipe",
      stderr: "pipe",
    });
    try {
      const [listeningLine, noticeLine] = await readLines(proc.stdout, 2);
      const listening = JSON.parse(listeningLine ?? "{}") as {
        event: string;
        data: { urls: Array<{ deck: string; presenter?: string }> };
      };
      expect(listening.event).toBe("listening");
      const url = listening.data.urls[0];
      const match = /^http:\/\/127\.0\.0\.1:(\d+)\/$/.exec(url?.deck ?? "");
      const port = Number(match?.[1]);
      expect(port).toBeGreaterThan(4321);
      expect(url?.presenter).toBe(`http://127.0.0.1:${port}/presenter`);

      const notice = JSON.parse(noticeLine ?? "{}") as {
        event: string;
        data: { message: string };
      };
      expect(notice.event).toBe("notice");
      expect(notice.data.message).toBe(
        `Port 4321 is in use; listening on ${port} instead.`,
      );
      expect(await (await fetch(url!.deck)).text()).toContain("fallback");
    } finally {
      proc.kill();
      await proc.exited;
    }
  } finally {
    await blocker?.stop(true);
    await rm(dir, { recursive: true, force: true });
  }
}, 20_000);

test("serve advances past busy ports only when fallback is enabled", async () => {
  const busy = await serve({
    port: 0,
    hostname: "127.0.0.1",
    fetch: () => new Response("busy"),
  });
  const servers = [busy];
  try {
    await expect(
      serve({
        port: busy.port,
        hostname: "127.0.0.1",
        fetch: () => new Response("strict"),
      }),
    ).rejects.toThrow(`Port ${busy.port} is in use`);

    await expect(
      serve({
        port: busy.port,
        hostname: "127.0.0.1",
        fetch: () => new Response("limited"),
        fallback: true,
        maxAttempts: 1,
      }),
    ).rejects.toThrow(`Port ${busy.port} is in use`);

    const next = await serve({
      port: busy.port,
      hostname: "127.0.0.1",
      fetch: () => new Response("next"),
      fallback: true,
    });
    servers.push(next);
    expect(next.port).toBeGreaterThan(busy.port);
    expect(await (await fetch(`http://127.0.0.1:${next.port}/`)).text()).toBe(
      "next",
    );
  } finally {
    for (const server of servers) server.stop();
  }
});

test("dev on the network keeps presenter and sync off unless both env vars are set", async () => {
  const dir = await tempDir();
  const start = async (
    deck: string,
    env: { HINOTE_PRESENTER?: string; HINOTE_SYNC?: string },
  ) => {
    const probe = Bun.serve({ port: 0, fetch: () => new Response() });
    const port = probe.port;
    await probe.stop(true);
    await writeFile(join(dir, "deck.tsx"), deckSource(deck));
    const proc = Bun.spawn(
      [
        "bun",
        cli,
        "dev",
        "deck.tsx",
        "--port",
        String(port),
        "--host",
        "0.0.0.0",
      ],
      {
        cwd: dir,
        env: {
          ...process.env,
          HINOTE_PRESENTER: env.HINOTE_PRESENTER,
          HINOTE_SYNC: env.HINOTE_SYNC,
        },
        stdout: "pipe",
        stderr: "pipe",
      },
    );
    const page = await waitFor(`http://127.0.0.1:${port}/`, proc);
    const presenter = (await fetch(`http://127.0.0.1:${port}/presenter`))
      .status;
    proc.kill();
    await proc.exited;
    return {
      html: await page.text(),
      presenter,
      out: await new Response(proc.stdout).text(),
    };
  };
  try {
    const deck = `export default new Hinote().slide(() => <p>lan</p>)`;
    const off = await start(deck, {});
    expect(off.html).toContain("lan");
    expect(off.presenter).toBe(404);
    // Dev still reloads open pages; page sync with the presenter stays off.
    expect(off.html).toContain('data-sync="reload"');
    expect(off.out).toContain("to the network");
    expect(off.out).toContain("HINOTE_PRESENTER=1 HINOTE_SYNC=1");

    const notesOnly = await start(deck, { HINOTE_PRESENTER: "1" });
    expect(notesOnly.presenter).toBe(200);
    expect(notesOnly.html).toContain('data-sync="reload"');
    expect(notesOnly.out).toContain("HINOTE_SYNC=1");

    const on = await start(deck, {
      HINOTE_PRESENTER: "1",
      HINOTE_SYNC: "1",
    });
    expect(on.presenter).toBe(200);
    expect(on.html).toContain('data-sync="server"');
    expect(on.out).toContain("/presenter");
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}, 20_000);

// A stand-in for a package manager on PATH: it records its arguments in the
// directory it runs in and exits with `code`. Returns the env that selects it.
async function fakePackageManager(dir: string, name: string, code: number) {
  const bin = join(dir, `bin-${name}-${code}`);
  await mkdir(bin, { recursive: true });
  const script = join(bin, name);
  await writeFile(
    script,
    `#!/bin/sh\necho "$@" > "$PWD/ran-${name}"\nexit ${code}\n`,
  );
  await chmod(script, 0o755);
  return {
    PATH: `${bin}:${process.env.PATH}`,
    npm_config_user_agent: `${name}/1.0.0 node/v26.0.0`,
  };
}

test("init --diff reports what differs from this version's init and changes nothing", () =>
  inTempDir(async (dir) => {
    const project = join(dir, "talk");
    await run(["init", "talk", "--no-install"], dir);
    const same = await run(["init", "--diff", "talk", "--json"], dir);
    expect(same.code).toBe(0);
    const clean = JSON.parse(same.stdout).data;
    expect(clean.packages).toEqual([]);
    expect(clean.files.map((file: { status: string }) => file.status)).toEqual([
      "same",
    ]);

    const tsconfig = join(project, "tsconfig.json");
    const edited = (await readFile(tsconfig, "utf8")).replace(
      '"strict": true,',
      '"strict": false,',
    );
    await writeFile(tsconfig, edited);
    const pkg = JSON.parse(
      await readFile(join(project, "package.json"), "utf8"),
    );
    pkg.dependencies.hinote = "^0.0.1";
    await writeFile(join(project, "package.json"), JSON.stringify(pkg));
    const deck = await readFile(join(project, "deck.tsx"), "utf8");
    await writeFile(join(project, "deck.tsx"), `${deck}// mine\n`);

    const diff = await run(["init", "--diff", "talk", "--json"], dir);
    expect(diff.code).toBe(0);
    const report = JSON.parse(diff.stdout).data;
    expect(report.files).toEqual([
      {
        file: "tsconfig.json",
        status: "differs",
        lines: expect.arrayContaining([
          '-    "strict": false,',
          '+    "strict": true,',
        ]),
      },
    ]);
    expect(report.packages).toEqual([
      expect.objectContaining({ name: "hinote", have: "^0.0.1" }),
    ]);
    // It reports and writes nothing.
    expect(await readFile(tsconfig, "utf8")).toBe(edited);

    const refused = await run(["init", "talk", "--no-install"], dir);
    expect(refused.code).toBe(1);
    expect(refused.stderr).toContain("hinote init --diff");
  }));

test("init installs with the package manager that started it", () =>
  inTempDir(async (dir) => {
    const installed = await run(
      ["init", "talk"],
      dir,
      await fakePackageManager(dir, "npm", 0),
    );
    expect(installed.code).toBe(0);
    expect(installed.stdout).toContain("> npm install");
    expect(installed.stdout).toContain("npx hinote dev");
    expect(await readFile(join(dir, "talk/ran-npm"), "utf8")).toBe("install\n");
    // hinote brings what the CLI needs to bundle and serve on any runtime.
    const pkg = JSON.parse(
      await readFile(join(dir, "talk/package.json"), "utf8"),
    );
    expect(pkg.devDependencies).toBeUndefined();

    // A failed install keeps the files and says how to try again.
    const failed = await run(
      ["init", "broken"],
      dir,
      await fakePackageManager(dir, "pnpm", 3),
    );
    expect(failed.code).toBe(1);
    expect(failed.stderr).toContain("cd broken && pnpm install");
    expect(await Bun.file(join(dir, "broken/deck.tsx")).exists()).toBe(true);

    // Started from bunx, the steps are Bun's, even if the CLI itself ran on
    // Node.
    const bun = await run(["init", "bun", "--no-install"], dir, {
      npm_config_user_agent: "bun/1.4.4 npm/? node/v24.3.0",
    });
    expect(bun.stdout).toContain("bun install && bunx hinote dev");
  }));

test("hinote alone and help describe every command; mistakes exit 2 with a hint", () =>
  inTempDir(async (dir) => {
    const bare = await run([], dir);
    expect(bare.code).toBe(0);
    // Agents are pointed at the skill first.
    expect(bare.stdout).toContain("hinote skills get core");
    for (const name of [
      "init",
      "dev",
      "build",
      "render",
      "inline",
      "check",
      "skills",
    ])
      expect(bare.stdout).toContain(`  ${name} `);

    const viaHelp = await run(["help", "build"], dir);
    const viaFlag = await run(["build", "--help"], dir);
    expect(viaHelp.code).toBe(0);
    expect(viaHelp.stdout).toContain("Usage: hinote build");
    expect(viaHelp.stdout).toContain("--output <path>");
    expect(viaHelp.stdout).toContain("--presenter");
    expect(viaHelp.stdout).toContain("--no-presenter");
    expect(viaFlag.stdout).toBe(viaHelp.stdout);

    const typo = await run(["biuld"], dir);
    expect(typo.code).toBe(2);
    expect(typo.stderr).toContain("hint:");
    const flag = await run(["--json", "build", "--nope"], dir);
    expect(flag.code).toBe(2);
    expect(JSON.parse(flag.stdout)).toMatchObject({
      ok: false,
      command: "build",
      error: { code: "usage", hint: "Run: hinote help build" },
    });
  }));

test("check names each broken slide and exits 1; a sound deck exits 0", () =>
  inTempDir(async (dir) => {
    await writeFile(join(dir, "ok.png"), "png");
    await writeFile(join(dir, "bad.client.tsx"), "export const = ;");
    await writeFile(
      join(dir, "deck.tsx"),
      deckSource(`import { Script } from ${JSON.stringify(api)}
export default new Hinote()
.slide(() => <img src="./ok.png" />)
.slide(() => { throw new Error("boom"); })
.slide(() => <img src="./gone.png" />)`),
    );
    const broken = await run(["check", "--json"], dir);
    expect(broken.code).toBe(1);
    const report = JSON.parse(broken.stdout);
    expect(report.ok).toBe(false);
    expect(report.data.problems).toEqual([
      expect.objectContaining({ code: "render", slides: [2] }),
      expect.objectContaining({ code: "missing-file", slides: [3] }),
    ]);

    await writeFile(
      join(dir, "deck.tsx"),
      deckSource(`import { Script } from ${JSON.stringify(api)}
import bad from "./bad.client.tsx"
export default new Hinote()
.slide(() => <div><img src="./ok.png" /><Script module={bad} /></div>)`),
    );
    // The slide imports the client module, so the deck does not load.
    const script = await run(["check", "--json"], dir);
    expect(script.code).toBe(1);
    expect(JSON.parse(script.stdout).data.problems).toEqual([
      expect.objectContaining({ code: "deck-load" }),
    ]);

    await writeFile(
      join(dir, "bad.client.tsx"),
      `import { clientModule } from ${JSON.stringify(api)};
export default clientModule(import.meta.url, () => console.log(1));`,
    );
    const fixed = await run(["check"], dir);
    expect(fixed.code).toBe(0);
    expect(fixed.stdout).toContain("ok: 1 slides");

    const missing = await run(["check", "nowhere.tsx", "--json"], dir);
    expect(missing.code).toBe(1);
    expect(JSON.parse(missing.stdout).data.problems[0].code).toBe(
      "deck-not-found",
    );
  }));

test("check takes a link to a route of the deck for a link, not a missing file", () =>
  inTempDir(async (dir) => {
    await writeFile(
      join(dir, "deck.tsx"),
      deckSource(`export default new Hinote()
.slide(() => <a href="2" target="_blank">next</a>)
.slide(() => <div><a href="presenter/1">notes</a><a href="./">start</a><a href="handout">handout</a></div>)
.slide(() => <div><a href="9">past the end</a><img src="./gone.png" /></div>)
.get("/handout", (c) => c.text("handout"))`),
    );
    const report = JSON.parse((await run(["check", "--json"], dir)).stdout);
    expect(
      report.data.problems.map((p: { message: string }) => p.message),
    ).toEqual([
      expect.stringContaining('"9"'),
      expect.stringContaining('"./gone.png"'),
    ]);
  }));

test("check warns on colors a component was given that are too close", () =>
  inTempDir(async (dir) => {
    await writeFile(
      join(dir, "deck.tsx"),
      deckSource(`const weak = JSON.stringify({ name: "<Qr>", fg: ["#999"], bg: "#fff", min: 4.5 })
export default new Hinote()
.slide(() => <h1>fine</h1>)
.slide(() => <svg data-hinote-contrast={weak} />)
.slide(() => <svg data-hinote-contrast={weak} />)`),
    );
    const result = await run(["check", "--json"], dir);
    expect(result.code).toBe(0);
    expect(JSON.parse(result.stdout).data.warnings).toEqual([
      {
        code: "contrast",
        message: "<Qr>: #999 on #fff is 2.85:1 (need 4.5:1).",
        slides: [2, 3],
        hint: expect.any(String),
      },
    ]);
  }));

test("check warns on weak theme contrast and keeps exit 0", () =>
  inTempDir(async (dir) => {
    await writeFile(
      join(dir, "deck.tsx"),
      deckSource(`export default new Hinote()
.slide(() => <h1>ink</h1>)`),
    );
    const ink = await run(["check", "--json"], dir);
    expect(ink.code).toBe(0);
    const inkBody = JSON.parse(ink.stdout);
    expect(inkBody.ok).toBe(true);
    expect(inkBody.data.problems).toEqual([]);
    expect(inkBody.data.warnings).toEqual([]);

    await writeFile(
      join(dir, "deck.tsx"),
      deckSource(`import { themes } from ${JSON.stringify(api)}
export default new Hinote({
  theme: {
    ...themes.paper,
    colors: { ...themes.paper.colors, accent: "#b45309" },
  },
})
.slide(() => <h1>paper</h1>)
.slide(() => <p>two</p>)`),
    );
    const weak = await run(["check", "--json"], dir);
    expect(weak.code).toBe(0);
    const weakBody = JSON.parse(weak.stdout);
    expect(weakBody.ok).toBe(true);
    expect(weakBody.data.problems).toEqual([]);
    expect(weakBody.data.warnings.length).toBeGreaterThan(0);
    expect(weakBody.data.warnings[0]).toMatchObject({
      code: "contrast",
      slides: [1, 2],
      message: expect.stringContaining("4.46:1"),
      hint: expect.stringContaining("colors.accent"),
    });

    const weakText = await run(["check"], dir);
    expect(weakText.code).toBe(0);
    expect(weakText.stdout).toContain("warning contrast:");
    expect(weakText.stdout).toMatch(/\d+ warnings?/);

    await writeFile(
      join(dir, "deck.tsx"),
      deckSource(`export default new Hinote({
  theme: {
    colors: {
      fg: "var(--fg)",
      muted: "color-mix(in srgb, black, white)",
      accent: "hsl(10 80% 40%)",
      bg: "#ffffff",
      surface: "rgb(255 255 255 / 0.5)",
    },
  },
})
.slide(() => <h1>skip</h1>)`),
    );
    const skip = await run(["check", "--json"], dir);
    expect(skip.code).toBe(0);
    const skipBody = JSON.parse(skip.stdout);
    expect(skipBody.ok).toBe(true);
    expect(skipBody.data.problems).toEqual([]);
    expect(skipBody.data.warnings).toEqual([]);
  }));

// The outline of the talk: which nested deck each slide is in, and the id a
// <Link> uses, in the JSON and as indentation in the text.
test("inspect shows each slide's sections and id, and indents the text by section", () =>
  inTempDir(async (dir) => {
    await writeFile(
      join(dir, "deck.tsx"),
      deckSource(`export default new Hinote()
.slide({ id: "open" }, () => <h1>Open</h1>)
.slide(new Hinote({ section: "Method" })
.slide(() => <h2>Measure</h2>)
.slide(new Hinote({ section: "Details" }).slide(() => <h2>Deep</h2>)))
.slide(() => <h2>Close</h2>)`),
    );
    const { data } = JSON.parse((await run(["inspect", "--json"], dir)).stdout);
    expect(
      data.slides.map((s: { id?: string; sections?: string[] }) => [
        s.id,
        s.sections,
      ]),
    ).toEqual([
      ["open", undefined],
      [undefined, ["Method"]],
      [undefined, ["Method", "Details"]],
      [undefined, undefined],
    ]);
    const text = (await run(["inspect"], dir)).stdout.split("\n").slice(1, -1);
    expect(text).toEqual([
      "  1  Open  id open",
      "  Method",
      "    2  Measure",
      "    Details",
      "      3  Deep",
      "  4  Close",
    ]);
  }));

test("inspect reports each slide's title, steps, notes, and files", () =>
  inTempDir(async (dir) => {
    await writeFile(
      join(dir, "deck.tsx"),
      deckSource(`import { Step } from ${JSON.stringify(api)}
export default new Hinote({ document: { aspect: "4:3" } })
.slide({ title: "Opening", notes: "smile" }, () => <h1>ignored</h1>)
.slide(() => <div><h2>Agenda <em>today</em></h2><Step>a</Step><Step>b</Step><Step at={1}>c</Step></div>)
.slide(() => <img src="./pic.png" />)`),
    );
    // A directory stands for the deck.tsx in it.
    const inspected = await run(["inspect", ".", "--json"], dir);
    expect(inspected.code).toBe(0);
    const { data } = JSON.parse(inspected.stdout);
    expect(data.aspect).toBe("4:3");
    expect(data.canvas).toEqual({ width: 1440, height: 1080 });
    expect(
      data.slides.map(
        (s: {
          title?: string;
          steps: number;
          notes?: string;
          files: string[];
        }) => [s.title, s.steps, s.notes, s.files],
      ),
    ).toEqual([
      ["Opening", 0, "smile", []],
      ["Agenda today", 2, undefined, []],
      [undefined, 0, undefined, ["./pic.png"]],
    ]);
  }));

test("build --single is render piped through inline, and refs lists what it copies", () =>
  inTempDir(async (dir) => {
    await writeFile(join(dir, "logo.svg"), "<svg/>");
    await writeFile(
      join(dir, "w.client.tsx"),
      `import { clientModule } from ${JSON.stringify(api)};
export default clientModule(import.meta.url, () => { document.title = "w" + "ok"; });`,
    );
    await writeFile(
      join(dir, "deck.tsx"),
      deckSource(`import { Script } from ${JSON.stringify(api)}
import w from "./w.client.tsx"
export default new Hinote()
.slide(() => <div><img src="./logo.svg" /><img src="./gone.png" /><Script module={w} /></div>)`),
    );
    expect(
      (await run(["build", "--single", "-o", "dist/index.html"], dir)).code,
    ).toBe(0);
    const rendered = await run(["render", "-o", "page.html"], dir);
    expect(rendered.code).toBe(0);
    // The page imports the file by its URL, and nothing maps it yet.
    const page = await readFile(join(dir, "page.html"), "utf8");
    expect(page).toContain(
      `import client from "${pathToFileURL(join(dir, "w.client.tsx")).href}";`,
    );
    expect(page).not.toContain("importmap");
    const proc = Bun.spawn(["bun", cli, "inline"], {
      cwd: dir,
      stdin: Bun.file(join(dir, "page.html")),
      stdout: "pipe",
    });
    const piped = await new Response(proc.stdout).text();
    expect(await proc.exited).toBe(0);
    expect(piped).toBe(await readFile(join(dir, "dist/index.html"), "utf8"));
    expect(inlinedCode(piped)).toContain("wok");

    const listed = await run(["refs", "--json"], dir);
    expect(JSON.parse(listed.stdout).data).toEqual([
      { path: "./logo.svg", exists: true },
      { path: "./gone.png", exists: false },
    ]);
  }));

test("skills prints the guide and its references, and names what exists when asked for what does not", () =>
  inTempDir(async (dir) => {
    const list = JSON.parse((await run(["skills", "--json"], dir)).stdout);
    const core = list.data.find((s: { name: string }) => s.name === "core");
    expect(core.references).toContain("embed");
    expect(core.references.length).toBeGreaterThan(0);

    const guide = await run(["skills", "get", "core"], dir);
    expect(guide.code).toBe(0);
    expect(guide.stdout).toStartWith("---\nname: hinote\n");
    // Every reference the guide routes to can be loaded.
    for (const ref of core.references) {
      const loaded = await run(["skills", "get", "core", "--ref", ref], dir);
      expect(loaded.code).toBe(0);
      expect(guide.stdout).toContain(`\`${ref}\``);
    }
    const full = await run(["skill", "get", "core", "--full"], dir);
    expect(full.stdout.length).toBeGreaterThan(guide.stdout.length);

    const wrong = await run(["skills", "get", "nope", "--json"], dir);
    expect(wrong.code).toBe(1);
    expect(JSON.parse(wrong.stdout).error).toMatchObject({
      code: "skill-not-found",
      hint: expect.stringContaining("core"),
    });
  }));

// An agent learns what a package does before the deck has it, and hears when
// the deck has a version the guide was not written for.
test("skills has a guide for each package, and says when the deck has another version of it", () =>
  inTempDir(async (dir) => {
    const list = JSON.parse((await run(["skills", "--json"], dir)).stdout);
    const names = list.data.map((s: { name: string }) => s.name);
    // Every @hinotejs/* component package has its guide here; @hinotejs/shared is
    // for the packages, not decks.
    const packages = (await readdir(resolve(repo, ".."))).filter(
      (name) => !["hinote", "shared", "types"].includes(name),
    );
    expect(packages.length).toBeGreaterThan(0);
    for (const name of packages) expect(names).toContain(name);
    // Help lists what the skill directories declare, not a list of its own.
    const help = (await run(["skills", "--help"], dir)).stdout;
    for (const skill of list.data as { name: string; description: string }[]) {
      expect(help).toContain(skill.description);
      expect(help).toContain(`hinote skills get ${skill.name}`);
    }

    const absent = await run(["skills", "get", "chart"], dir);
    expect(absent.code).toBe(0);
    expect(absent.stdout).toStartWith("---\nname: hinote-chart\n");
    expect(absent.stderr).toBe("");

    const installed = join(dir, "node_modules", "@hinotejs", "chart");
    await mkdir(installed, { recursive: true });
    const own = JSON.parse(
      await readFile(join(repo, "package.json"), "utf8"),
    ).version;
    await writeFile(
      join(installed, "package.json"),
      JSON.stringify({ version: own }),
    );
    expect((await run(["skills", "get", "chart"], dir)).stderr).toBe("");

    await writeFile(
      join(installed, "package.json"),
      JSON.stringify({ version: "0.0.1" }),
    );
    const other = await run(["skills", "get", "chart"], dir);
    expect(other.code).toBe(0);
    expect(other.stderr).toContain("0.0.1");
    const json = JSON.parse(
      (await run(["skills", "get", "chart", "--json"], dir)).stdout,
    );
    expect(json.data.warning).toContain("0.0.1");
  }));

test(
  "dev serves slides, presenter mode, and files inside the deck directory",
  async () => {
    const dir = await tempDir();
    const root = join(dir, "deck");
    await mkdir(root);
    const server = Bun.serve({
      port: 0,
      hostname: "127.0.0.1",
      fetch: () => new Response("busy"),
    });
    const port = server.port;
    await server.stop(true);
    const deck = join(root, "deck.tsx");
    await writeFile(
      deck,
      deckSource(
        `export default new Hinote().slide({ title: "Live", notes: "台本" }, () => <h1>Live</h1>)`,
      ),
    );
    await writeFile(join(root, "pic.txt"), "picture");
    await writeFile(join(dir, "secret.txt"), "secret");
    await symlink(join(dir, "secret.txt"), join(root, "leak.txt"));

    const proc = Bun.spawn(
      ["bun", cli, "dev", "deck.tsx", "--port", String(port)],
      {
        cwd: root,
        stdout: "pipe",
        stderr: "pipe",
      },
    );
    try {
      const view = await waitFor(`http://127.0.0.1:${port}/`, proc);
      expect(view.status).toBe(200);
      const html = await view.text();
      expect(html).toContain("Live");
      expect(html).not.toContain('id="hinote-panel"');

      const presenter = await fetch(`http://127.0.0.1:${port}/presenter`);
      expect(await presenter.text()).toContain('id="hinote-panel"');
      expect(
        await (await fetch(`http://127.0.0.1:${port}/pic.txt`)).text(),
      ).toBe("picture");
      expect((await fetch(`http://127.0.0.1:${port}/leak.txt`)).status).toBe(
        404,
      );
      expect(
        (await fetch(`http://127.0.0.1:${port}/%2e%2e/secret.txt`)).status,
      ).toBe(404);

      // Saving the deck reloads it and tells open pages to reload.
      const events = await fetch(
        `http://127.0.0.1:${port}/_hinote/events?id=page`,
      );
      const reader = events.body!.getReader();
      await writeFile(
        deck,
        deckSource(`export default new Hinote().slide(() => <h1>Edited</h1>)`),
      );
      let received = "";
      const decoder = new TextDecoder();
      while (!received.includes('"reload"')) {
        const chunk = await reader.read();
        if (chunk.done) break;
        received += decoder.decode(chunk.value);
      }
      expect(received).toContain('{"type":"reload"}');
      await reader.cancel();
      expect(await (await fetch(`http://127.0.0.1:${port}/`)).text()).toContain(
        "Edited",
      );

      // A deck that fails to load keeps the last one serving.
      await writeFile(deck, deckSource(`export default new Hinote(`));
      await Bun.sleep(500);
      expect(await (await fetch(`http://127.0.0.1:${port}/`)).text()).toContain(
        "Edited",
      );
    } finally {
      proc.kill();
      await proc.exited;
      await rm(dir, { recursive: true, force: true });
    }
  },
  { timeout: 15_000 },
);

test("static paths cannot escape the deck directory", () =>
  inTempDir(async (dir) => {
    const root = join(dir, "public");
    await mkdir(root);
    await writeFile(join(dir, "secret.txt"), "secret");
    await writeFile(join(root, "ok.txt"), "ok");
    await symlink(join(dir, "secret.txt"), join(root, "leak.txt"));
    expect(resolveInside(root, "/../secret.txt")).toBeNull();
    expect(resolveInside(root, "/%2e%2e/secret.txt")).toBeNull();
    expect(resolveInside(root, "/leak.txt")).toBeNull();
    expect(resolveInside(root, "/ok.txt")).toBe(
      await realpathFile(join(root, "ok.txt")),
    );

    // A package manager links packages into node_modules from a store outside
    // the deck: those resolve, and a link there to anything else does not.
    const store = join(dir, "node_modules", ".store", "font", "node_modules");
    await mkdir(join(store, "font"), { recursive: true });
    await writeFile(join(store, "font", "a.woff2"), "font");
    await mkdir(join(root, "node_modules"));
    await symlink(join(store, "font"), join(root, "node_modules", "font"));
    await symlink(join(dir, "secret.txt"), join(root, "node_modules", "leak"));
    expect(resolveInside(root, "/node_modules/font/a.woff2")).toBe(
      await realpathFile(join(store, "font", "a.woff2")),
    );
    expect(resolveInside(root, "/node_modules/leak")).toBeNull();

    const deck = new Hono().get("/", (c) => c.text("deck"));
    const app = createDevApp(() => deck, root);
    expect(await (await app.request("http://local/")).text()).toBe("deck");
    expect(await (await app.request("http://local/ok.txt")).text()).toBe("ok");
    expect((await app.request("http://local/missing-file")).status).toBe(404);
    expect((await app.request("http://local/leak.txt")).status).toBe(404);
    expect(
      await (
        await app.request("http://local/node_modules/font/a.woff2")
      ).text(),
    ).toBe("font");

    // A name is decoded once, whatever characters it has.
    for (const name of ["#1.txt", "a%41.txt", "a b?.txt", "凡例.txt"]) {
      await writeFile(join(root, name), name);
      const url = `http://local/${encodeURIComponent(name)}`;
      expect(await (await app.request(url)).text()).toBe(name);
    }
  }));

test("shared external assets: build copies and rewrites HTML and CSS, --single and --embed work", () =>
  inTempDir(async (dir) => {
    const talkDir = join(dir, "talks/2026");
    const sharedDir = join(dir, "talks/shared");
    const fontsDir = join(dir, "fonts");
    await mkdir(talkDir, { recursive: true });
    await mkdir(sharedDir, { recursive: true });
    await mkdir(fontsDir, { recursive: true });

    await writeFile(join(sharedDir, "logo.svg"), "<svg>shared-logo</svg>");
    await writeFile(join(sharedDir, "unused.svg"), "<svg>unused</svg>");
    await writeFile(join(sharedDir, "bg.png"), "shared-bg");
    await writeFile(join(fontsDir, "inter.woff2"), "font-bytes");
    await writeFile(join(dir, "secret.txt"), "top-secret");

    await writeFile(
      join(talkDir, "deck.tsx"),
      deckSource(`export default new Hinote({
  document: { assets: ["../shared", "../../fonts"] },
  css: '@font-face { font-family: "Inter"; src: url("../../fonts/inter.woff2"); }',
})
.slide({ css: "& { background: url(../shared/bg.png); }" }, () => <div><img src="../shared/logo.svg" /><img src="../../secret.txt" /></div>)`),
    );

    const site = await run(
      ["build", "talks/2026/deck.tsx", "-o", "out-site", "--json"],
      dir,
    );
    expect(site.code).toBe(0);
    const siteData = JSON.parse(site.stdout).data;
    expect(siteData.copied).toHaveLength(3);
    expect(
      siteData.copied.every((file: string) => file.includes("_hinote/assets/")),
    ).toBe(true);

    const indexHtml = await readFile(join(dir, "out-site/index.html"), "utf8");
    const logoMatch = /src="(_hinote\/assets\/[0-9a-f]+\/logo\.svg)"/.exec(
      indexHtml,
    );
    expect(logoMatch).not.toBeNull();
    expect(await readFile(join(dir, "out-site", logoMatch![1]!), "utf8")).toBe(
      "<svg>shared-logo</svg>",
    );
    const bgMatch = /url\((_hinote\/assets\/[0-9a-f]+\/bg\.png)\)/.exec(
      indexHtml,
    );
    expect(bgMatch).not.toBeNull();
    expect(await readFile(join(dir, "out-site", bgMatch![1]!), "utf8")).toBe(
      "shared-bg",
    );
    expect(indexHtml).toContain('src="../../secret.txt"');

    const deckCss = await readFile(
      join(dir, "out-site/_hinote/deck.css"),
      "utf8",
    );
    const fontMatch = /url\("(assets\/[0-9a-f]+\/inter\.woff2)"\)/.exec(
      deckCss,
    );
    expect(fontMatch).not.toBeNull();
    expect(
      await readFile(join(dir, "out-site/_hinote", fontMatch![1]!), "utf8"),
    ).toBe("font-bytes");

    const single = await run(
      [
        "build",
        "talks/2026/deck.tsx",
        "--single",
        "-o",
        "out-single/index.html",
      ],
      dir,
    );
    expect(single.code).toBe(0);
    const singleHtml = await readFile(
      join(dir, "out-single/index.html"),
      "utf8",
    );
    const singleFontMatch =
      /url\("(_hinote\/assets\/[0-9a-f]+\/inter\.woff2)"\)/.exec(singleHtml);
    expect(singleFontMatch).not.toBeNull();
    expect(
      await readFile(join(dir, "out-single", singleFontMatch![1]!), "utf8"),
    ).toBe("font-bytes");

    const embedded = await run(
      [
        "build",
        "talks/2026/deck.tsx",
        "--single",
        "--embed",
        "-o",
        "out-embed/index.html",
        "--json",
      ],
      dir,
    );
    expect(embedded.code).toBe(0);
    const embeddedData = JSON.parse(embedded.stdout).data;
    expect(embeddedData.embedded.sort()).toEqual([
      "../../fonts/inter.woff2",
      "../shared/bg.png",
      "../shared/logo.svg",
    ]);
    const embeddedHtml = await readFile(
      join(dir, "out-embed/index.html"),
      "utf8",
    );
    expect(embeddedHtml).toContain("data:image/svg+xml;base64,");
    expect(embeddedHtml).toContain("data:font/woff2;base64,");
    expect(embeddedHtml).toContain('src="../../secret.txt"');
  }));

test("shared external assets: check and refs report outside-asset and accept document.assets or --assets", () =>
  inTempDir(async (dir) => {
    const talkDir = join(dir, "talks/2026");
    const sharedDir = join(dir, "talks/shared");
    await mkdir(talkDir, { recursive: true });
    await mkdir(sharedDir, { recursive: true });
    await writeFile(join(sharedDir, "logo.svg"), "<svg/>");
    await writeFile(join(dir, "secret.txt"), "secret");

    await writeFile(
      join(talkDir, "deck.tsx"),
      deckSource(`export default new Hinote()
.slide(() => <img src="../shared/logo.svg" />)
.slide(() => <p>ok</p>)`),
    );

    const refsOutside = await run(
      ["refs", "talks/2026/deck.tsx", "--json"],
      dir,
    );
    expect(refsOutside.code).toBe(0);
    expect(JSON.parse(refsOutside.stdout).data).toEqual([
      { path: "../shared/logo.svg", exists: false, outside: true },
    ]);
    const refsOutsideText = await run(["refs", "talks/2026/deck.tsx"], dir);
    expect(refsOutsideText.stdout).toContain("../shared/logo.svg\t(outside)");

    const checkOutside = await run(
      ["check", "talks/2026/deck.tsx", "--json"],
      dir,
    );
    expect(checkOutside.code).toBe(1);
    expect(JSON.parse(checkOutside.stdout).data.problems).toEqual([
      expect.objectContaining({
        code: "outside-asset",
        slides: [1],
        hint: expect.stringContaining("document.assets"),
      }),
    ]);

    const refsCli = await run(
      ["refs", "talks/2026/deck.tsx", "--assets", "talks/shared", "--json"],
      dir,
    );
    expect(refsCli.code).toBe(0);
    expect(JSON.parse(refsCli.stdout).data).toEqual([
      { path: "../shared/logo.svg", exists: true, external: true },
    ]);
    const checkCli = await run(
      ["check", "talks/2026/deck.tsx", "--assets", "talks/shared", "--json"],
      dir,
    );
    expect(checkCli.code).toBe(0);
    expect(JSON.parse(checkCli.stdout).data.problems).toEqual([]);

    await writeFile(
      join(talkDir, "deck.tsx"),
      deckSource(`export default new Hinote({ document: { assets: ["../shared"] } })
.slide(() => <img src="../shared/logo.svg" />)
.slide(() => <img src="../shared/missing.svg" />)
.slide(() => <img src="../../secret.txt" />)`),
    );
    const checkMixed = await run(
      ["check", "talks/2026/deck.tsx", "--json"],
      dir,
    );
    expect(checkMixed.code).toBe(1);
    expect(JSON.parse(checkMixed.stdout).data.problems).toEqual([
      expect.objectContaining({ code: "missing-file", slides: [2] }),
      expect.objectContaining({ code: "outside-asset", slides: [3] }),
    ]);
  }));

test("dev serves allowed external assets and rejects disallowed paths and symlink escapes", () =>
  inTempDir(async (dir) => {
    const root = join(dir, "talks/2026");
    const shared = join(dir, "talks/shared");
    await mkdir(root, { recursive: true });
    await mkdir(shared, { recursive: true });
    await writeFile(join(shared, "logo.svg"), "<svg>dev-logo</svg>");
    await writeFile(join(shared, "inter.woff2"), "dev-font");
    await writeFile(join(dir, "secret.txt"), "dev-secret");
    await symlink(join(dir, "secret.txt"), join(shared, "leak.txt"));

    const deck = new Hono()
      .get("/", (c) =>
        c.html(
          '<img src="../shared/logo.svg" /><img src="../../secret.txt" /><img src="../shared/leak.txt" />',
        ),
      )
      .get("/_hinote/deck.css", (c) =>
        c.body('@font-face { src: url("../shared/inter.woff2"); }', 200, {
          "content-type": "text/css; charset=utf-8",
        }),
      );

    let roots = [shared];
    const app = createDevApp(
      () => deck,
      root,
      () => roots,
    );

    const html = await (await app.request("http://local/")).text();
    const logoMatch = /src="(_hinote\/assets\/[0-9a-f]+\/logo\.svg)"/.exec(
      html,
    );
    expect(logoMatch).not.toBeNull();
    expect(html).toContain('src="../../secret.txt"');
    expect(html).toContain('src="../shared/leak.txt"');

    const logoRes = await app.request(`http://local/${logoMatch![1]}`);
    expect(logoRes.status).toBe(200);
    expect(logoRes.headers.get("content-type")).toContain("image/svg+xml");
    expect(await logoRes.text()).toBe("<svg>dev-logo</svg>");

    const css = await (
      await app.request("http://local/_hinote/deck.css")
    ).text();
    const fontMatch = /url\("(assets\/[0-9a-f]+\/inter\.woff2)"\)/.exec(css);
    expect(fontMatch).not.toBeNull();
    const fontRes = await app.request(`http://local/_hinote/${fontMatch![1]}`);
    expect(fontRes.status).toBe(200);
    expect(await fontRes.text()).toBe("dev-font");

    expect(
      (await app.request("http://local/%2e%2e/%2e%2e/secret.txt")).status,
    ).toBe(404);
    expect(
      (await app.request("http://local/%2e%2e/shared/leak.txt")).status,
    ).toBe(404);
    expect(
      (await app.request("http://local/_hinote/assets/unknown/secret.txt"))
        .status,
    ).toBe(404);

    roots = [];
    expect((await app.request(`http://local/${logoMatch![1]}`)).status).toBe(
      404,
    );
  }));

async function realpathFile(file: string): Promise<string> {
  const { realpath } = await import("node:fs/promises");
  return realpath(file);
}

async function readLines(
  stream: ReadableStream<Uint8Array>,
  count: number,
  timeoutMs = 8000,
): Promise<string[]> {
  const reader = stream.getReader();
  const decoder = new TextDecoder();
  const lines: string[] = [];
  let buffer = "";
  const deadline = Date.now() + timeoutMs;
  try {
    while (lines.length < count) {
      const remaining = deadline - Date.now();
      if (remaining <= 0)
        throw new Error(
          `Timed out waiting for ${count} line(s); got ${lines.length}.`,
        );
      const result = await Promise.race([
        reader.read(),
        Bun.sleep(remaining).then(() => "timeout" as const),
      ]);
      if (result === "timeout")
        throw new Error(
          `Timed out waiting for ${count} line(s); got ${lines.length}.`,
        );
      if (result.done) break;
      buffer += decoder.decode(result.value, { stream: true });
      for (;;) {
        const nl = buffer.indexOf("\n");
        if (nl < 0) break;
        lines.push(buffer.slice(0, nl));
        buffer = buffer.slice(nl + 1);
        if (lines.length === count) break;
      }
    }
    return lines;
  } finally {
    await reader.cancel().catch(() => {});
  }
}

async function waitFor(url: string, proc?: Bun.Subprocess): Promise<Response> {
  const started = Date.now();
  let last = "server did not start";
  while (Date.now() - started < 8000) {
    if (proc && proc.exitCode !== null) {
      const stderr = proc.stderr;
      const text =
        typeof stderr === "object" && stderr
          ? await new Response(stderr).text()
          : "";
      throw new Error(text || `dev server exited ${proc.exitCode}`);
    }
    try {
      const response = await fetch(url);
      if (response.ok) return response;
      last = `${response.status}`;
    } catch (error) {
      last = error instanceof Error ? error.message : String(error);
    }
    await Bun.sleep(50);
  }
  throw new Error(last);
}
