// hinote's reports as Hono signals, for a client module that renders with
// hono/jsx/dom: a component that reads `.value` renders again when it changes.
// The signal is made here, by the deck's own hono, not by the page runtime: a
// signal tracks reads only within the hono copy that made it.

import type { HinoteClient, Observed, Position } from "@hinotejs/types";
import type { Child } from "hono/jsx";
import { Fragment, jsx, render } from "hono/jsx/dom";
import { type ReadonlySignal, type Signal, signal } from "hono/jsx/signal";

// The deck's position, kept for as long as the page lives. Call it once, in
// the client module's setup, not in a component or in mount.
export function positionSignal(hinote: HinoteClient): ReadonlySignal<Position> {
  const position = signal(hinote.position);
  hinote.on("position", (next) => {
    position.value = next;
  });
  return position;
}

// What hinote.observe reports about `element`. Like observe, it stops by
// itself once the element's slide leaves the page, so call it in mount.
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

// Renders `node` into `element` with hono/jsx/dom, and returns a function
// that unmounts it. Return that from mount's setup: a slide that leaves the
// page is only detached, and a component still on a signal made in setup
// would otherwise keep rendering.
export function renderInto(node: Child, element: HTMLElement): () => void {
  const shown = signal(true);
  const Root = () => jsx(Fragment, null, shown.value ? node : null);
  render(jsx(Root, {}), element);
  return () => {
    shown.value = false;
  };
}
