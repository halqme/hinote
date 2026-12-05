import { expect, test } from "bun:test";

import { isHinoteError } from "@hinotejs/core/internal";

import { dedent, fnv1a, PackageError } from "../src/index.ts";

test("fnv1a is stable and differs for different text", () => {
  expect(fnv1a("hinote")).toBe(0x95269e06);
  expect(fnv1a("hinote")).toBe(fnv1a("hinote"));
  expect(fnv1a("a")).not.toBe(fnv1a("b"));
});

test("drops the indentation the surrounding JSX adds", () => {
  expect(
    dedent(`
      if (a) {
        b();
      }
    `),
  ).toBe("if (a) {\n  b();\n}");
  expect(dedent("\tx\n\t\ty")).toBe("x\n  y");
  expect(dedent("")).toBe("");
});

// hinote reports it as its own error, with the package's code and the hint.
test("a PackageError is a HinoteError to hinote", () => {
  const error = new PackageError("<D2> is not valid D2.", "d2", "Fix line 2.");
  expect(isHinoteError(error)).toBe(true);
  expect(error).toMatchObject({
    name: "HinoteError",
    code: "d2",
    hint: "Fix line 2.",
    message: "<D2> is not valid D2.",
  });
});
