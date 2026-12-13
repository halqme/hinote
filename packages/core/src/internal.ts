// What the hinote CLI reads from a deck beyond the public API: recognizing a
// loaded deck, the theme a slide ends up with, and what its HTML holds. It is
// for hinote, which requires this exact version of @hinotejs/core; nothing here
// is promised to stay between versions.
export { isDeck } from "./deck/deck.ts";
export type { AnyHinote, Canvas, Hinote } from "./deck/deck.ts";
export { presenter } from "./deck/presenter.ts";
export { sync } from "./deck/sync.ts";
export { defaultTheme, mergeTheme } from "./deck/theme.ts";
export { transitionName } from "./deck/transition.ts";
export { stepsIn } from "./components/step.tsx";
export { voidElements } from "./components/morph.tsx";
export { fileImports } from "./components/script.tsx";
export { HinoteError, isHinoteError } from "./errors.ts";
export { isPlainObject } from "./guards.ts";
export { closest } from "./suggest.ts";
