import type { Role } from "./player.ts";

// A page names the deck root in `<base href>` and links to slides relative to
// it, so the same pages work wherever the deck is: mounted with
// `app.route("/talk", deck)`, or written out by `hinote build` for a static
// host under any path. Links name slides by number, never the root, since
// `/talk/` with its trailing slash is not a route of a deck mounted at `/talk`.
// The built single file keeps the slide in the hash (`#3`), since it is one page.

// The route of a slide, from the deck root.
export function slideRoute(
  role: Role,
  slide: number,
  trailingSlash = false,
): string {
  return `${role === "presenter" ? "/presenter" : ""}/${slide + 1}${trailingSlash ? "/" : ""}`;
}

// The deck root, which answers with the first slide.
export function rootRoute(role: Role, trailingSlash = false): string {
  if (role === "view") return "/";
  return trailingSlash ? "/presenter/" : "/presenter";
}

// The href of a slide, relative to the deck root.
export function slideHref(
  role: Role,
  slide: number,
  trailingSlash = false,
): string {
  return slideRoute(role, slide, trailingSlash).slice(1);
}

// `<base href>` for a page served at `path`, which ends in `route`. Relative
// where it can be, so a page written to a static host under /repo still finds
// its deck root. The root itself without its trailing slash, `/talk`, has no
// directory to be relative to, so it is named in full.
export function baseHref(path: string, route: string): string {
  if (route === "/") return path.endsWith("/") ? "./" : `${path}/`;
  const depth = route.split("/").length - 2;
  return depth === 0 ? "./" : "../".repeat(depth);
}

// The built single file keeps the position in the hash: `#3` is slide 3 with
// no step revealed, `#3.2` is slide 3 with two steps revealed.
export function parseHash(
  hash: string,
): { slide: number; step: number } | undefined {
  const match = /^#(\d+)(?:\.(\d+))?$/.exec(hash);
  if (!match) return undefined;
  return {
    slide: Number(match[1]) - 1,
    step: match[2] === undefined ? 0 : Number(match[2]),
  };
}

export function slideHash(slide: number, step = 0): string {
  return step > 0 ? `#${slide + 1}.${step}` : `#${slide + 1}`;
}

// Served pages keep the slide in the path and the reveal in `?step=`.
export function parseStepQuery(search: string): number {
  const params = new URLSearchParams(
    search.startsWith("?") ? search.slice(1) : search,
  );
  const raw = params.get("step");
  if (raw === null || raw === "") return 0;
  const step = Number(raw);
  return Number.isInteger(step) && step >= 0 ? step : 0;
}

export function withStepQuery(
  pathname: string,
  search: string,
  step: number,
): string {
  const params = new URLSearchParams(
    search.startsWith("?") ? search.slice(1) : search,
  );
  params.delete("step");
  if (step > 0) params.set("step", String(step));
  const query = params.toString();
  return query === "" ? pathname : `${pathname}?${query}`;
}
