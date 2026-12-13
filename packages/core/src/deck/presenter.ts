import type { Context, MiddlewareHandler } from "hono";
import { env } from "hono/adapter";

import { HinoteError } from "../errors.ts";
import { isPlainObject } from "../guards.ts";

declare module "hono" {
  interface ContextVariableMap {
    presenter?: boolean;
  }
}

type PresenterEnv = { HINOTE_PRESENTER?: string };

export type PresenterOptions = {
  // true or false decides for every request this middleware sees. Left out,
  // a presenter() in front of it decides, else HINOTE_PRESENTER=1.
  enabled?: boolean;
};

function isPresenting(c: Context): boolean {
  return c.get("presenter") ?? env<PresenterEnv>(c).HINOTE_PRESENTER === "1";
}

/**
 * Decides whether the decks behind it serve the presenter view and notes, and
 * sets `c.var.presenter`. Sync and the pointer are a separate switch (`sync()`
 * / HINOTE_SYNC). Every Hinote runs one with no options, which keeps a
 * decision made in front of it and otherwise follows HINOTE_PRESENTER=1. Put
 * one in front of a mounted deck to decide in code, for every request or after
 * an auth check: `app.use("/talk/presenter/*", basicAuth(...),
 * presenter({ enabled: true }))`.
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
