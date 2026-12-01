import { type Child, type JSX, jsx } from "hono/jsx";

import { HinoteError } from "../errors.ts";

// An HTML element's name.
export type Tag = Extract<keyof JSX.IntrinsicElements, string>;

// How a step comes in: it fades, and with a direction it also moves that way
// into place, or with "zoom" it grows into place.
export type StepEffect = "fade" | "up" | "down" | "left" | "right" | "zoom";

const EFFECTS: readonly StepEffect[] = [
  "fade",
  "up",
  "down",
  "left",
  "right",
  "zoom",
];

export type StepProps = {
  // 1-based step that reveals this element. Without it, steps count up in document order.
  at?: number;
  // "fade" by default. Refused when `space` is false: there is no box to move.
  effect?: StepEffect;
  // True (the default) keeps the box while the step is hidden. False gives it
  // back, and a <Morph> still on the slide moves into the new layout.
  space?: boolean;
  // Element to render, such as "li" inside a list. Defaults to "div".
  as?: Tag;
  class?: string;
  children?: Child;
};

// Components may be async, so a step cannot know its place while it renders.
// It writes `auto`, and `numberSteps` numbers the finished slide in document
// order. An element that reserves steps for itself writes
// `data-hinote-play="auto:N"` and gets the next N, as `data-hinote-play="from-to"`.
// `<States>` reserves the same way on `data-hinote-scenes`, not `data-hinote-play`,
// so `hinote.observe` does not treat a scene as its own step counter.
const AUTO = "auto";

const STEPS = / data-hinote-(scenes|play|step)="(auto|\d+|auto:\d+)"/g;

export function numberSteps(html: string): string {
  let next = 1;
  return html.replace(STEPS, (whole, kind: string, value: string) => {
    if (kind === "step") {
      const at = value === AUTO ? next : Number(value);
      next = Math.max(next, at + 1);
      return ` data-hinote-step="${at}"`;
    }
    const count = Number(value.slice(AUTO.length + 1));
    if (!(count >= 1)) return whole;
    const from = next;
    next += count;
    return ` data-hinote-${kind}="${from}-${next - 1}"`;
  });
}

// Every step a finished slide uses, reserved ranges included.
export function stepsIn(html: string): Set<number> {
  const steps = new Set<number>();
  for (const [, at] of html.matchAll(/ data-hinote-step="(\d+)"/g))
    steps.add(Number(at));
  for (const [, from, to] of html.matchAll(
    / data-hinote-(?:play|scenes)="(\d+)-(\d+)"/g,
  ))
    for (let at = Number(from); at <= Number(to); at++) steps.add(at);
  return steps;
}

const TAG = /^[a-z][a-z0-9-]*$/;

export function Step(props: StepProps) {
  const { at } = props;
  if (at !== undefined && (!Number.isInteger(at) || at < 1))
    throw new HinoteError("<Step at> must be a positive integer.");
  const tag = props.as ?? "div";
  if (!TAG.test(tag))
    throw new HinoteError(`<Step as="${tag}"> must be a lowercase tag name.`);
  const { effect, space } = props;
  if (effect !== undefined && !EFFECTS.includes(effect))
    throw new HinoteError(
      `<Step effect> must be one of ${EFFECTS.map((name) => `"${name}"`).join(", ")}.`,
    );
  if (space !== undefined && typeof space !== "boolean")
    throw new HinoteError("<Step space> must be true or false.");
  if (space === false && effect !== undefined)
    throw new HinoteError("<Step effect> needs the step to keep its space.", {
      hint: "Drop effect, or leave space off. Name what should move with <Morph>.",
    });
  return jsx(
    tag,
    {
      "data-hinote-step": at === undefined ? AUTO : String(at),
      "data-hinote-effect": effect === "fade" ? undefined : effect,
      "data-hinote-space": space === false ? "drop" : undefined,
      class: props.class,
    },
    props.children,
  );
}

export type PlayProps = {
  // How many steps the element takes, numbered with the slide's other steps
  // in document order. Its script reads its own step with hinote.observe.
  count: number;
  // Element to render. Defaults to "div".
  as?: Tag;
  class?: string;
  children?: Child;
};

// Reserves steps for code in the page to play, such as a chart that changes
// at each one. Nothing inside is hidden: the script decides what a step does.
export function Play(props: PlayProps) {
  const { count } = props;
  if (!Number.isInteger(count) || count < 1)
    throw new HinoteError("<Play count> must be a positive integer.");
  const tag = props.as ?? "div";
  if (!TAG.test(tag))
    throw new HinoteError(`<Play as="${tag}"> must be a lowercase tag name.`);
  return jsx(
    tag,
    { "data-hinote-play": `${AUTO}:${count}`, class: props.class },
    props.children,
  );
}
