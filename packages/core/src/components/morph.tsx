import { raw } from "hono/html";
import { type Child, Fragment, jsx } from "hono/jsx";

import { HinoteError } from "../errors.ts";
import { elementHtml } from "./html.ts";

export type MorphProps = {
  // Letters, digits, "_", or "-". The element with the same name on the next
  // slide or scene is where this one moves to.
  name: string;
  // An element on the previous slide or scene whose box this one leaves, when
  // `name` is not already there. Several may name one source, and the source
  // may move under its own name too.
  from?: string;
  // Leave the box this name last had on this slide, when the previous scene
  // did not have it.
  resume?: boolean;
  // One element: an HTML element or a component that renders one, such as
  // <h2>, <Card>, or <Code>.
  children?: Child;
};

export const MORPH_NAME = /^[\w-]{1,64}$/;

// The first start tag of rendered HTML, up to the end of its name.
const FIRST_TAG = /^(\s*<[a-zA-Z][\w-]*)(?=[\s/>])/;

// HTML elements with no end tag. The hinote CLI's markup check uses this too.
export const voidElements = new Set([
  "area",
  "base",
  "br",
  "col",
  "embed",
  "hr",
  "img",
  "input",
  "link",
  "meta",
  "source",
  "track",
  "wbr",
]);

// Elements whose content is text, which may hold "<" that is not a tag.
const RAW_TEXT = new Set(["script", "style", "textarea", "title"]);

