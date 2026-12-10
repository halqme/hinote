import { existsSync } from "node:fs";
import { dirname } from "node:path";

import {
  type AnyHinote,
  defaultTheme,
  mergeTheme,
  stepsIn,
  transitionName,
  voidElements,
} from "@hinotejs/core/internal";

import {
  type ContrastWarning,
  contrastWarningsForTheme,
  markupContrastWarnings,
} from "../cli/contrast.ts";
import { conventionProblems } from "../cli/conventions.ts";
import { isHinoteError } from "../errors.ts";
import {
  decode,
  referencedPaths,
  remoteUrls,
  resolveAsset,
  resolveAssetRoots,
} from "./assets.ts";
import { deckPath, loadDeckFile } from "./load.ts";
import { bundleScripts } from "./scripts.ts";

export type MarkupWarning = { code: string; message: string; hint: string };

export type CheckProblem = {
  code: string;
  message: string;
  slides?: number[];
  hint?: string;
};

export type CheckWarning = {
  code: string;
  message: string;
  slides: number[];
  hint: string;
};

export type CheckResult = {
  ok: boolean;
  file: string;
  slides: number;
  problems: CheckProblem[];
  warnings: CheckWarning[];
};

export type SlideInfo = {
  number: number;
  id?: string;
  sections?: string[];
  title?: string;
  notes?: string;
  steps: number;
  class?: string;
  transition?: string;
  files: string[];
  remote?: string[];
  error?: string;
  errorCode?: string;
  errorHint?: string;
  warnings?: MarkupWarning[];
};

export function markupWarnings(html: string): MarkupWarning[] {
  const stack: string[] = [];
  let found = false;
  for (const [, close, name = "", attributes = "", self] of html.matchAll(
    /<(\/?)([a-z][a-z0-9-]*)\b([^>]*?)(\/?)>/g,
  )) {
    if (close) {
      const at = stack.lastIndexOf(name);
      if (at >= 0) stack.length = at;
      continue;
    }
    const parent = stack.at(-1);
    if (
      (parent === "ul" || parent === "ol") &&
      name !== "li" &&
      /\sdata-hinote-step=/.test(attributes)
    )
      found = true;
    if (!self && !voidElements.has(name)) stack.push(name);
  }
  return found
    ? [
        {
          code: "step-in-list",
          message:
            "A <Step> inside a list renders as a <div>, which a list cannot hold.",
          hint: 'Write <Step as="li"> for a list item.',
        },
      ]
    : [];
}

export function renderHint(message: string): string | undefined {
  if (message.includes("hinote is not defined"))
    return "hinote exists only in the page. Use the one a client module gets, clientModule(import.meta.url, (hinote) => { ... }). See: hinote skills get core --ref client";
  if (/Invalid URL/.test(message))
    return 'new URL() with a relative path needs a base: new URL("./data.json", import.meta.url).';
  return undefined;
}

function firstHeading(html: string): string | undefined {
  const match = /<h([1-6])\b[^>]*>([\s\S]*?)<\/h\1>/i.exec(html);
  const text = decode((match?.[2] ?? "").replace(/<[^>]*>/g, ""))
    .replace(/\s+/g, " ")
    .trim();
  return text || undefined;
}

export async function describeSlides(deck: AnyHinote): Promise<SlideInfo[]> {
  const rendered = await deck.renderEach();
  return deck.slides.map((slide, index) => {
    const result = rendered[index] ?? { error: "not rendered" };
    const transition = slide.options.transition ?? deck.config.transition;
    const info: SlideInfo = {
      number: index + 1,
      ...(slide.options.id ? { id: slide.options.id } : {}),
      ...(slide.sections?.length ? { sections: [...slide.sections] } : {}),
      title: slide.options.title,
      notes: slide.options.notes,
      steps: 0,
      class: slide.options.class,
      transition: transition && transitionName(transition),
      files: [],
    };
    if ("error" in result) {
      const error = result.error;
      info.error = error instanceof Error ? error.message : String(error);
      if (isHinoteError(error)) {
        if (error.code !== "error") info.errorCode = error.code;
        if (error.hint) info.errorHint = error.hint;
      }
      return info;
    }
    const body = result.html.slice(result.html.indexOf('<div id="deck"'));
    info.title ??= firstHeading(body);
    info.steps = stepsIn(body).size;
    const theme = mergeTheme(
      mergeTheme(defaultTheme, deck.config.theme),
      slide.options.theme,
    );
    const warnings = [
      ...markupWarnings(body),
      ...markupContrastWarnings(body, theme),
    ];
    if (warnings.length > 0) info.warnings = warnings;
    info.files = pathsNotServedByDeck(deck, result.html);
    const remote = remoteUrls(result.html);
    if (remote.length > 0) info.remote = remote;
    return info;
  });
}

export function pathsNotServedByDeck(deck: AnyHinote, html: string): string[] {
  const routes = new Set(
    deck.routes
      .filter((route) => route.method === "GET" || route.method === "ALL")
      .map((route) => route.path),
  );
  return referencedPaths(html).filter(
    (path) => !routes.has(new URL(path, "http://deck/").pathname),
  );
}

