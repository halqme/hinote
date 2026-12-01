import { raw } from "hono/html";
import { type Child, Fragment, jsx } from "hono/jsx";

import { HinoteError } from "../errors.ts";
import { elementHtml } from "./html.ts";
import { containsProgression } from "./morph.tsx";

export type StatesProps = {
  // One arrangement per child. The first is showing; each later child is the
  // next key. Only one is on screen, so a <Morph> name may repeat across them.
  children?: Child;
};

function scenesOf(children: Child | undefined): Child[] {
  const scenes: Child[] = [];
  const visit = (child: Child | undefined): void => {
    if (child == null || typeof child === "boolean") return;
    if (typeof child === "string") {
      if (child.trim() !== "") scenes.push(child);
      return;
    }
    if (Array.isArray(child)) {
      for (const item of child) visit(item);
      return;
    }
    scenes.push(child);
  };
  visit(children);
  return scenes;
}

// One slide, several arrangements. A key replaces the scene instead of
// revealing another piece of the same tree, and the elements that share a
// <Morph> name move across that replacement.
export async function States(props: StatesProps) {
  const scenes = scenesOf(props.children);
  if (scenes.length < 2)
    throw new HinoteError("<States> needs at least two scenes.", {
      hint: "Each child is the arrangement for one key. The first is already showing.",
    });
  const rendered: string[] = [];
  for (const [index, scene] of scenes.entries()) {
    const html = await elementHtml(
      jsx(Fragment, {}, scene),
      `Scene ${index + 1} of <States> must be JSX, such as <p> or <>…</>.`,
    );
    if (html.trim() === "")
      throw new HinoteError(`Scene ${index + 1} of <States> is empty.`, {
        hint: "Each child is the arrangement for one key.",
      });
    if (containsProgression(html))
      throw new HinoteError(
        "A <States> scene cannot contain <Step>, <Play>, or <States>.",
        {
          hint: "That key is another scene, a child of the same <States>.",
        },
      );
    rendered.push(html);
  }
  const body = rendered
    .map(
      (html, index) =>
        `<div data-hinote-state="${index}"${index === 0 ? "" : ' class="is-hidden"'}>${html}</div>`,
    )
    .join("");
  // N scenes take N-1 keys. The range is numbered with the slide's other steps.
  return raw(
    `<div data-hinote-states="" data-hinote-scenes="auto:${rendered.length - 1}">${body}</div>`,
  );
}
