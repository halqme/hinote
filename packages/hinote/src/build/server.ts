import { readFile } from "node:fs/promises";

import { Hono } from "hono";
import { getMimeType } from "hono/utils/mime";

import {
  ASSETS_DIR,
  cssReferencedPaths,
  referencedPaths,
  resolveAsset,
  resolveInside,
  rewriteCssUrls,
  rewriteHtmlUrls,
} from "./assets.ts";

export { resolveInside };

export type FetchApp = {
  fetch(request: Request): Response | Promise<Response>;
};

// `hinote dev` serves the current deck and falls back to files next to deck.tsx,
// such as images, plus any configured external asset roots. `current` and
// `allowedRoots` are read per request so a reload swaps the deck in place.
export function createDevApp(
  current: () => FetchApp,
  rootDir: string,
  allowedRoots: readonly string[] | (() => readonly string[]) = [],
) {
  const app = new Hono();
  // Maps `<hash>/<basename>` (under `/_hinote/assets/`) back to the original
  // relative reference, so each request re-validates against current roots.
  const externalRefs = new Map<string, string>();
  const currentRoots = () =>
    typeof allowedRoots === "function" ? allowedRoots() : allowedRoots;

  app.all("*", async (c) => {
    const roots = currentRoots();
    const prefix = `/${ASSETS_DIR}/`;

    if (c.req.method === "GET" && c.req.path.startsWith(prefix)) {
      let key: string;
      try {
        key = decodeURIComponent(c.req.path.slice(prefix.length));
      } catch {
        return c.notFound();
      }
      const ref = externalRefs.get(key);
      if (!ref) return c.notFound();
      const resolved = resolveAsset(rootDir, roots, ref);
      if (resolved.status !== "allowed") return c.notFound();
      return c.body(new Uint8Array(await readFile(resolved.path)), 200, {
        "content-type":
          getMimeType(resolved.path) ?? "application/octet-stream",
      });
    }

    const response = await current().fetch(c.req.raw);

    if (response.status === 200 && c.req.method === "GET" && roots.length > 0) {
      const contentType = response.headers.get("content-type") ?? "";
      if (contentType.includes("text/html")) {
        const html = await response.text();
        const rewrites = new Map<string, string>();
        for (const path of referencedPaths(html)) {
          const resolved = resolveAsset(rootDir, roots, path);
          if (resolved.status !== "allowed") continue;
          rewrites.set(path, resolved.urlPath);
          externalRefs.set(
            resolved.outputPath.slice(ASSETS_DIR.length + 1),
            path,
          );
        }
        const headers = new Headers(response.headers);
        headers.delete("content-length");
        return new Response(
          rewriteHtmlUrls(html, rewrites, { keepSuffix: true }),
          { status: response.status, headers },
        );
      }
      if (contentType.includes("text/css")) {
        const css = await response.text();
        const cssRewrites = new Map<string, string>();
        const inHinoteDir = c.req.path.startsWith("/_hinote/");
        for (const path of cssReferencedPaths(css)) {
          const resolved = resolveAsset(rootDir, roots, path);
          if (resolved.status !== "allowed") continue;
          cssRewrites.set(
            path,
            inHinoteDir
              ? resolved.urlPath.slice("_hinote/".length)
              : resolved.urlPath,
          );
          externalRefs.set(
            resolved.outputPath.slice(ASSETS_DIR.length + 1),
            path,
          );
        }
        const headers = new Headers(response.headers);
        headers.delete("content-length");
        return new Response(rewriteCssUrls(css, cssRewrites), {
          status: response.status,
          headers,
        });
      }
    }

    if (response.status !== 404 || c.req.method !== "GET") return response;
    // c.req.path decodes like decodeURI: %25 and reserved characters such as
    // %23 stay encoded, so resolveAsset's own decoding still decodes once.
    const resolved = resolveAsset(rootDir, roots, c.req.path);
    if (resolved.status !== "inside" && resolved.status !== "allowed")
      return response;
    // A type Hono does not know is a download.
    return c.body(new Uint8Array(await readFile(resolved.path)), 200, {
      "content-type": getMimeType(resolved.path) ?? "application/octet-stream",
    });
  });
  return app;
}