function themeContrastWarnings(deck: AnyHinote): ContrastWarning[] {
  const base = mergeTheme(defaultTheme, deck.config.theme);
  const groups = new Map<string, ContrastWarning>();
  for (let i = 0; i < deck.slides.length; i++) {
    const theme = mergeTheme(base, deck.slides[i]!.options.theme);
    const number = i + 1;
    for (const warning of contrastWarningsForTheme(theme)) {
      const key = `${warning.message}\0${warning.hint}`;
      const existing = groups.get(key);
      if (existing) existing.slides.push(number);
      else groups.set(key, { ...warning, slides: [number] });
    }
  }
  return [...groups.values()];
}

function slidesBy(
  slides: SlideInfo[],
  keys: (slide: SlideInfo) => string[],
): Map<string, number[]> {
  const found = new Map<string, number[]>();
  for (const slide of slides)
    for (const key of keys(slide))
      found.set(key, [...(found.get(key) ?? []), slide.number]);
  return found;
}

export async function inspectLoadedDeck(
  deck: AnyHinote,
  file: string,
  options: {
    bundleScripts?: boolean;
    includeConventions?: boolean;
    assets?: readonly string[];
  } = {},
): Promise<{
  slides: number;
  problems: CheckProblem[];
  warnings: CheckWarning[];
}> {
  const problems: CheckProblem[] = [];
  const warnings: CheckWarning[] = [];
  const slides = await describeSlides(deck);
  const markup = new Map<
    string,
    { warning: MarkupWarning; slides: number[] }
  >();
  for (const slide of slides)
    for (const warning of slide.warnings ?? []) {
      const key = `${warning.code}\0${warning.message}`;
      const seen = markup.get(key) ?? { warning, slides: [] };
      seen.slides.push(slide.number);
      markup.set(key, seen);
    }
  for (const { warning, slides: numbers } of markup.values())
    warnings.push({ ...warning, slides: numbers });
  for (const [url, numbers] of slidesBy(slides, (s) => s.remote ?? []))
    warnings.push({
      code: "remote-file",
      message: `"${url}" is loaded from the network, so the built page shows it only while online.`,
      slides: numbers,
      hint: "Save the file next to the deck and load it by a relative path; hinote build copies it, and build --embed puts it in the HTML.",
    });
  for (const slide of slides)
    if (slide.error)
      problems.push({
        code: slide.errorCode ?? "render",
        message: slide.error,
        slides: [slide.number],
        hint: slide.errorHint ?? renderHint(slide.error),
      });
  const deckDir = dirname(file);
  const allowedRoots = resolveAssetRoots(
    deckDir,
    deck.config.document?.assets,
    options.assets,
  );
  for (const [path, numbers] of slidesBy(slides, (s) => s.files)) {
    const resolved = resolveAsset(deckDir, allowedRoots, path);
    if (resolved.status === "outside")
      problems.push({
        code: "outside-asset",
        message: `"${path}" is outside ${deckDir} and not in any allowed asset directory.`,
        slides: numbers.length === slides.length ? undefined : numbers,
        hint: 'Add its directory to document.assets in new Hinote({ document: { assets: ["..."] } }), or pass --assets <dir>.',
      });
    else if (resolved.status === "missing")
      problems.push({
        code: "missing-file",
        message: `"${path}" is not in ${deckDir}.`,
        slides: numbers.length === slides.length ? undefined : numbers,
        hint: "Paths are relative to the deck file, and must stay inside its directory or document.assets.",
      });
  }
  if (
    options.bundleScripts !== false &&
    problems.every((p) => p.code !== "render")
  )
    await bundleScripts(await deck.render()).catch((error) => {
      if (!isHinoteError(error)) throw error;
      problems.push({ code: "script", message: error.message });
    });
  for (const warning of themeContrastWarnings(deck)) warnings.push(warning);
  if (options.includeConventions !== false && existsSync(file))
    for (const problem of conventionProblems(file)) problems.push(problem);
  return { slides: slides.length, problems, warnings };
}

export async function checkDeck(
  deckFile?: string,
  options: { assets?: readonly string[] } = {},
): Promise<CheckResult> {
  const file = deckPath(deckFile);
  let problems: CheckProblem[] = [];
  let warnings: CheckWarning[] = [];
  let count = 0;
  try {
    const deck = await loadDeckFile(file);
    const inspected = await inspectLoadedDeck(deck, file, {
      includeConventions: false,
      assets: options.assets,
    });
    count = inspected.slides;
    problems = inspected.problems;
    warnings = inspected.warnings;
  } catch (error) {
    if (!isHinoteError(error)) throw error;
    problems.push({
      code: error.code,
      message: error.message,
      hint: error.hint,
    });
  }
  if (existsSync(file))
    for (const problem of conventionProblems(file)) problems.push(problem);
  return {
    ok: problems.length === 0,
    file,
    slides: count,
    problems,
    warnings,
  };
}
