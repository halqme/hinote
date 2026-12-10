import { createHash } from "node:crypto";
import { existsSync, realpathSync, statSync } from "node:fs";
import { copyFile, mkdir, readFile } from "node:fs/promises";
import { basename, dirname, extname, join, resolve, sep } from "node:path";

// Where copied external assets live under the output / deck root.
export const ASSETS_DIR = "_hinote/assets";

const inside = (path: string, root: string) =>
  path === root || path.startsWith(`${root}${sep}`);

const throughNodeModules = (path: string) =>
  path.split(sep).includes("node_modules");

// Resolves allowed external asset directories: `document.assets` entries are
// relative to the deck directory, and CLI `--assets` entries are relative to
// the current working directory.
export function resolveAssetRoots(
  deckDir: string,
  documentAssets?: readonly string[],
  cliAssets?: readonly string[],
): string[] {
  const roots = new Set<string>();
  for (const dir of documentAssets ?? []) roots.add(resolve(deckDir, dir));
  for (const dir of cliAssets ?? []) roots.add(resolve(dir));
  return [...roots];
}

// The file a URL path names inside `root`, or null. A symbolic link that leads
// out of `root` is refused, except where a package manager put it: a path
// through node_modules may end in a package stored in another node_modules,
// such as Bun's or pnpm's store at the workspace root.
export function resolveInside(root: string, urlPath: string): string | null {
  let decoded: string;
  try {
    decoded = decodeURIComponent(urlPath);
  } catch {
    return null;
  }
  if (decoded.includes("\0")) return null;
  const relative = decoded.replace(/^[/\\]+/, "");
  if (relative === "") return null;
  const rootReal = realpathSync(root);
  const target = resolve(rootReal, relative);
  if (!inside(target, rootReal)) return null;
  if (!existsSync(target) || !statSync(target).isFile()) return null;
  const real = realpathSync(target);
  if (inside(real, rootReal)) return real;
  const linked =
    throughNodeModules(target.slice(rootReal.length)) &&
    throughNodeModules(real);
  return linked ? real : null;
}

export type ResolvedAsset =
  | { status: "inside"; path: string }
  | { status: "allowed"; path: string; outputPath: string; urlPath: string }
  | { status: "outside" }
  | { status: "missing" };

type NormalizedRoot = {
  // The configured directory path with parent symlinks (e.g. /var -> /private/var)
  // normalized, but preserving a symlink on the directory's own leaf name.
  logical: string;
  // The realpath of the configured directory.
  real: string;
};

function normalizeRoots(allowedRoots: readonly string[]): NormalizedRoot[] {
  const result: NormalizedRoot[] = [];
  for (const dir of allowedRoots) {
    const abs = resolve(dir);
    if (!existsSync(abs)) continue;
    const real = realpathSync(abs);
    const parent = dirname(abs);
    const logical =
      parent === abs ? real : join(realpathSync(parent), basename(abs));
    result.push({ logical, real });
  }
  return result;
}

// Resolves a relative URL path against `deckDir` and any configured external
// asset directories. Distinguishes files inside `deckDir`, files in an allowed
// external root (with a deterministic, collision-free path under `_hinote/assets`),
// paths that escape allowed roots (`outside`), and missing files (`missing`).
export function resolveAsset(
  deckDir: string,
  allowedRoots: readonly string[],
  urlPath: string,
): ResolvedAsset {
  let decoded: string;
  try {
    decoded = decodeURIComponent(urlPath);
  } catch {
    return { status: "missing" };
  }
  if (decoded.includes("\0")) return { status: "missing" };
  const relative = decoded.replace(/^[/\\]+/, "");
  if (relative === "") return { status: "missing" };
  const rootReal = realpathSync(deckDir);
  const target = resolve(rootReal, relative);
  const roots = normalizeRoots(allowedRoots);

  if (inside(target, rootReal)) {
    if (!existsSync(target) || !statSync(target).isFile())
      return { status: "missing" };
    const real = realpathSync(target);
    if (
      inside(real, rootReal) ||
      (throughNodeModules(target.slice(rootReal.length)) &&
        throughNodeModules(real)) ||
      roots.some((root) => inside(real, root.real))
    )
      return { status: "inside", path: real };
    return { status: "outside" };
  }

  if (existsSync(target) && statSync(target).isFile()) {
    const real = realpathSync(target);
    const allowed = roots.some(
      (root) =>
        inside(real, root.real) ||
        (inside(target, root.logical) &&
          throughNodeModules(target) &&
          throughNodeModules(real)),
    );
    if (!allowed) return { status: "outside" };
    const hash = createHash("sha256").update(real).digest("hex").slice(0, 12);
    const name = basename(real);
    return {
      status: "allowed",
      path: real,
      outputPath: `${ASSETS_DIR}/${hash}/${name}`,
      urlPath: `${ASSETS_DIR}/${hash}/${encodeURIComponent(name)}`,
    };
  }

  if (
    roots.some(
      (root) => inside(target, root.logical) || inside(target, root.real),
    )
  )
    return { status: "missing" };
  return { status: "outside" };
}

