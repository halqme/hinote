import type { HinoteClient, Observed, Position } from "@hinotejs/types";
import type { Child } from "hono/jsx";
import { Fragment, jsx, render } from "hono/jsx/dom";
import { type ReadonlySignal, type Signal, signal } from "hono/jsx/signal";

const positions = new WeakMap<HinoteClient, ReadonlySignal<Position>>();

export function positionSignal(hinote: HinoteClient): ReadonlySignal<Position> {
  const cached = positions.get(hinote);
  if (cached) return cached;
  const position = signal(hinote.position);
  hinote.on("position", (next) => {
    position.value = next;
  });
  positions.set(hinote, position);
  return position;
}

export function observeSignal(
  hinote: HinoteClient,
  element: Element,
): ReadonlySignal<Observed> {
  let state: Signal<Observed> | undefined;
  hinote.observe(element, (next) => {
    if (state) state.value = next;
    else state = signal(next);
  });
  if (!state) throw new Error("hinote.observe did not report at once.");
  return state;
}

export function renderInto(node: Child, element: HTMLElement): () => void {
  const shown = signal(true);
  const Root = () => jsx(Fragment, null, shown.value ? node : null);
  render(jsx(Root, {}), element);
  return () => {
    shown.value = false;
  };
}
