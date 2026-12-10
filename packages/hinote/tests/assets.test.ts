import { expect, test } from "bun:test";
import { mkdir, realpath, symlink, writeFile } from "node:fs/promises";
import { join } from "node:path";

import {
  ASSETS_DIR,
  referencedPaths,
  remoteUrls,
  resolveAsset,
  rewriteCssUrls,
  rewriteHtmlUrls,
} from "../src/build/assets.ts";
import { inTempDir } from "./support.ts";

test("finds the relative files a page loads, and nothing else", () => {
  const html = `
    <style>.a{background:url("img/bg.png")}.b{background:url(https://x.test/y.png)}</style>
    <img src="./images/a.svg" srcset="images/a@2x.png 2x, images/a@3x.png 3x">
    <video poster="media/poster.jpg"></video>
    <a href="#top">top</a><a href="https://example.com">x</a><img src="/root.png">
    <img src="data:image/png;base64,AAAA"><img src="photo.png?v=2#x">
    <div style="background:url(&quot;img/inline.png&quot;)"></div>
    <pre><span>background: url(code.png)</span><span>&lt;img src=&quot;code.png&quot;&gt;</span></pre>
    <script>el.src = "script.png"; x = 'src="script2.png"'</script>
  `;
  expect(referencedPaths(html).sort()).toEqual(
    [
      "img/bg.png",
      "./images/a.svg",
      "images/a@2x.png",
      "images/a@3x.png",
      "media/poster.jpg",
      "photo.png",
      "img/inline.png",
    ].sort(),
  );
});

// What a page shows only while online. A link is somewhere to go, not a file.
test("finds the files a page loads from the network, and not its links", () => {
  const html = `
    <style>.b{background:url(https://x.test/y.png)}</style>
    <img src="https://x.test/a.png" srcset="//cdn.test/a@2x.png 2x">
    <a href="https://example.com">x</a><img src="./local.png">
    <script type="module" src="https://x.test/app.js"></script>
    <pre>&lt;img src=&quot;https://x.test/code.png&quot;&gt;</pre>
  `;
  expect(remoteUrls(html).sort()).toEqual(
    [
      "https://x.test/y.png",
      "https://x.test/a.png",
      "//cdn.test/a@2x.png",
      "https://x.test/app.js",
    ].sort(),
  );
});

test("resolveAsset distinguishes inside, allowed external, missing, and outside paths", () =>
  inTempDir(async (dir) => {
    const deckDir = join(dir, "talks/2026");
    const sharedA = join(dir, "talks/shared-a");
    const sharedB = join(dir, "talks/shared-b");
    const store = join(dir, "node_modules/.store/font/node_modules/font");
    const rootNodeModules = join(dir, "node_modules");
    await mkdir(deckDir, { recursive: true });
    await mkdir(sharedA, { recursive: true });
    await mkdir(sharedB, { recursive: true });
    await mkdir(store, { recursive: true });

    await writeFile(join(deckDir, "local.png"), "local");
    await writeFile(join(sharedA, "logo.svg"), "<svg>a</svg>");
    await writeFile(join(sharedB, "logo.svg"), "<svg>b</svg>");
    await writeFile(join(dir, "secret.txt"), "secret");
    await writeFile(join(store, "inter.woff2"), "font");
    await symlink(join(dir, "secret.txt"), join(sharedA, "leak.txt"));
    await symlink(store, join(rootNodeModules, "font"));
    await symlink(join(dir, "secret.txt"), join(rootNodeModules, "leak"));

    const roots = [sharedA, sharedB, rootNodeModules];

    // Inside deck directory.
    expect(resolveAsset(deckDir, roots, "./local.png")).toEqual({
      status: "inside",
      path: await realpath(join(deckDir, "local.png")),
    });
    expect(resolveAsset(deckDir, roots, "./missing.png")).toEqual({
      status: "missing",
    });

    // Allowed external roots get deterministic, collision-free paths.
    const a = resolveAsset(deckDir, roots, "../shared-a/logo.svg");
    const b = resolveAsset(deckDir, roots, "../shared-b/logo.svg");
    expect(a.status).toBe("allowed");
    expect(b.status).toBe("allowed");
    if (a.status === "allowed" && b.status === "allowed") {
      expect(a.outputPath.startsWith(`${ASSETS_DIR}/`)).toBe(true);
      expect(a.outputPath.endsWith("/logo.svg")).toBe(true);
      expect(a.outputPath).not.toBe(b.outputPath);
      expect(a.urlPath).toBe(a.outputPath);
    }

    // Missing file inside an allowed root is missing, not outside.
    expect(resolveAsset(deckDir, roots, "../shared-a/missing.svg")).toEqual({
      status: "missing",
    });

    // Paths outside deckDir and allowed roots, and symlink escapes, are outside.
    expect(resolveAsset(deckDir, roots, "../../secret.txt")).toEqual({
      status: "outside",
    });
    expect(resolveAsset(deckDir, roots, "../shared-a/leak.txt")).toEqual({
      status: "outside",
    });
    expect(resolveAsset(deckDir, [], "../shared-a/logo.svg")).toEqual({
      status: "outside",
    });

    // External node_modules symlink into a package store resolves; symlink to secret does not.
    const font = resolveAsset(
      deckDir,
      roots,
      "../../node_modules/font/inter.woff2",
    );
    expect(font.status).toBe("allowed");
    expect(resolveAsset(deckDir, roots, "../../node_modules/leak")).toEqual({
      status: "outside",
    });
  }));

test("rewriteHtmlUrls and rewriteCssUrls rewrite mapped paths and preserve query/fragment", () => {
  const map = new Map([
    ["../shared/logo.svg", "_hinote/assets/abc123/logo.svg"],
    ["../shared/bg.png", "_hinote/assets/def456/bg.png"],
    ["../shared/a@2x.png", "_hinote/assets/ghi789/a@2x.png"],
  ]);
  const html = `<style>.x{background:url("../shared/bg.png?v=1")}</style><img src="../shared/logo.svg#mark" srcset="../shared/a@2x.png 2x, ./local.png 1x"><div style="background:url(&quot;../shared/bg.png&quot;)"></div>`;
  const rewritten = rewriteHtmlUrls(html, map, { keepSuffix: true });
  expect(rewritten).toContain('url("_hinote/assets/def456/bg.png?v=1")');
  expect(rewritten).toContain('src="_hinote/assets/abc123/logo.svg#mark"');
  expect(rewritten).toContain(
    'srcset="_hinote/assets/ghi789/a@2x.png 2x, ./local.png 1x"',
  );
  expect(rewritten).toContain(
    'style="background:url(&quot;_hinote/assets/def456/bg.png&quot;)"',
  );

  const css = `@font-face{src:url("../shared/logo.svg?#iefix") format("svg")}.a{background:url('../shared/bg.png')}.b{background:url(./local.png)}`;
  const cssMap = new Map([
    ["../shared/logo.svg", "assets/abc123/logo.svg"],
    ["../shared/bg.png", "assets/def456/bg.png"],
  ]);
  const rewrittenCss = rewriteCssUrls(css, cssMap);
  expect(rewrittenCss).toContain('url("assets/abc123/logo.svg?#iefix")');
  expect(rewrittenCss).toContain("url('assets/def456/bg.png')");
  expect(rewrittenCss).toContain("url(./local.png)");
});
