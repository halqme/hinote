import { expect, test } from "bun:test";

import { hinoteConsumer, type PackPaths } from "./run.ts";

const packs: PackPaths = {
  hinote: "/packs/hinote.tgz",
  code: "/packs/code.tgz",
  core: "/packs/core.tgz",
};

const deck = {
  name: "bench-hinote",
  dependencies: { katex: "^0.19.1" },
  devDependencies: { esbuild: "^0.28.2" },
};

test("main installs the checkout tarballs, including @hinotejs/core", () => {
  const pkg = hinoteConsumer(deck, "main", packs, "^5.0.0");
  expect(pkg.overrides).toEqual({
    "@hinotejs/core": "file:/packs/core.tgz",
  });
  expect(pkg.dependencies).toEqual({
    katex: "^0.19.1",
    hono: "^5.0.0",
    hinote: "file:/packs/hinote.tgz",
    "@hinotejs/code": "file:/packs/code.tgz",
  });
  expect(pkg.devDependencies).toEqual({ esbuild: "^0.28.2" });
});

test("release installs latest from npm and does not override with this checkout", () => {
  const pkg = hinoteConsumer(deck, "release", packs, "^4.13.23");
  expect(pkg.overrides).toBeUndefined();
  expect(pkg.dependencies).toEqual({
    katex: "^0.19.1",
    hono: "^4.13.23",
    hinote: "latest",
    "@hinotejs/code": "latest",
  });
});
