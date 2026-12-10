import { existsSync, statSync } from "node:fs";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";

import { type AnyHinote, isDeck, isPlainObject } from "@hinotejs/core/internal";
import type { Plugin } from "rolldown";

import { HinoteError, isHinoteError } from "../errors.ts";
import { child, identifier, type Node, parseProgram, walk } from "./ast.ts";
import { bundle } from "./runtime.ts";

// Bundle the deck so hinote and hono resolve from this package. The bundle is a
// second copy of hinote, so the deck is recognized by shape, not by class.
// A fresh bundle per call also makes each reload see the edited files.
// The bundle runs from a temporary file, so `import.meta.url`, `import.meta.resolve`,
// and friends would point there. In every bundled file they are fixed to that file's
// real path first, so `new URL("./data.json", import.meta.url)`,
// `createRequire(import.meta.url)`, and `import.meta.resolve(...)` still resolve from
// the original source file, in the author's files and in packages that load a worker
// or WebAssembly from next to themselves. Only code is rewritten: the same words in a
// string, a comment, or a slide's text stay as written.
const META_KEYS = new Set([
  "url",
  "dir",
  "dirname",
  "path",
  "filename",
  "file",
]);

const RESOLVE_ID = "hinote:import-meta-resolve";
const RESOLVE_VIRTUAL_ID = `\0${RESOLVE_ID}`;
const RESOLVE_HELPER = `import { createRequire } from "node:module";
import { pathToFileURL } from "node:url";

function isRelative(specifier) {
  return (
    specifier === "." ||
    specifier === ".." ||
    specifier.startsWith("./") ||
    specifier.startsWith("../") ||
    specifier.startsWith("/")
  );
}

export function resolve(base) {
  return (specifier, parent) => {
    const spec = String(specifier);
    const from = parent ?? base;
    if (typeof Bun !== "undefined")
      return import.meta.resolve(spec, String(from));
    if (isRelative(spec)) return new URL(spec, from).href;
    try {
      return import.meta.resolve(spec);
    } catch (error) {
      try {
        return pathToFileURL(createRequire(from).resolve(spec)).href;
      } catch {
        throw error;
      }
    }
  };
}
`;

export function fixImportMeta(
  source: string,
  values: Record<string, string>,
  jsx: boolean,
): string {
  const program = parseProgram(source, jsx);
  if (!program) return source;
  const found: Node[] = [];
  walk(program, (node) => {
    const meta = child(node, "object");
    const key = identifier(child(node, "property"));
    if (
      node.type === "MemberExpression" &&
      !node.computed &&
      meta?.type === "MetaProperty" &&
      identifier(child(meta, "meta")) === "import" &&
      key !== undefined &&
      (META_KEYS.has(key) || (key === "resolve" && values.url !== undefined))
    )
      found.push(node);
    return true;
  });
  if (found.length === 0) return source;
  let result = "";
  let from = 0;
  let usesResolve = false;
  for (const node of found.sort((a, b) => a.start - b.start)) {
    const key = identifier(child(node, "property")) ?? "";
    let replacement: string;
    if (key === "resolve") {
      usesResolve = true;
      replacement = `__hinoteResolve(${JSON.stringify(values.url)})`;
    } else {
      replacement = JSON.stringify(values[key]);
    }
    result += source.slice(from, node.start) + replacement;
    from = node.end;
  }
  result += source.slice(from);
  if (usesResolve)
    result += `\nimport { resolve as __hinoteResolve } from ${JSON.stringify(RESOLVE_ID)};\n`;
  return result;
}

const sourceMeta: Plugin = {
  name: "hinote-source-meta",
  resolveId(id) {
    if (id === RESOLVE_ID) return RESOLVE_VIRTUAL_ID;
    return null;
  },
  load(id) {
    if (id === RESOLVE_VIRTUAL_ID) return RESOLVE_HELPER;
    return null;
  },
  transform: {
    filter: { id: /\.[cm]?[jt]sx?$/, code: "import.meta" },
    handler(code, path) {
      const values: Record<string, string> = {
        url: pathToFileURL(path).href,
        dir: dirname(path),
        dirname: dirname(path),
        path,
        filename: path,
        file: basename(path),
      };
      return fixImportMeta(code, values, path.endsWith("x"));
    },
  },
};

// Walk up from the deck directory to find its nearest node_modules so the
// temporary bundle runs inside the project's resolution tree when writable.
function findNodeModules(from: string): string | undefined {
  let current = from;
  for (;;) {
    const candidate = join(current, "node_modules");
    try {
      if (statSync(candidate).isDirectory()) return candidate;
    } catch {
      // Keep walking up.
    }
    const parent = dirname(current);
    if (parent === current) return undefined;
    current = parent;
  }
}

async function createTempDir(deckFile: string): Promise<string> {
  const nodeModules = findNodeModules(dirname(deckFile));
  if (nodeModules) {
    const cache = join(nodeModules, ".cache", "hinote");
    try {
      await mkdir(cache, { recursive: true });
      return await mkdtemp(join(cache, "deck-"));
    } catch {
      // Fall back to tmpdir() when the project directory is not writable.
    }
  }
  return mkdtemp(join(tmpdir(), "hinote-deck-"));
}

// A directory stands for the deck.tsx in it.
export function deckPath(file = "deck.tsx"): string {
  const absolute = resolve(file);
  return existsSync(absolute) && statSync(absolute).isDirectory()
    ? join(absolute, "deck.tsx")
    : absolute;
}

export async function loadDeckFile(file: string): Promise<AnyHinote> {
  const absolute = deckPath(file);
  if (!existsSync(absolute))
    throw new HinoteError(`Could not load ${absolute}: file does not exist.`, {
      code: "deck-not-found",
      hint: "Pass the deck file (hinote check talk/deck.tsx), or create one with hinote init.",
    });
  let code: string;
  try {
    code = await bundle(absolute, [sourceMeta]);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    throw new HinoteError(`Could not load ${absolute}: ${message}`, {
      code: "deck-load",
    });
  }
  const dir = await createTempDir(absolute);
  const outfile = join(dir, "deck.mjs");
  try {
    await writeFile(outfile, code);
    const loaded: unknown = await import(pathToFileURL(outfile).href);
    const deck = isPlainObject(loaded) ? loaded.default : undefined;
    if (!isDeck(deck))
      throw new HinoteError(
        `Could not load ${absolute}: the default export must be a Hinote.`,
        {
          code: "deck-export",
          hint: "Build the deck with const app = new Hinote() and end deck.tsx with: export default app",
        },
      );
    return deck;
  } catch (error) {
    if (isHinoteError(error)) throw error;
    const message = error instanceof Error ? error.message : String(error);
    throw new HinoteError(`Could not load ${absolute}: ${message}`, {
      code: "deck-load",
    });
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}
