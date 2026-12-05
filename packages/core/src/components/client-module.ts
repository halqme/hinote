// A client module: code for the page, in a file that the slide imports with
// a relative path, as any module, and puts on the page with
// <Script module={…} />. The server only reads its URL; the page imports
// the file through the deck's import map and runs `setup` once, with the
// page's hinote.
import type { HinoteClient } from "@hinotejs/types";

const CLIENT = Symbol.for("hinote-client-module");

export type ClientModule = {
  readonly [CLIENT]: true;
  // The file's own URL, as import.meta.url gives it.
  readonly url: string;
  readonly setup: (hinote: HinoteClient) => void;
};

export function isClientModule(value: unknown): value is ClientModule {
  return typeof value === "object" && value !== null && CLIENT in value;
}

// `export default clientModule(import.meta.url, (hinote) => { ... })`.
export function clientModule(
  url: string,
  setup: (hinote: HinoteClient) => void,
): ClientModule {
  return { [CLIENT]: true, url, setup };
}
