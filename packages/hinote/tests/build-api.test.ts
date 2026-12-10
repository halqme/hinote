import { expect, test } from "bun:test";
import { existsSync } from "node:fs";
import { mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";

import {
  build,
  type BuildFile,
  check,
  HinoteError,
  isHinoteError,
} from "hinote/build";

import { api, deckSource, inTempDir } from "./support.ts";

const PNG_BYTES = new Uint8Array([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
]);

function findFile(
  files: readonly BuildFile[],
  path: string,
): BuildFile | undefined {
  return files.find((f) => f.path === path);
}

test("build() without outDir returns all files in memory without writing to disk", () =>
  inTempDir(async (dir) => {
    await mkdir(join(dir, "images"));
    await writeFile(join(dir, "images/pic.png"), PNG_BYTES);
    await writeFile(join(dir, "style.css"), "h1 { color: teal; }");
    await writeFile(
      join(dir, "widget.client.tsx"),
      `import { clientModule } from ${JSON.stringify(api)};
export default clientModule(import.meta.url, () => {
  console.log("widget-loaded");
});`,
    );
    const deckFile = join(dir, "deck.tsx");
    await writeFile(
      deckFile,
      `import { Hinote, Script } from ${JSON.stringify(api)};
import style from "./style.css" with { type: "text" };
import widget from "./widget.client.tsx";
export default new Hinote({ css: style })
  .slide({ title: "One", notes: "First note" }, () => (
    <div><h1>One</h1><img src="./images/pic.png" /><Script module={widget} /></div>
  ))
  .slide({ title: "Two" }, <h2>Two</h2>);`,
    );

    const before = (await readdir(dir)).sort();
    const result = await build(deckFile);
    const after = (await readdir(dir)).sort();

    expect(after).toEqual(before);
    expect(result.file).toBe(deckFile);
    expect(result.outDir).toBeUndefined();
    expect(result.problems).toEqual([]);
    expect(result.warnings).toEqual([]);

    const paths = result.files.map((f) => f.path);
    expect(paths).toContain("index.html");
    expect(paths).toContain("1.html");
    expect(paths).toContain("2.html");
    expect(paths).toContain("_hinote/deck.css");
    expect(paths).toContain("_hinote/client.js");
    expect(paths).toContain("images/pic.png");
    expect(paths.some((p) => p.startsWith("_hinote/scripts/"))).toBe(true);
    expect(paths).not.toContain("presenter.html");

    const index = findFile(result.files, "index.html");
    expect(typeof index?.content).toBe("string");
    expect(index?.content).toContain("<h1>One</h1>");

    const css = findFile(result.files, "_hinote/deck.css");
    expect(css?.content).toContain("h1 { color: teal; }");

    const img = findFile(result.files, "images/pic.png");
    expect(img?.content).toBeInstanceOf(Uint8Array);
    expect(img?.content).toEqual(PNG_BYTES);
  }));

test("build() with outDir writes generated files and assets to disk", () =>
  inTempDir(async (dir) => {
    await writeFile(join(dir, "logo.png"), PNG_BYTES);
    const deckFile = join(dir, "deck.tsx");
    await writeFile(
      deckFile,
      deckSource(
        `export default new Hinote()
          .slide(<div><h1>Written</h1><img src="./logo.png" /></div>)
          .slide(<h2>Second</h2>);`,
      ),
    );
    const outDir = join(dir, "out/site");
    const result = await build(dir, { outDir });

    expect(result.file).toBe(deckFile);
    expect(result.outDir).toBe(resolve(outDir));
    expect(result.problems).toEqual([]);

    for (const file of result.files) {
      const diskPath = join(outDir, file.path);
      expect(existsSync(diskPath)).toBe(true);
      if (typeof file.content === "string") {
        expect(await readFile(diskPath, "utf8")).toBe(file.content);
      } else {
        expect(file.content).toEqual(new Uint8Array(await readFile(diskPath)));
      }
    }
  }));

test("build() respects presenter: true and presenter: false regardless of HINOTE_PRESENTER", () =>
  inTempDir(async (dir) => {
    const deckFile = join(dir, "deck.tsx");
    await writeFile(
      deckFile,
      deckSource(
        `export default new Hinote()
          .slide({ notes: "secret presenter note" }, <h1>Slide 1</h1>)
          .slide(<h2>Slide 2</h2>);`,
      ),
    );

    const prev = process.env.HINOTE_PRESENTER;
    try {
      delete process.env.HINOTE_PRESENTER;
      const withPresenter = await build(deckFile, { presenter: true });
      const presenterPaths = withPresenter.files.map((f) => f.path);
      expect(presenterPaths).toContain("presenter.html");
      expect(presenterPaths).toContain("presenter/1.html");
      expect(presenterPaths).toContain("presenter/2.html");
      expect(
        findFile(withPresenter.files, "presenter.html")?.content,
      ).toContain("secret presenter note");

      process.env.HINOTE_PRESENTER = "1";
      const withoutPresenter = await build(deckFile, { presenter: false });
      const audiencePaths = withoutPresenter.files.map((f) => f.path);
      expect(audiencePaths).not.toContain("presenter.html");
      expect(audiencePaths).not.toContain("presenter/1.html");
    } finally {
      if (prev === undefined) delete process.env.HINOTE_PRESENTER;
      else process.env.HINOTE_PRESENTER = prev;
    }
  }));

test("build() supports single and embed options", () =>
  inTempDir(async (dir) => {
    await writeFile(join(dir, "pic.png"), PNG_BYTES);
    const deckFile = join(dir, "deck.tsx");
    await writeFile(
      deckFile,
      deckSource(
        `export default new Hinote().slide(<div><h1>Single</h1><img src="./pic.png" /></div>);`,
      ),
    );

    const single = await build(deckFile, { single: true });
    expect(single.files.map((f) => f.path)).toEqual(["index.html", "pic.png"]);
    expect(findFile(single.files, "index.html")?.content).toContain(
      'src="./pic.png"',
    );

    const outDir = join(dir, "single-out");
    const embedded = await build(deckFile, {
      single: true,
      embed: true,
      outDir,
    });
    expect(embedded.files.map((f) => f.path)).toEqual(["index.html"]);
    const html = findFile(embedded.files, "index.html")?.content;
    expect(typeof html).toBe("string");
    expect(html).toContain("data:image/png;base64,");
    expect(await readFile(join(outDir, "index.html"), "utf8")).toBe(
      html as string,
    );
  }));

test("build() reports problems and warnings in the same shape as check()", () =>
  inTempDir(async (dir) => {
    const deckFile = join(dir, "deck.tsx");
    await writeFile(
      deckFile,
      `import { Hinote, Step } from ${JSON.stringify(api)};
export default new Hinote().slide(
  <div>
    <img src="./missing.png" />
    <img src="https://example.com/photo.png" />
    <ul><Step>item</Step></ul>
  </div>,
);`,
    );

    const checked = await check(deckFile);
    const built = await build(deckFile);

    expect(checked.ok).toBe(false);
    expect(built.problems).toEqual(checked.problems);
    expect(built.warnings).toEqual(checked.warnings);
    expect(built.problems.map((p) => p.code)).toContain("missing-file");
    expect(built.warnings.map((w) => w.code)).toEqual(
      expect.arrayContaining(["step-in-list", "remote-file"]),
    );
  }));

test("build() throws HinoteError with code and hint on errors", () =>
  inTempDir(async (dir) => {
    // Missing deck file
    try {
      await build(join(dir, "nope.tsx"));
      expect.unreachable("should have thrown");
    } catch (error) {
      expect(error).toBeInstanceOf(HinoteError);
      expect(isHinoteError(error)).toBe(true);
      if (isHinoteError(error)) {
        expect(error.code).toBe("deck-not-found");
        expect(error.hint).toBeTruthy();
      }
    }

    // Wrong default export
    const badExport = join(dir, "bad-export.tsx");
    await writeFile(badExport, "export default 42;\n");
    try {
      await build(badExport);
      expect.unreachable("should have thrown");
    } catch (error) {
      expect(error).toBeInstanceOf(HinoteError);
      if (isHinoteError(error)) {
        expect(error.code).toBe("deck-export");
        expect(error.hint).toBeTruthy();
      }
    }

    // Syntax error
    const badSyntax = join(dir, "bad-syntax.tsx");
    await writeFile(badSyntax, "export default new Hinote(\n");
    try {
      await build(badSyntax);
      expect.unreachable("should have thrown");
    } catch (error) {
      expect(error).toBeInstanceOf(HinoteError);
      if (isHinoteError(error)) {
        expect(error.code).toBe("deck-load");
      }
    }

    // Slide render error
    const badRender = join(dir, "bad-render.tsx");
    await writeFile(
      badRender,
      deckSource(
        `export default new Hinote().slide(() => { throw new Error("slide exploded"); });`,
      ),
    );
    try {
      await build(badRender);
      expect.unreachable("should have thrown");
    } catch (error) {
      expect(error).toBeInstanceOf(HinoteError);
      if (isHinoteError(error)) {
        expect(error.code).toBe("render");
        expect(error.message).toContain("slide exploded");
      }
    }

    // Invalid option combinations
    const valid = join(dir, "valid.tsx");
    await writeFile(
      valid,
      deckSource("export default new Hinote().slide(<h1>ok</h1>);"),
    );
    await expect(build(valid, { embed: true })).rejects.toMatchObject({
      name: "HinoteError",
      code: "build-option",
    });
    await expect(
      build(valid, { single: true, presenter: true }),
    ).rejects.toMatchObject({
      name: "HinoteError",
      code: "build-option",
    });
    await expect(
      // @ts-expect-error testing runtime validation of unknown option
      build(valid, { unknownOption: true }),
    ).rejects.toMatchObject({
      name: "HinoteError",
      code: "build-option",
    });
  }));

test("check() inspects clean and broken decks without throwing", () =>
  inTempDir(async (dir) => {
    const missing = await check(join(dir, "missing.tsx"));
    expect(missing.ok).toBe(false);
    expect(missing.slides).toBe(0);
    expect(missing.problems[0]?.code).toBe("deck-not-found");

    const deckFile = join(dir, "deck.tsx");
    await writeFile(
      deckFile,
      deckSource(
        `export default new Hinote().slide(<h1>Hello</h1>).slide(<h2>World</h2>);`,
      ),
    );
    const clean = await check(dir);
    expect(clean).toEqual({
      ok: true,
      file: deckFile,
      slides: 2,
      problems: [],
      warnings: [],
    });

    await writeFile(
      deckFile,
      deckSource(
        `export default new Hinote().slide(() => { throw new Error("kaboom"); });`,
      ),
    );
    const broken = await check(deckFile);
    expect(broken.ok).toBe(false);
    expect(broken.slides).toBe(1);
    expect(broken.problems).toEqual([
      expect.objectContaining({
        code: "render",
        message: "kaboom",
        slides: [1],
      }),
    ]);
  }));
