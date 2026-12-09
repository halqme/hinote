import type { Context, MiddlewareHandler } from "hono";
import { env } from "hono/adapter";

import { HinoteError } from "../errors.ts";
import { isPlainObject } from "../guards.ts";

declare module "hono" {
  interface ContextVariableMap {
    // Whether this request may see the presenter view, sync, and the
    // pointer, as presenter() decided it.
    presenter: boolean;
  }
}

type PresenterEnv = { HINOTE_PRESENTER?: string };

export type PresenterOptions = {
  // true or false decides for every request this middleware sees. Left out,
  // a presenter() in front of it decides, else HINOTE_PRESENTER=1.
  enabled?: boolean;
};

// What a presenter() in front decided, else HINOTE_PRESENTER=1 in the
// environment the request runs in, as Hono's env(c) reads it: process.env on
// Node and Bun, the bindings on Workers. A deck deployed without either keeps
// its notes to itself.
export function isPresenting(c: Context): boolean {
  const decided: unknown = c.get("presenter");
  return typeof decided === "boolean"
    ? decided
    : env<PresenterEnv>(c).HINOTE_PRESENTER === "1";
}

/**
 * Decides whether the decks behind it serve the presenter view, sync, and the
 * pointer, and sets `c.var.presenter`. Every Hinote runs one with no options,
 * which follows HINOTE_PRESENTER=1. Put one in front of a mounted deck to
 * decide in code, for every request or after an auth check: `app.use("/talk/*",
 * basicAuth(...), presenter({ enabled: true }))`.
 */
export function presenter(options: PresenterOptions = {}): MiddlewareHandler {
  if (!isPlainObject(options))
    throw new HinoteError("presenter() takes an options object.", {
      code: "presenter-option",
      hint: "Write presenter({ enabled: true }).",
    });
  for (const key of Object.keys(options))
    if (key !== "enabled")
      throw new HinoteError(`Unknown presenter option "${key}".`, {
        code: "presenter-option",
        hint: 'presenter() takes only "enabled".',
      });
  const { enabled } = options;
  if (enabled !== undefined && typeof enabled !== "boolean")
    throw new HinoteError('presenter option "enabled" must be true or false.', {
      code: "presenter-option",
    });
  return async (c, next) => {
    c.set("presenter", enabled ?? isPresenting(c));
    await next();
  };
}
