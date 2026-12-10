import { existsSync, realpathSync } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";

import { isPlainObject } from "@hinotejs/core/internal";

import { embedAssets, readAssets } from "./build/assets.ts";
import {
  checkDeck,
  type CheckProblem,
  type CheckResult,
  type CheckWarning,
  inspectLoadedDeck,
  renderHint,
} from "./build/check.ts";
import { deckPath, loadDeckFile } from "./build/load.ts";
import { renderSingle } from "./build/scripts.ts";
import { type BuildFile, buildSite } from "./build/site.ts";
import { HinoteError, isHinoteError } from "./errors.ts";

export { HinoteError, isHinoteError } from "./errors.ts";
export type { CheckProblem, CheckResult, CheckWarning } from "./build/check.ts";
export type { BuildFile } from "./build/site.ts";

export type BuildOptions = {
  /**
   * Directory to write the built files into. When omitted, files are returned
   * in memory without writing to disk.
   */
  outDir?: string;
  /**
   * Include presenter pages (`presenter.html`, `presenter/2.html`, ...). When
   * omitted, follows `HINOTE_PRESENTER=1` in the environment.
   */
  presenter?: boolean;
  /**
   * Build one HTML file (`index.html`) that opens without a server, with the
   * files the slides refer to alongside it.
   */
  single?: boolean;
  /**
   * With `single: true`, embed referenced files into `index.html` as `data:`
   * URLs so the output is a single file.
   */
  embed?: boolean;
};

export type BuildResult = {
  /** Resolved path to the deck file. */
  file: string;
  /** Resolved output directory, present when `outDir` was provided. */
  outDir?: string;
  /** Generated pages, runtime assets, bundled scripts, and referenced files. */
  files: BuildFile[];
  /** Problems reported for the deck, in the same shape as `check()`. */
  problems: CheckProblem[];
  /** Warnings reported for the deck, in the same shape as `check()`. */
  warnings: CheckWarning[];
};

const BUILD_OPTION_KEYS = new Set(["outDir", "presenter", "single", "embed"]);

function parseBuildOptions(options: unknown): BuildOptions {
  if (!isPlainObject(options))
    throw new HinoteError("build() options must be an object.", {
      code: "build-option",
      hint: 'Pass an options object, such as build("deck.tsx", { outDir: "dist" }).',
    });
  for (const key of Object.keys(options))
    if (!BUILD_OPTION_KEYS.has(key))
      throw new HinoteError(`Unknown build option "${key}".`, {
        code: "build-option",
        hint: `build() accepts: ${[...BUILD_OPTION_KEYS].join(", ")}.`,
      });
  const { outDir, presenter, single, embed } = options;
  if (outDir !== undefined && (typeof outDir !== "string" || outDir === ""))
    throw new HinoteError('build option "outDir" must be a non-empty string.', {
      code: "build-option",
    });
  if (presenter !== undefined && typeof presenter !== "boolean")
    throw new HinoteError('build option "presenter" must be true or false.', {
      code: "build-option",
    });
  if (single !== undefined && typeof single !== "boolean")
    throw new HinoteError('build option "single" must be true or false.', {
      code: "build-option",
    });
  if (embed !== undefined && typeof embed !== "boolean")
    throw new HinoteError('build option "embed" must be true or false.', {
      code: "build-option",
    });
  if (embed && !single)
    throw new HinoteError(
      'build option "embed" puts assets into one HTML file, which requires single: true.',
      {
        code: "build-option",
        hint: "Pass { single: true, embed: true }.",
      },
    );
  if (presenter && single)
    throw new HinoteError(
      'build option "presenter" is not supported with single: true.',
      {
        code: "build-option",
        hint: "Remove presenter: true, or build without single: true.",
      },
    );
  return { outDir, presenter, single, embed };
}

function asHinoteError(error: unknown, fallbackCode = "render"): HinoteError {
  if (error instanceof HinoteError) return error;
  if (isHinoteError(error))
    return new HinoteError(error.message, {
      code: error.code,
      hint: error.hint,
    });
  const message = error instanceof Error ? error.message : String(error);
  return new HinoteError(message, {
    code: fallbackCode,
    hint: renderHint(message),
  });
}

async function writeBuildFiles(
  outDir: string,
  files: readonly BuildFile[],
  assetSources: ReadonlyMap<string, string>,
): Promise<void> {
  for (const file of files) {
    const target = resolve(join(outDir, file.path));
    const source = assetSources.get(file.path);
    // Building into the deck directory itself: the source asset is already there.
    if (source && existsSync(target) && realpathSync(target) === source)
      continue;
    await mkdir(dirname(target), { recursive: true });
    await writeFile(target, file.content);
  }
}

/**
 * Build a hinote deck programmatically.
 *
 * When `options.outDir` is provided, writes all generated files to disk. When
 * omitted, returns every generated file in memory without writing to disk.
 * Throws `HinoteError` on invalid options or deck/render/bundle errors.
 */
export async function build(
  deck: string,
  options: BuildOptions = {},
): Promise<BuildResult> {
  if (typeof deck !== "string" || deck.trim() === "")
    throw new HinoteError(
      "build() requires a path to a deck file or directory.",
      {
        code: "build-option",
        hint: 'Pass the deck path, such as build("deck.tsx").',
      },
    );
  const parsed = parseBuildOptions(options);
  const file = deckPath(deck);
  const deckDir = dirname(file);
  const loaded = await loadDeckFile(file);

  let files: BuildFile[];
  let assetSources: ReadonlyMap<string, string>;
  try {
    if (parsed.single) {
      const html = await renderSingle(loaded);
      if (parsed.embed) {
        const embedded = await embedAssets(html, deckDir);
        files = [{ path: "index.html", content: embedded.html }];
        assetSources = new Map();
      } else {
        const assets = await readAssets(html, deckDir);
        assetSources = new Map(assets.map((a) => [a.path, a.source]));
        files = [
          { path: "index.html", content: html },
          ...assets.map(({ path, content }) => ({ path, content })),
        ].sort((a, b) => a.path.localeCompare(b.path, "en", { numeric: true }));
      }
    } else {
      const site = await buildSite(loaded, deckDir, {
        presenter: parsed.presenter,
      });
      files = site.files;
      assetSources = site.assetSources;
    }
  } catch (error) {
    throw asHinoteError(error);
  }

  const { problems, warnings } = await inspectLoadedDeck(loaded, file, {
    bundleScripts: false,
  });

  const outDir =
    parsed.outDir === undefined ? undefined : resolve(parsed.outDir);
  if (outDir !== undefined) await writeBuildFiles(outDir, files, assetSources);

  return {
    file,
    ...(outDir !== undefined ? { outDir } : {}),
    files,
    problems,
    warnings,
  };
}

/**
 * Check a hinote deck programmatically, returning the same problems and
 * warnings as `hinote check`.
 */
export async function check(deck = "deck.tsx"): Promise<CheckResult> {
  if (typeof deck !== "string" || deck.trim() === "")
    throw new HinoteError(
      "check() requires a path to a deck file or directory.",
      {
        code: "build-option",
        hint: 'Pass the deck path, such as check("deck.tsx").',
      },
    );
  return checkDeck(deck);
}