const TOKEN =
  /<!--[\s\S]*?-->|<\/([a-zA-Z][\w-]*)\s*>|<([a-zA-Z][\w-]*)((?:[^>"']|"[^"]*"|'[^']*')*)>|[^<]+|</g;

// How many elements rendered HTML has at its top level, or -1 when it also
// has text there. A component may render several elements as a fragment, so
// counting its JSX children would not tell.
function outerElements(html: string): number {
  let depth = 0;
  let count = 0;
  let rawText: string | undefined;
  for (const [token, close, open, attributes = ""] of html.matchAll(TOKEN)) {
    if (rawText !== undefined) {
      if (close?.toLowerCase() === rawText) rawText = undefined;
      else continue;
    }
    if (token.startsWith("<!--")) continue;
    if (close !== undefined) {
      depth = Math.max(0, depth - 1);
      continue;
    }
    if (open === undefined) {
      if (depth === 0 && token.trim() !== "") return -1;
      continue;
    }
    if (depth === 0) count++;
    const name = open.toLowerCase();
    if (voidElements.has(name) || attributes.trimEnd().endsWith("/")) continue;
    if (RAW_TEXT.has(name)) rawText = name;
    depth++;
  }
  return count;
}

const ATTR = (attributes: string, name: string) =>
  new RegExp(`(?:^|\\s)${name}="([^"]*)"`).exec(attributes)?.[1];

// Names the element it wraps so it moves and resizes into its twin when the
// slide or scene changes: the page pairs elements by `data-hinote-morph`.
// It adds no element of its own, so the wrapped element keeps its place in
// the layout, and a Grid still counts the Card inside it.
export async function Morph(props: MorphProps) {
  if (typeof props.name !== "string" || !MORPH_NAME.test(props.name))
    throw new HinoteError(
      '<Morph name> must be letters, digits, "_", or "-", such as "title".',
    );
  const { from } = props;
  if (from !== undefined && !MORPH_NAME.test(from))
    throw new HinoteError(
      '<Morph from> must be letters, digits, "_", or "-", such as "title".',
    );
  if (from === props.name)
    throw new HinoteError(
      `<Morph from="${props.name}"> is the same name, which already follows the element.`,
      {
        hint: "Drop from, or set resume when the name returns after a scene that did not have it.",
      },
    );
  if (props.resume !== undefined && typeof props.resume !== "boolean")
    throw new HinoteError("<Morph resume> must be true or false.");
  const needsOne = `<Morph name="${props.name}"> needs one element inside, such as <h2> or <Card>.`;
  const html = await elementHtml(jsx(Fragment, {}, props.children), needsOne);
  if (outerElements(html) !== 1) throw new HinoteError(needsOne);
  const extra = [
    `data-hinote-morph="${props.name}"`,
    from !== undefined ? `data-hinote-from="${from}"` : "",
    props.resume ? "data-hinote-resume" : "",
  ]
    .filter(Boolean)
    .join(" ");
  return raw(html.replace(FIRST_TAG, `$1 ${extra}`));
}

// True when rendered HTML contains a step, a `<Play>` count, or a nested
// `<States>`. Text that only mentions the attribute is not one. The walk is
// the same one as below.
export function containsProgression(html: string): boolean {
  let rawText: string | undefined;
  for (const [token, close, open, attributes = ""] of html.matchAll(TOKEN)) {
    if (rawText !== undefined) {
      if (close?.toLowerCase() === rawText) rawText = undefined;
      else continue;
    }
    if (token.startsWith("<!--") || open === undefined) continue;
    if (
      /(?:^|\s)data-hinote-step(?:\s|=|$)/.test(attributes) ||
      /(?:^|\s)data-hinote-play(?:\s|=|$)/.test(attributes) ||
      /(?:^|\s)data-hinote-states(?:=""|="|\s|$)/.test(attributes)
    )
      return true;
    const tag = open.toLowerCase();
    if (voidElements.has(tag) || attributes.trimEnd().endsWith("/")) continue;
    if (RAW_TEXT.has(tag)) rawText = tag;
  }
  return false;
}

// The first name that can be on screen twice, which the page could not pair.
// Scenes of one <States> may share a name, because only one scene is showing.
function repeatedName(
  html: string,
  read: (attributes: string) => string | undefined,
): string | undefined {
  let depth = 0;
  let rawText: string | undefined;
  let nextGroup = 0;
  const stack: { depth: number; group?: number; scene?: Set<string> }[] = [];
  const outside = new Set<string>();
  const scenes: { group: number; names: Set<string> }[] = [];
  for (const [token, close, open, attributes = ""] of html.matchAll(TOKEN)) {
    if (rawText !== undefined) {
      if (close?.toLowerCase() === rawText) rawText = undefined;
      else continue;
    }
    if (token.startsWith("<!--")) continue;
    if (close !== undefined) {
      depth = Math.max(0, depth - 1);
      while (stack.length > 0 && (stack.at(-1)?.depth ?? 0) > depth)
        stack.pop();
      continue;
    }
    if (open === undefined) continue;
    const name = read(attributes);
    const top = stack.at(-1);
    if (name !== undefined) {
      const seen = top?.scene ?? outside;
      if (seen.has(name)) return name;
      seen.add(name);
    }
    const tag = open.toLowerCase();
    if (voidElements.has(tag) || attributes.trimEnd().endsWith("/")) continue;
    if (RAW_TEXT.has(tag)) rawText = tag;
    depth++;
    if (ATTR(attributes, "data-hinote-states") !== undefined)
      stack.push({ depth, group: nextGroup++ });
    else if (ATTR(attributes, "data-hinote-state") !== undefined) {
      const group = top?.group ?? nextGroup++;
      const names = new Set<string>();
      scenes.push({ group, names });
      stack.push({ depth, group, scene: names });
    }
  }
  for (const scene of scenes)
    for (const name of scene.names)
      if (
        outside.has(name) ||
        scenes.some(
          (other) => other.group !== scene.group && other.names.has(name),
        )
      )
        return name;
  return undefined;
}

export function repeatedMorph(html: string): string | undefined {
  return repeatedName(html, (attributes) =>
    ATTR(attributes, "data-hinote-morph"),
  );
}

export function repeatedChrome(html: string): string | undefined {
  return repeatedName(html, (attributes) =>
    ATTR(attributes, "data-hinote-morph") === undefined
      ? ATTR(attributes, "data-hinote-chrome")
      : undefined,
  );
}