// The URLs a page loads: src, href, poster, and srcset attributes, and url()
// in <style> and style attributes. Text such as code on a slide is left out,
// since the page shows it but never loads it. `links` keeps <a href>, which
// is somewhere to go rather than a file; `scripts` keeps <script src>.
function loadedUrls(
  html: string,
  { links, scripts }: { links: boolean; scripts: boolean },
): string[] {
  const page = html.replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, (tag) =>
    scripts && /^<script\b[^>]*\ssrc="/i.test(tag)
      ? tag.slice(0, tag.indexOf(">") + 1)
      : "",
  );
  const found: string[] = [];
  for (const [, tag = "", attributes = ""] of page.matchAll(
    /<(\w+)\b([^>]*)>/g,
  )) {
    for (const [, name = "", value = ""] of attributes.matchAll(
      /\s(src|href|poster|srcset)="([^"]*)"/gi,
    )) {
      if (name.toLowerCase() === "srcset")
        for (const candidate of value.split(","))
          found.push(candidate.trim().split(/\s+/)[0] ?? "");
      else if (links || tag.toLowerCase() !== "a") found.push(value);
    }
  }
  const css = [
    ...[...page.matchAll(/<style\b[^>]*>([\s\S]*?)<\/style>/gi)].map(
      (match) => match[1] ?? "",
    ),
    ...[...page.matchAll(/\sstyle="([^"]*)"/gi)].map((match) => match[1] ?? ""),
  ];
  for (const text of css) {
    for (const match of decode(text).matchAll(
      /url\(\s*(['"]?)([^'")]+)\1\s*\)/gi,
    ))
      found.push(match[2] ?? "");
  }
  return found.map((raw) => decode(raw).trim());
}

// Files a page loads from the network. A page built to open without a
// server shows them only while it is online.
export function remoteUrls(html: string): string[] {
  return [
    ...new Set(
      loadedUrls(html, { links: false, scripts: true }).filter((url) =>
        /^(?:https?:)?\/\//i.test(url),
      ),
    ),
  ];
}

function isRelativeUrl(url: string): boolean {
  return Boolean(url) && !/^(?:[a-z][a-z\d+.-]*:|\/|#)/i.test(url);
}

// Relative paths a built page loads, which hinote copies next to it.
export function referencedPaths(html: string): string[] {
  const paths = new Set<string>();
  for (const url of loadedUrls(html, { links: true, scripts: false })) {
    // Only plain relative paths: no scheme, no //host, no root, no fragment.
    if (!isRelativeUrl(url)) continue;
    const path = url.replace(/[?#].*$/, "");
    if (path) paths.add(path);
  }
  return [...paths];
}

// Relative paths referenced via url() in a standalone CSS file.
export function cssReferencedPaths(css: string): string[] {
  const paths = new Set<string>();
  for (const match of css.matchAll(/url\(\s*(['"]?)([^'")]+)\1\s*\)/gi)) {
    const url = (match[2] ?? "").trim();
    if (!isRelativeUrl(url)) continue;
    const path = url.replace(/[?#].*$/, "");
    if (path) paths.add(path);
  }
  return [...paths];
}

export function decode(text: string): string {
  return text
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&");
}

// Rewrites relative asset URLs in HTML attributes (src, href, poster, srcset)
// and inline CSS (<style> and style="") using `urls`. When `keepSuffix` is true,
// query strings and fragments (?v=2, #icon) are preserved on the rewritten URL.
export function rewriteHtmlUrls(
  html: string,
  urls: ReadonlyMap<string, string>,
  { keepSuffix = true }: { keepSuffix?: boolean } = {},
): string {
  if (urls.size === 0) return html;
  const swap = (raw: string): string => {
    const url = decode(raw).trim();
    const match = /^([^?#]*)(.*)$/.exec(url);
    const path = match?.[1] ?? url;
    const replacement = urls.get(path);
    if (replacement === undefined) return raw;
    return keepSuffix ? replacement + (match?.[2] ?? "") : replacement;
  };
  return html
    .replace(
      /(\s(?:src|href|poster)=")([^"]*)(")/gi,
      (_, before: string, url: string, after: string) =>
        before + swap(url) + after,
    )
    .replace(
      /(\ssrcset=")([^"]*)(")/gi,
      (_, before: string, list: string, after: string) =>
        before +
        list
          .split(",")
          .map((candidate) =>
            candidate.replace(
              /^(\s*)(\S+)/,
              (__, space: string, url: string) => space + swap(url),
            ),
          )
          .join(",") +
        after,
    )
    .replace(
      /url\(\s*((?:&quot;|&#39;|['"])?)([^'")&]+)\1\s*\)/gi,
      (whole: string, quote: string, url: string) => {
        const path = decode(url)
          .trim()
          .replace(/[?#].*$/, "");
        return urls.has(path) ? `url(${quote}${swap(url)}${quote})` : whole;
      },
    );
}

// Rewrites relative asset URLs in a standalone CSS stylesheet.
export function rewriteCssUrls(
  css: string,
  urls: ReadonlyMap<string, string>,
): string {
  if (urls.size === 0) return css;
  return css.replace(
    /url\(\s*(['"]?)([^'")]+)\1\s*\)/gi,
    (whole: string, quote: string, raw: string) => {
      const trimmed = raw.trim();
      const match = /^([^?#]*)(.*)$/.exec(trimmed);
      const path = match?.[1] ?? trimmed;
      const replacement = urls.get(path);
      return replacement !== undefined
        ? `url(${quote}${replacement}${match?.[2] ?? ""}${quote})`
        : whole;
    },
  );
}

// Copies the files a built page refers to from the deck directory (keeping
// their relative paths) and from allowed external roots (into `_hinote/assets/`).
// Returns the copied destination paths and the URL rewrite map for external assets.
export async function copyAssets(
  html: string,
  deckDir: string,
  outDir: string,
  allowedRoots: readonly string[] = [],
): Promise<{ copied: string[]; rewrites: Map<string, string> }> {
  const copied: string[] = [];
  const rewrites = new Map<string, string>();
  const seenTargets = new Set<string>();
  for (const path of referencedPaths(html)) {
    const resolved = resolveAsset(deckDir, allowedRoots, path);
    if (resolved.status !== "inside" && resolved.status !== "allowed") continue;
    const target =
      resolved.status === "inside"
        ? resolve(join(outDir, decodeURIComponent(path)))
        : resolve(join(outDir, resolved.outputPath));
    if (resolved.status === "allowed") rewrites.set(path, resolved.urlPath);
    if (seenTargets.has(target)) continue;
    seenTargets.add(target);
    // Building into the deck directory itself: the file is already there.
    if (existsSync(target) && realpathSync(target) === resolved.path) continue;
    await mkdir(dirname(target), { recursive: true });
    await copyFile(resolved.path, target);
    copied.push(target);
  }
  return { copied, rewrites };
}

const TYPES: Record<string, string> = {
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".gif": "image/gif",
  ".webp": "image/webp",
  ".avif": "image/avif",
  ".svg": "image/svg+xml",
  ".ico": "image/x-icon",
  ".mp4": "video/mp4",
  ".webm": "video/webm",
  ".mp3": "audio/mpeg",
  ".wav": "audio/wav",
  ".ogg": "audio/ogg",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
  ".ttf": "font/ttf",
  ".otf": "font/otf",
  ".pdf": "application/pdf",
  ".json": "application/json",
  ".txt": "text/plain",
};

// Puts the files the page loads into the page as data: URLs, so the HTML is
// the whole deck: something to attach or send, at the cost of its size. A
// reference to a file that is not there stays as written.
export async function embedAssets(
  html: string,
  deckDir: string,
  allowedRoots: readonly string[] = [],
): Promise<{ html: string; embedded: string[]; bytes: number }> {
  const urls = new Map<string, string>();
  let bytes = 0;
  for (const path of referencedPaths(html)) {
    const resolved = resolveAsset(deckDir, allowedRoots, path);
    if (resolved.status !== "inside" && resolved.status !== "allowed") continue;
    const data = await readFile(resolved.path);
    bytes += data.length;
    const type =
      TYPES[extname(resolved.path).toLowerCase()] ?? "application/octet-stream";
    urls.set(path, `data:${type};base64,${data.toString("base64")}`);
  }
  return {
    html: rewriteHtmlUrls(html, urls, { keepSuffix: false }),
    embedded: [...urls.keys()],
    bytes,
  };
}
